// Sends one search result card: a photo with the card as caption when the
// product has one, else a text message. A photo is uploaded from disk once;
// Telegram's file_id is stored and used from then on. Photo problems never
// lose the card: it falls back to text.
import { access } from 'node:fs/promises';
import path from 'node:path';
import { InputFile, type InlineKeyboard } from 'grammy';
import { cardMarkup } from '../orders/messages.ts';
import type { CodeSearchResult, Queryable } from '../search/search-by-code.ts';
import { formatCard } from './format.ts';
import type { Lang } from './texts.ts';

/** The two Bot API calls a card needs (bot.api fits; tests use a fake). */
export interface CardApi {
  sendMessage(chatId: number, text: string, other?: { reply_markup?: InlineKeyboard }): Promise<unknown>;
  sendPhoto(
    chatId: number,
    photo: string | InputFile,
    other?: { caption?: string; reply_markup?: InlineKeyboard },
  ): Promise<{ photo?: { file_id: string }[] }>;
}

export interface CardSenderDeps {
  api: CardApi;
  db: Queryable;
  /** Folder the photo paths are relative to (data/enrichment). */
  photoRoot: string;
}

async function sendPhotoCard(
  deps: CardSenderDeps,
  chatId: number,
  photo: NonNullable<CodeSearchResult['photo']>,
  caption: string,
  markup: InlineKeyboard,
): Promise<boolean> {
  if (photo.telegramFileId) {
    await deps.api.sendPhoto(chatId, photo.telegramFileId, { caption, reply_markup: markup });
    return true;
  }
  const abs = path.join(deps.photoRoot, photo.file);
  try {
    await access(abs);
  } catch {
    console.error(`Card photo file is missing: ${photo.file}`);
    return false;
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
  return true;
}

/** Sends one card with its "Order" button. Throws only if the text card cannot be sent. */
export async function sendOfferCard(
  deps: CardSenderDeps,
  chatId: number,
  r: CodeSearchResult,
  lang: Lang,
  searchLogId: number | null,
): Promise<void> {
  const text = formatCard(r, lang);
  const markup = cardMarkup(r.offerId, lang, searchLogId);
  if (r.photo) {
    try {
      if (await sendPhotoCard(deps, chatId, r.photo, text, markup)) return;
    } catch (err) {
      console.error(`Failed to send the card photo ${r.photo.id}, sending text instead:`, err);
    }
  }
  await deps.api.sendMessage(chatId, text, { reply_markup: markup });
}
