import { normalizeBrand, normalizeCode } from '../lib/normalize.ts';

/** One data row as read from a dealer stock file, before validation. */
export interface RawStockRow {
  line: number; // row number in the source file, for error messages
  brand: unknown;
  code: unknown;
  title: unknown;
  qty: unknown;
  price: unknown;
}

/** A validated stock item, unique per (brand, codeNorm) within one file. */
export interface StockItem {
  brand: string;
  codeNorm: string;
  codeRaw: string;
  title: string | null;
  qty: number;
  priceAmd: number;
  lines: number[]; // source rows merged into this item
}

export interface PreparedStock {
  items: StockItem[];
  skipped: { line: number; reason: string }[];
  merged: StockItem[]; // items built from more than one source row
}

function text(value: unknown): string {
  if (value === null || value === undefined) return '';
  return String(value).trim();
}

/** Accepts numbers and numeric strings ("15", "862.5"); returns null otherwise. */
function toNumber(value: unknown): number | null {
  const n = typeof value === 'number' ? value : Number(text(value));
  return text(value) !== '' && Number.isFinite(n) ? n : null;
}

function toInt(value: unknown): number | null {
  const n = toNumber(value);
  return n !== null && Number.isInteger(n) ? n : null;
}

/**
 * Validates and normalizes raw rows. Rows that repeat the same brand + code
 * are merged: quantities are summed, the highest price is kept (so we never
 * quote below the dealer's price), and the first non-empty title wins.
 */
export function prepareStockRows(rows: RawStockRow[]): PreparedStock {
  const byKey = new Map<string, StockItem>();
  const skipped: PreparedStock['skipped'] = [];

  for (const r of rows) {
    const brand = normalizeBrand(text(r.brand));
    const codeRaw = text(r.code);
    const codeNorm = normalizeCode(codeRaw);
    const qty = toInt(r.qty);
    // Prices may have fractions (e.g. 862.5); round up so we never quote below the dealer price.
    const rawPrice = toNumber(r.price);
    const price = rawPrice === null ? null : Math.ceil(rawPrice);

    let reason = '';
    if (!brand) reason = 'empty brand';
    else if (!codeNorm) reason = `empty code "${codeRaw}"`;
    else if (qty === null || qty < 0) reason = `bad quantity "${text(r.qty)}"`;
    else if (price === null || price <= 0) reason = `bad price "${text(r.price)}"`;
    if (reason) {
      skipped.push({ line: r.line, reason });
      continue;
    }

    const title = text(r.title) || null;
    const key = `${brand}|${codeNorm}`;
    const existing = byKey.get(key);
    if (existing) {
      existing.qty += qty!;
      existing.priceAmd = Math.max(existing.priceAmd, price!);
      existing.title ??= title;
      existing.lines.push(r.line);
    } else {
      byKey.set(key, { brand, codeNorm, codeRaw, title, qty: qty!, priceAmd: price!, lines: [r.line] });
    }
  }

  const items = [...byKey.values()];
  return { items, skipped, merged: items.filter((i) => i.lines.length > 1) };
}
