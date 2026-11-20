// What the bot does with a VIN: decode it for free, ask the customer to
// confirm the car, and give the AI a one-line car note.
// See docs/superpowers/specs/2026-11-19-vin-decoding-design.md, section 6.
import { InlineKeyboard } from 'grammy';
import type { RowDataPacket } from 'mysql2/promise';
import { TEXTS } from '../bot/texts.ts';
import { fill } from '../orders/messages.ts';
import type { ChatInfo } from '../orders/service.ts';
import type { Queryable } from '../search/search-by-code.ts';
import { carLabel, carNote } from './car-note.ts';
import { decodeVin } from './decoder.ts';
import { checkDigitRequired, checkDigitValid, findVin, patternKey } from './vin.ts';
import { textLang, type Lang } from '../bot/texts.ts';
import { countChatVehiclesToday, createChatVehicle, getChatVehicle, updateChatVehicle, type ChatVehicle } from './vin-store.ts';
import type { FetchFn } from './vpic.ts';

/** VIN decodes per chat per UTC day (admins: no limit). */
export const VIN_DECODES_PER_DAY = 10;

export interface VinReply {
  text: string;
  markup?: InlineKeyboard;
  /** True: run an AI turn with the car note (after "yes"). */
  runAi?: boolean;
  /** With runAi: the language of the text sent with the VIN; null when there was none. */
  lang?: Lang | null;
}

export interface VinService {
  onVin(chat: ChatInfo, vin: string, rest: string): Promise<VinReply>;
  /** null: a stale button (not the chat's newest row, or already answered). */
  onButton(chat: ChatInfo, rowId: number, yes: boolean): Promise<VinReply | null>;
  /**
   * The AI user message: the car note of the chat's VIN row (if any) + the text.
   * `pressedYes`: set after "yes" (no text of the customer's own in this
   * message): the language of the text sent with the VIN, or null when there
   * was none (the AI keeps the language of the conversation).
   * `clientLang`: the Telegram client language. With it, a row that waits for
   * the model gets a hint in which language the bot asked for the model: an
   * answer like "Yuan Plus" shows no language of its own.
   */
  aiText(chatId: number, text: string, pressedYes?: Lang | null, clientLang?: Lang): Promise<string>;
  /**
   * The AI turn with the note went through: the text sent with the VIN is not
   * repeated in later notes. Not called after a failed turn, so it is not lost.
   */
  pendingDelivered(chatId: number): Promise<void>;
}

const LANGUAGE_NAME: Record<Lang, string> = { hy: 'Armenian', ru: 'Russian', en: 'English' };

/** The text without any VIN in it (a second VIN must not reach the AI). */
function withoutVins(text: string): string {
  let rest = text;
  for (let found = findVin(rest); found; found = findVin(rest)) rest = found.rest;
  return rest;
}

/** What the bot asks about a VIN row: confirm the car, or name the model / the car. */
function question(row: ChatVehicle, lang: Lang): VinReply {
  if (row.status === 'asked') {
    const markup = new InlineKeyboard().text(TEXTS.vinYes[lang], `v:${row.id}:y`).success().text(TEXTS.vinNo[lang], `v:${row.id}:n`);
    return { text: fill(TEXTS.vinConfirm[lang], { car: carLabel(row) }), markup };
  }
  if (row.make === null) return { text: (row.rejected ? TEXTS.vinWrongAskCar : TEXTS.vinAskCar)[lang] };
  const ask = row.year === null ? TEXTS.vinAskModelYear : TEXTS.vinAskModel;
  return { text: fill(ask[lang], { car: carLabel(row) }) };
}

export interface VinServiceDeps {
  db: Queryable;
  fetchFn: FetchFn;
  now: () => Date;
}

export function createVinService(deps: VinServiceDeps): VinService {
  const { db, fetchFn, now } = deps;

  async function isAdmin(chatId: number): Promise<boolean> {
    const [rows] = await db.query<RowDataPacket[]>('SELECT 1 FROM admins WHERE telegram_chat_id = ?', [chatId]);
    return rows.length > 0;
  }

  return {
    async onVin(chat, vin, rest) {
      const pendingText = withoutVins(rest) || null;
      // Replies follow the language of the customer's words, else the Telegram client language.
      const textLanguage = textLang(pendingText ?? '');
      const lang = textLanguage ?? chat.lang;
      if (checkDigitRequired(vin) && !checkDigitValid(vin)) return { text: TEXTS.vinBadCheck[lang] };

      // The same VIN again: keep its row (no new decode, no cap). A confirmed
      // car goes straight to the AI with the new text; otherwise the same question.
      const newest = await getChatVehicle(db, chat.chatId, now());
      if (newest && newest.vin === vin) {
        if (pendingText) await updateChatVehicle(db, newest.id, { pendingText, pendingUsed: false }, now());
        return newest.status === 'confirmed' ? { text: '', runAi: true, lang: textLanguage } : question(newest, lang);
      }

      if (!(await isAdmin(chat.chatId)) && (await countChatVehiclesToday(db, chat.chatId, now())) >= VIN_DECODES_PER_DAY) {
        return { text: TEXTS.searchLimit[lang] };
      }

      const { car, source } = await decodeVin(db, vin, { fetchFn, now });
      const known = car.make !== null && car.model !== null;
      const row = {
        chatId: chat.chatId,
        vin,
        pattern: patternKey(vin),
        ...car,
        source,
        status: known ? ('asked' as const) : ('need_model' as const),
        pendingText,
        rejected: null,
      };
      const id = await createChatVehicle(db, row, now());
      return question({ ...row, id, pendingUsed: false, createdAt: now() }, lang);
    },

    async onButton(chat, rowId, yes) {
      const newest = await getChatVehicle(db, chat.chatId, now());
      if (!newest || newest.id !== rowId || newest.status !== 'asked') return null;
      const textLanguage = textLang(newest.pendingText ?? '');
      if (yes) {
        await updateChatVehicle(db, rowId, { status: 'confirmed' }, now());
        return { text: '', runAi: true, lang: textLanguage };
      }
      // The decoded car is wrong: forget it (kept only as `rejected` for Jora),
      // so the car the customer names next takes its place, whatever the make.
      const rejected = `${carLabel(newest)} (${newest.source})`;
      await updateChatVehicle(
        db,
        rowId,
        { status: 'need_model', rejected, make: null, model: null, year: null, engine: null, chassis: null },
        now(),
      );
      return { text: TEXTS.vinWrongAskCar[textLanguage ?? chat.lang] };
    },

    async aiText(chatId, text, pressedYes, clientLang) {
      const row = await getChatVehicle(db, chatId, now());
      if (!row) return text;
      let note = carNote(row);
      if (row.status === 'need_model' && pressedYes === undefined && clientLang) {
        // The same language rule as the question in onVin.
        const asked = LANGUAGE_NAME[textLang(row.pendingText ?? '') ?? clientLang];
        note += `[We asked for the model in ${asked}. If the customer's message is only a car name, reply in ${asked}.]\n`;
      }
      const yes =
        pressedYes === undefined
          ? ''
          : pressedYes === null
            ? '[The customer pressed "yes" for this car.]\n'
            : `[The customer pressed "yes" for this car. Reply in ${LANGUAGE_NAME[pressedYes]}.]\n`;
      return note + yes + text;
    },

    async pendingDelivered(chatId) {
      const row = await getChatVehicle(db, chatId, now());
      if (row?.pendingText && !row.pendingUsed) await updateChatVehicle(db, row.id, { pendingUsed: true }, now());
    },
  };
}

