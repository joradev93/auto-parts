import type { RowDataPacket } from 'mysql2/promise';
import { normalizeBrand, normalizeCode } from '../lib/normalize.ts';
import type { Queryable } from '../search/search-by-code.ts';
import { articleRelPath, brandDir } from './paths.ts';

/** One article to research. Field names match ArticleFile.article. */
export interface TodoItem {
  brand: string;
  code_raw: string;
  code_norm: string;
  dealer: string;
  dealer_description_ru: string | null;
  file: string; // relative to ENRICHMENT_ROOT
}

export interface TodoOptions {
  limit?: number;
  brand?: string;
  codes?: string[];
}

/**
 * Products that have at least one offer and no enrichment JSON yet, brands
 * with the most products first. Read-only. `collisions` lists folder names
 * that two different brands map to (their files would mix).
 */
export async function listTodo(
  db: Queryable,
  opts: TodoOptions,
  fileExists: (relPath: string) => boolean,
): Promise<{ items: TodoItem[]; collisions: string[] }> {
  const where: string[] = [];
  const params: unknown[] = [];
  if (opts.brand !== undefined) {
    where.push('p.brand = ?');
    params.push(normalizeBrand(opts.brand));
  }
  if (opts.codes !== undefined) {
    const codes = opts.codes.map(normalizeCode).filter((c) => c !== '');
    if (codes.length === 0) return { items: [], collisions: await findCollisions(db) };
    where.push(`p.code_norm IN (${codes.map(() => '?').join(', ')})`);
    params.push(...codes);
  }

  // The dealer and title come from the product's first offer (lowest id).
  const [rows] = await db.query<RowDataPacket[]>(
    `SELECT p.brand, p.code_raw, p.code_norm,
            COALESCE(p.description, o.dealer_title) AS description, d.code AS dealer
       FROM products p
       JOIN offers o  ON o.id = (SELECT MIN(o2.id) FROM offers o2 WHERE o2.product_id = p.id)
       JOIN dealers d ON d.id = o.dealer_id
       JOIN (SELECT brand, COUNT(*) AS n FROM products GROUP BY brand) bc ON bc.brand = p.brand
      ${where.length > 0 ? `WHERE ${where.join(' AND ')}` : ''}
      ORDER BY bc.n DESC, p.brand, p.code_norm`,
    params,
  );

  const items: TodoItem[] = [];
  for (const r of rows) {
    const file = articleRelPath(r.brand, r.code_norm);
    if (fileExists(file)) continue;
    items.push({
      brand: r.brand,
      code_raw: r.code_raw,
      code_norm: r.code_norm,
      dealer: r.dealer,
      dealer_description_ru: r.description,
      file,
    });
    if (opts.limit !== undefined && items.length >= opts.limit) break;
  }
  return { items, collisions: await findCollisions(db) };
}

async function findCollisions(db: Queryable): Promise<string[]> {
  const [rows] = await db.query<RowDataPacket[]>('SELECT DISTINCT brand FROM products');
  const byDir = new Map<string, Set<string>>();
  for (const r of rows) {
    const dir = brandDir(r.brand);
    if (!byDir.has(dir)) byDir.set(dir, new Set());
    byDir.get(dir)!.add(r.brand);
  }
  return [...byDir].filter(([, brands]) => brands.size > 1).map(([dir]) => dir).sort();
}
