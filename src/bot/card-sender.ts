// Sends one search result card as a generated image (src/cards/): rendered
// once per content and bot, then re-sent by Telegram's file_id. If the image
// cannot be made or sent, today's card goes out instead: the product photo
// with the card text as caption, or a text message. A card is never lost.
import { access } from 'node:fs/promises';
import path from 'node:path';
import { GrammyError, InputFile, type InlineKeyboard } from 'grammy';
import { cardMarkup } from '../orders/messages.ts';
import type { CodeSearchResult, Queryable } from '../search/search-by-code.ts';
import { deleteCardFileId, getCardFileId, storeCardFileId } from '../cards/card-cache.ts';
import { rememberCard } from '../cards/card-messages.ts';
import { renderCardPng } from '../cards/render.ts';
import { cardCaption, cardHash, cardView, type CardView } from '../cards/view.ts';
import { formatCard } from './format.ts';
import type { Lang } from './texts.ts';

/** The two Bot API calls a card needs (bot.api fits; tests use a fake). */
export interface CardApi {
  sendMessage(chatId: number, text: string, other?: { reply_markup?: InlineKeyboard }): Promise<{ message_id?: number } | undefined>;
  sendPhoto(
    chatId: number,
    photo: string | InputFile,
    other?: { caption?: string; parse_mode?: 'HTML'; reply_markup?: InlineKeyboard },
  ): Promise<{ message_id?: number; photo?: { file_id: string }[] }>;
}

/** A sent card message; Telegram always gives the id, fakes may not. */
interface Sent {
  messageId: number | undefined;
}

export interface CardSenderDeps {
  api: CardApi;
  db: Queryable;
  /** Folder the photo paths are relative to (data/enrichment). */
  photoRoot: string;
  /** The bot's own id (bot.botInfo.id), read when a card is sent. */
  botId: () => number;
  /** Card image renderer; tests inject a fake. Default: renderCardPng. */
  render?: (view: CardView, photoRoot: string) => Promise<Buffer>;
}

/**
 * A photo row whose file is not on disk (photos are not in git) is drawn as
 * "no photo", so the cache key must say "no photo" too; otherwise the
 * placeholder would stay cached after the file comes back.
 */
async function withExistingPhoto(view: CardView, photoRoot: string): Promise<CardView> {
  if (!view.photo) return view;
  try {
    await access(path.join(photoRoot, view.photo.file));
    return view;
  } catch {
    return { ...view, photo: null };
  }
}

/**
 * Sends the card image: by the cached file_id, or rendered and uploaded.
 * A cached file_id that Telegram rejects (400) is dropped and the image
 * uploaded again once; any other error goes to the plain card.
 * Sent: the message (its id, if Telegram gave one). Null when the image could
 * not be made or sent.
 */
async function sendImageCard(
  deps: CardSenderDeps,
  chatId: number,
  r: CodeSearchResult,
  lang: Lang,
  markup: InlineKeyboard,
): Promise<Sent | null> {
  const view = await withExistingPhoto(cardView(r, lang), deps.photoRoot);
  const hash = cardHash(view);
  const botId = deps.botId();
  const other = { caption: cardCaption(r, view), parse_mode: 'HTML' as const, reply_markup: markup };
  try {
    const cached = await getCardFileId(deps.db, botId, hash);
    if (cached) {
      try {
        return { messageId: (await deps.api.sendPhoto(chatId, cached, other)).message_id };
      } catch (err) {
        // Only a 400 says the file_id itself is bad. A blocked bot, a rate
        // limit or a network error says nothing about it: keep the row.
        if (!(err instanceof GrammyError && err.error_code === 400)) throw err;
        console.error(`Cached card image rejected in chat ${chatId}, uploading again:`, err);
        await deleteCardFileId(deps.db, botId, hash);
      }
    }
    const png = await (deps.render ?? renderCardPng)(view, deps.photoRoot);
    const sent = await deps.api.sendPhoto(chatId, new InputFile(png, 'card.png'), other);
    const fileId = sent.photo?.at(-1)?.file_id;
    if (fileId) {
      // The card is already sent; a failed store only means the next one renders again.
      await storeCardFileId(deps.db, botId, hash, fileId).catch((err) =>
        console.error(`Failed to store the card image file_id (offer ${r.offerId}):`, err),
      );
    }
    return { messageId: sent.message_id };
  } catch (err) {
    console.error(`Failed to send the card image (offer ${r.offerId}), sending the plain card:`, err);
    return null;
  }
}

async function sendPhotoCard(
  deps: CardSenderDeps,
  chatId: number,
  photo: NonNullable<CodeSearchResult['photo']>,
  caption: string,
  markup: InlineKeyboard,
): Promise<Sent | null> {
  if (photo.telegramFileId) {
    return { messageId: (await deps.api.sendPhoto(chatId, photo.telegramFileId, { caption, reply_markup: markup })).message_id };
  }
  const abs = path.join(deps.photoRoot, photo.file);
  try {
    await access(abs);
  } catch {
    console.error(`Card photo file is missing: ${photo.file}`);
    return null;
  }
  // The folder names carry the dealer article: send a neutral file name.
  const upload = new InputFile(abs, `photo${path.extname(photo.file).toLowerCase()}`);
  const sent = await deps.api.sendPhoto(chatId, upload, { caption, reply_markup: markup });
  const fileId = sent.photo?.at(-1)?.file_id;
  if (fileId) {
    try {
      await deps.db.query('UPDATE product_photos SET telegram_file_id = ? WHERE id = ?', [fileId, photo.id]);
    } catch (err) {
      // The card is already sent; the next card just uploads again.
      console.error(`Failed to store the Telegram file_id of photo ${photo.id}:`, err);
    }
  }
  return { messageId: sent.message_id };
}

/** Sends one card with its "Order" button. Throws only if the text card cannot be sent. */
export async function sendOfferCard(
  deps: CardSenderDeps,
  chatId: number,
  r: CodeSearchResult,
  lang: Lang,
  searchLogId: number | null,
): Promise<void> {
  const markup = cardMarkup(r.offerId, lang, searchLogId);
  let sent = await sendImageCard(deps, chatId, r, lang, markup);
  const text = formatCard(r, lang);
  if (!sent && r.photo) {
    try {
      sent = await sendPhotoCard(deps, chatId, r.photo, text, markup);
    } catch (err) {
      console.error(`Failed to send the card photo ${r.photo.id}, sending text instead:`, err);
    }
  }
  if (!sent) sent = { messageId: (await deps.api.sendMessage(chatId, text, { reply_markup: markup }))?.message_id };
  if (sent.messageId !== undefined) {
    // The card is already sent; a failed store only means a reply to it carries less.
    await rememberCard(deps.db, chatId, sent.messageId, r.offerId).catch((err) =>
      console.error(`Failed to remember card message ${sent.messageId} (offer ${r.offerId}):`, err),
    );
  }
}
