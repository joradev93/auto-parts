import { normalizeCode } from '../lib/normalize.ts';
import type { CodeSearchResult } from '../search/search-by-code.ts';
import { TEXTS, type Lang } from './texts.ts';

const MIN_CODE_LENGTH = 3;
const MAX_CODE_LENGTH = 20;

// Letters allowed in a code: Latin, plus the Cyrillic look-alikes that
// normalizeCode() maps to Latin (codes typed on a Russian keyboard layout).
const CODE_LETTER = /[A-Za-zАВЕЁКМНОРСТУХавеёкмнорстух]/u;

/**
 * Returns the normalized code if the message can be a part code, else null.
 * Real words in Cyrillic or Armenian ("колодки" would otherwise normalize to
 * "KOOK") and bot commands are not codes.
 */
export function codeCandidate(text: string): string | null {
  if (text.trim().startsWith('/')) return null;
  for (const ch of text) {
    if (/\p{L}/u.test(ch) && !CODE_LETTER.test(ch)) return null;
  }
  const code = normalizeCode(text);
  return code.length >= MIN_CODE_LENGTH && code.length <= MAX_CODE_LENGTH ? code : null;
}

/** Codes almost always contain a digit; plain words ("barev") are not logged as code searches. */
export function hasDigit(code: string): boolean {
  return /\d/.test(code);
}

export function isSingleWord(text: string): boolean {
  return !/\s/.test(text.trim());
}

/** 1500 -> "1 500 ֏" */
export function formatAmd(amount: number): string {
  return `${String(amount).replace(/\B(?=(\d{3})+(?!\d))/g, ' ')} ֏`;
}

/** Card text for one search result. Plain text, no parse mode. */
export function formatCard(r: CodeSearchResult, lang: Lang): string {
  const lines = [`${r.brand} ${r.codeRaw}`];
  if (r.title) lines.push(r.title);
  lines.push(`${formatAmd(r.priceAmd)} · ${TEXTS.inStock[lang]}`);
  return lines.join('\n');
}
