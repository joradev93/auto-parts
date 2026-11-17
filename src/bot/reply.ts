import type { TurnOutcome } from '../ai/turn.ts';
import { TEXTS, type Lang } from './texts.ts';

export const TELEGRAM_MAX_TEXT = 4096;

/**
 * Splits text into Telegram-sized messages, cutting at the last space or
 * newline before the limit (that one whitespace character is dropped).
 */
export function splitForTelegram(text: string): string[] {
  const chunks: string[] = [];
  let rest = text;
  while (rest.length > TELEGRAM_MAX_TEXT) {
    let cut = -1;
    for (let i = TELEGRAM_MAX_TEXT; i > 0; i--) {
      if (/\s/.test(rest[i]!)) {
        cut = i;
        break;
      }
    }
    if (cut === -1) {
      chunks.push(rest.slice(0, TELEGRAM_MAX_TEXT));
      rest = rest.slice(TELEGRAM_MAX_TEXT);
    } else {
      chunks.push(rest.slice(0, cut));
      rest = rest.slice(cut + 1);
    }
  }
  if (rest.length > 0) chunks.push(rest);
  return chunks;
}

/**
 * The fixed text to send after an AI turn, or null when the AI's own reply is
 * enough. The customer is never left without a reply.
 */
export function fallbackText(outcome: TurnOutcome, lang: Lang, hasContent: boolean): string | null {
  if (outcome === 'limit') return TEXTS.aiLimit[lang];
  // Text or cards already reached the customer: an extra "can't answer"
  // after them would only confuse.
  if (hasContent) return null;
  return TEXTS.aiUnavailable[lang];
}
