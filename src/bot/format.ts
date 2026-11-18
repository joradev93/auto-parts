import { countryName } from '../lib/countries.ts';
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

/**
 * Part name shown to the customer: in their language, then Russian, then
 * English. The dealer's description only for an exact match: for an analog it
 * may contain the dealer's article code, which must not leak.
 */
export function cardTitle(r: CodeSearchResult, lang: Lang): string | null {
  return r.names[lang] ?? r.names.ru ?? r.names.en ?? (r.match === 'exact' ? r.dealerTitle : null);
}

/**
 * Card text for one search result (also the photo caption). Plain text, no
 * parse mode. An analog shows the customer's code and our brand, never the
 * dealer's article code; no fitment, no cross-references.
 */
export function formatCard(r: CodeSearchResult, lang: Lang): string {
  const exact = r.match === 'exact';
  // A card found by car has no code at all: the customer wrote none.
  const lines = r.match === 'vehicle' ? [] : [exact ? `${r.brand} ${r.displayCode}` : r.displayCode];
  const title = cardTitle(r, lang);
  if (title) lines.push(title);
  const country = r.brandCountry ? countryName(r.brandCountry, lang) : null;
  if (exact) {
    if (country) lines.push(`${TEXTS.brandCountry[lang]}: ${country}`);
  } else {
    lines.push(country ? `${r.brand} · ${country}` : r.brand);
  }
  if (r.madeIn) lines.push(`${TEXTS.madeIn[lang]}: ${countryName(r.madeIn, lang)}`);
  if (r.match === 'analog_unverified') lines.push(TEXTS.unverifiedBadge[lang]);
  lines.push(`${formatAmd(r.priceAmd)} · ${TEXTS.inStock[lang]}`);
  return lines.join('\n');
}
