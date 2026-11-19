// What a search result card shows: the image and its caption are both built
// from one CardView, so the leak rules (CLAUDE.md "Protect our data") are
// applied in one place. An analog never shows the dealer article or the
// dealer description; a card found by car shows no code at all.
import { createHash } from 'node:crypto';
import { cardTitle, formatAmd } from '../bot/format.ts';
import { TEXTS, type Lang } from '../bot/texts.ts';
import { countryName } from '../lib/countries.ts';
import type { CodeSearchResult } from '../search/search-by-code.ts';

/** Part of the image cache key: bump it when the card layout changes. */
export const CARD_DESIGN_VERSION = 1;

/** Everything visible on a card image, and nothing else. */
export interface CardView {
  lang: Lang;
  brand: string;
  /** Null for a card found by car. */
  code: string | null;
  title: string | null;
  country: string | null;
  madeIn: string | null;
  /** Short "not confirmed" label for an unverified analog. */
  badge: string | null;
  price: string;
  stock: string;
  noPhotoLabel: string;
  /** File relative to the enrichment root; sha256 makes a changed photo a new image. */
  photo: { file: string; sha256: string } | null;
}

export function cardView(r: CodeSearchResult, lang: Lang): CardView {
  return {
    lang,
    brand: r.brand,
    code: r.match === 'vehicle' ? null : r.displayCode,
    title: cardTitle(r, lang),
    country: r.brandCountry ? countryName(r.brandCountry, lang) : null,
    madeIn: r.madeIn ? countryName(r.madeIn, lang) : null,
    badge: r.match === 'analog_unverified' ? TEXTS.unverifiedShort[lang] : null,
    price: formatAmd(r.priceAmd),
    stock: TEXTS.inStock[lang],
    noPhotoLabel: TEXTS.noPhoto[lang],
    photo: r.photo ? { file: r.photo.file, sha256: r.photo.sha256 } : null,
  };
}

const escapeHtml = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/**
 * Caption under the card image (HTML parse mode): the code to copy (or the
 * title of a card found by car), the price, and the full warning for an
 * unverified analog.
 */
export function cardCaption(r: CodeSearchResult, view: CardView): string {
  const first = view.code !== null ? `<code>${escapeHtml(view.code)}</code>` : escapeHtml(view.title ?? view.brand);
  const lines = [first, `<b>${escapeHtml(view.price)}</b> · ${escapeHtml(view.stock)}`];
  if (r.match === 'analog_unverified') lines.push(escapeHtml(TEXTS.unverifiedBadge[view.lang]));
  return lines.join('\n');
}

/** Cache key of the card image: the design version plus everything visible. */
export function cardHash(view: CardView): string {
  return createHash('sha256').update(JSON.stringify([CARD_DESIGN_VERSION, view])).digest('hex');
}
