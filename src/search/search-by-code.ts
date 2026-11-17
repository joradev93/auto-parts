import type { Pool, RowDataPacket } from 'mysql2/promise';
import { normalizeCode } from '../lib/normalize.ts';
import { customerPriceAmd } from '../lib/pricing.ts';

/** One offer as shown to the customer. Deliberately has no dealer fields. */
export interface CodeSearchResult {
  offerId: number;
  brand: string;
  codeRaw: string;
  title: string | null;
  priceAmd: number; // customer price (dealer price + markup)
}

export type Queryable = Pick<Pool, 'query'>;

/**
 * Exact search by normalized part code. Returns every in-stock offer of an
 * active dealer, cheapest customer price first.
 */
export async function searchByCode(
  db: Queryable,
  query: string,
  defaultMarkupPercent: number,
): Promise<CodeSearchResult[]> {
  const code = normalizeCode(query);
  if (!code) return [];

  const [rows] = await db.query<RowDataPacket[]>(
    `SELECT o.id AS offer_id, p.brand, p.code_raw,
            COALESCE(p.description, o.dealer_title) AS title,
            o.price_amd, d.markup_percent
       FROM products p
       JOIN offers o  ON o.product_id = p.id
       JOIN dealers d ON d.id = o.dealer_id
      WHERE p.code_norm = ? AND o.qty > 0 AND d.is_active = 1`,
    [code],
  );

  const results: CodeSearchResult[] = rows.map((r) => {
    // mysql2 returns DECIMAL as a string; NULL means "use the default".
    const markup = r.markup_percent === null ? defaultMarkupPercent : Number(r.markup_percent);
    return {
      offerId: r.offer_id as number,
      brand: r.brand as string,
      codeRaw: r.code_raw as string,
      title: (r.title as string | null) ?? null,
      priceAmd: customerPriceAmd(r.price_amd as number, markup),
    };
  });

  // Markup differs per dealer, so sort by the final price here, not in SQL.
  return results.sort(
    (a, b) =>
      a.priceAmd - b.priceAmd ||
      a.brand.localeCompare(b.brand) ||
      a.codeRaw.localeCompare(b.codeRaw) ||
      a.offerId - b.offerId,
  );
}
