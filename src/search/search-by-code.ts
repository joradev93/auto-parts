import type { Pool, RowDataPacket } from 'mysql2/promise';
import { normalizeCode } from '../lib/normalize.ts';
import { customerPriceAmd } from '../lib/pricing.ts';
import { canonicalBrand } from './brand-aliases.ts';

/** vehicle: found by car (make, model, year) in our fitment data, no code from the customer. */
export type MatchKind = 'exact' | 'analog' | 'analog_unverified' | 'vehicle';

/**
 * One offer as shown to the customer and the AI. Deliberately has no dealer
 * fields, and for an analog no dealer article code or dealer description:
 * our cross-references must not leak (see the enrichment-search design).
 */
export interface CodeSearchResult {
  offerId: number;
  productId: number;
  match: MatchKind;
  brand: string;
  /** exact: the dealer article as written; analog*: the code the customer wrote; vehicle: ''. */
  displayCode: string;
  names: { hy: string | null; ru: string | null; en: string | null };
  /** Dealer description; exact matches only, always null for analogs. */
  dealerTitle: string | null;
  brandCountry: string | null; // English
  madeIn: string | null; // English
  /** Where on the car (enrichment, English), e.g. "front axle". */
  position: string | null;
  photo: { id: number; file: string; sha256: string; telegramFileId: string | null } | null;
  priceAmd: number; // customer price (dealer price + markup)
}

export type Queryable = Pick<Pool, 'query'>;

/** Codes shorter than this match dealer articles only, never cross-refs (too many collisions). */
export const MIN_CROSS_REF_CODE_LENGTH = 6;

const MATCH_RANK: Record<MatchKind, number> = { exact: 0, analog: 1, analog_unverified: 2, vehicle: 3 };
const MAX_DISPLAY_CODE = 64;

// Offer + product + enrichment columns shared by both queries. The first photo
// is the one with the lowest seq.
export const OFFER_COLUMNS = `
  o.id AS offer_id, p.id AS product_id, p.brand, p.code_raw,
  COALESCE(p.description, o.dealer_title) AS dealer_title,
  o.price_amd, d.markup_percent,
  i.name_hy, i.name_ru, i.name_en, i.brand_country, i.made_in, i.position AS part_position,
  ph.id AS photo_id, ph.file AS photo_file, ph.sha256 AS photo_sha256, ph.telegram_file_id`;
export const OFFER_JOINS = `
  JOIN offers o  ON o.product_id = p.id
  JOIN dealers d ON d.id = o.dealer_id
  LEFT JOIN product_info i ON i.product_id = p.id
  LEFT JOIN product_photos ph ON ph.product_id = p.id
        AND ph.seq = (SELECT MIN(seq) FROM product_photos WHERE product_id = p.id)`;
export const IN_STOCK = 'o.qty > 0 AND d.is_active = 1';

/**
 * One OFFER_COLUMNS row as a customer-safe result. Only an exact match keeps
 * the dealer article and description; every other kind shows `displayCode`.
 */
export function toResult(r: RowDataPacket, match: MatchKind, displayCode: string, defaultMarkupPercent: number): CodeSearchResult {
  // mysql2 returns DECIMAL as a string; NULL means "use the default".
  const markup = r.markup_percent === null ? defaultMarkupPercent : Number(r.markup_percent);
  const exact = match === 'exact';
  return {
    offerId: r.offer_id as number,
    productId: r.product_id as number,
    match,
    brand: r.brand as string,
    displayCode: exact ? (r.code_raw as string) : displayCode,
    names: { hy: r.name_hy ?? null, ru: r.name_ru ?? null, en: r.name_en ?? null },
    dealerTitle: exact ? ((r.dealer_title as string | null) ?? null) : null,
    brandCountry: r.brand_country ?? null,
    madeIn: r.made_in ?? null,
    position: r.part_position ?? null,
    photo: r.photo_id
      ? { id: r.photo_id as number, file: r.photo_file as string, sha256: r.photo_sha256 as string, telegramFileId: r.telegram_file_id ?? null }
      : null,
    priceAmd: customerPriceAmd(r.price_amd as number, markup),
  };
}

/** Cheapest first, then stable tie-breakers. */
export const byPrice = (a: CodeSearchResult, b: CodeSearchResult): number =>
  a.priceAmd - b.priceAmd || a.brand.localeCompare(b.brand) || a.displayCode.localeCompare(b.displayCode) || a.offerId - b.offerId;

/**
 * Search by part code: the dealer's own article (exact), or a cross-reference
 * of an enriched article (analog). Returns in-stock offers of active dealers:
 * exact first, then verified analogs, then unverified ones; cheapest first
 * inside each group. `brand` is the brand the customer wrote next to the code;
 * it narrows cross-ref matches only.
 */
export async function searchByCode(
  db: Queryable,
  query: string,
  defaultMarkupPercent: number,
  brand?: string | null,
): Promise<CodeSearchResult[]> {
  const code = normalizeCode(query);
  if (!code) return [];

  const [exactRows] = await db.query<RowDataPacket[]>(
    `SELECT ${OFFER_COLUMNS} FROM products p ${OFFER_JOINS} WHERE p.code_norm = ? AND ${IN_STOCK}`,
    [code],
  );

  let refRows: RowDataPacket[] = [];
  if (code.length >= MIN_CROSS_REF_CODE_LENGTH) {
    [refRows] = await db.query<RowDataPacket[]>(
      `SELECT ${OFFER_COLUMNS}, r.brand AS ref_brand, r.verified
         FROM product_cross_refs r
         JOIN products p ON p.id = r.product_id
         ${OFFER_JOINS}
        WHERE r.code_norm = ? AND ${IN_STOCK}`,
      [code],
    );
    const wanted = brand?.trim() ? canonicalBrand(brand) : null;
    if (wanted !== null) refRows = refRows.filter((r) => canonicalBrand(r.ref_brand as string) === wanted);
  }

  const asResult = (r: RowDataPacket, match: MatchKind): CodeSearchResult =>
    toResult(r, match, query.trim().slice(0, MAX_DISPLAY_CODE), defaultMarkupPercent);

  // One result per offer, best match kind wins.
  const byOffer = new Map<number, CodeSearchResult>();
  const add = (result: CodeSearchResult) => {
    const seen = byOffer.get(result.offerId);
    if (!seen || MATCH_RANK[result.match] < MATCH_RANK[seen.match]) byOffer.set(result.offerId, result);
  };
  for (const r of exactRows) add(asResult(r, 'exact'));
  for (const r of refRows) add(asResult(r, r.verified ? 'analog' : 'analog_unverified'));

  // Markup differs per dealer, so sort by the final price here, not in SQL.
  return [...byOffer.values()].sort((a, b) => MATCH_RANK[a.match] - MATCH_RANK[b.match] || byPrice(a, b));
}
