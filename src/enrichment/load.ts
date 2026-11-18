// Loads enrichment JSON files (data/enrichment/articles) into MySQL:
// product_info, product_cross_refs, product_fitment, product_photos.
// Re-running is safe: an unchanged file (same sha256) is skipped, a changed one
// replaces its product's rows. Photo Telegram file_ids survive a reload when
// the photo itself did not change.
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';
import type { ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { normalizeBrand } from '../lib/normalize.ts';
import { fitmentFamilies } from '../search/model-family.ts';
import type { Queryable } from '../search/search-by-code.ts';
import { listJsonFiles } from './check-files.ts';
import { partTypeOf } from './part-types.ts';
import type { ArticleFile } from './types.ts';
import { validateArticle } from './validate.ts';

export type LoadResult = 'loaded' | 'unchanged' | 'no_product';

export interface LoadReport {
  loaded: string[];
  unchanged: string[];
  skipped: { file: string; reason: string }[];
  /** Enriched products without a part type ("BRAND CODE: name"): add keywords for them. */
  untyped: string[];
}

export interface LoadDeps {
  db: Queryable;
  tx: <T>(fn: (db: Queryable) => Promise<T>) => Promise<T>;
  now: () => Date;
}

async function findProduct(db: Queryable, file: ArticleFile): Promise<number | null> {
  const [rows] = await db.query<RowDataPacket[]>('SELECT id FROM products WHERE brand = ? AND code_norm = ?', [
    normalizeBrand(file.article.brand),
    file.article.code_norm,
  ]);
  return (rows[0]?.id as number | undefined) ?? null;
}

/**
 * Writes one article's enrichment. Opens no transaction: the caller wraps it
 * (store functions never BEGIN, see src/orders/order-store.ts).
 */
export async function loadArticle(db: Queryable, file: ArticleFile, fileSha256: string, now: Date): Promise<LoadResult> {
  const productId = await findProduct(db, file);
  if (productId === null) return 'no_product';

  const [current] = await db.query<RowDataPacket[]>('SELECT file_sha256 FROM product_info WHERE product_id = ?', [productId]);
  if (current[0]?.file_sha256 === fileSha256) return 'unchanged';

  await db.query(
    `INSERT INTO product_info (product_id, status, name_en, name_ru, name_hy, position, brand_country, made_in,
                               is_car_maker, researched_at, file_sha256, loaded_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE status = VALUES(status), name_en = VALUES(name_en), name_ru = VALUES(name_ru),
       name_hy = VALUES(name_hy), position = VALUES(position), brand_country = VALUES(brand_country),
       made_in = VALUES(made_in), is_car_maker = VALUES(is_car_maker), researched_at = VALUES(researched_at),
       file_sha256 = VALUES(file_sha256), loaded_at = VALUES(loaded_at)`,
    [
      productId,
      file.status,
      file.name.en?.value ?? null,
      file.name.ru?.value ?? null,
      file.name.hy?.value ?? null,
      file.position?.value ?? null,
      file.brand.country?.value ?? null,
      file.made_in?.value ?? null,
      file.brand.is_car_maker ? 1 : 0,
      new Date(file.researched_at),
      fileSha256,
      now,
    ],
  );

  // Cross-refs: replaced. A ref to the product's own code adds nothing.
  await db.query('DELETE FROM product_cross_refs WHERE product_id = ?', [productId]);
  const seen = new Set<string>();
  for (const ref of file.cross_refs) {
    const brand = normalizeBrand(ref.brand);
    const key = `${ref.type}|${brand}|${ref.code_norm}`;
    if (ref.code_norm === file.article.code_norm || seen.has(key)) continue;
    seen.add(key);
    await db.query(
      'INSERT INTO product_cross_refs (product_id, type, brand, code, code_norm, verified) VALUES (?, ?, ?, ?, ?, ?)',
      [productId, ref.type, brand, ref.code, ref.code_norm, ref.verified ? 1 : 0],
    );
  }

  await db.query('DELETE FROM product_fitment WHERE product_id = ?', [productId]);
  for (const f of file.fitment) {
    await db.query(
      `INSERT INTO product_fitment (product_id, make, model, chassis, modification, engine_code, engine_cc, power_kw,
                                    power_hp, fuel, body, year_from, month_from, year_to, month_to, position, verified)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        productId, f.make, f.model, f.chassis ?? null, f.modification ?? null, f.engine_code ?? null,
        f.engine_cc ?? null, f.power_kw ?? null, f.power_hp ?? null, f.fuel ?? null, f.body ?? null,
        f.year_from ?? null, f.month_from ?? null, f.year_to ?? null, f.month_to ?? null, f.position ?? null,
        f.verified ? 1 : 0,
      ],
    );
  }

  // Photos: keep the Telegram file_id of a photo whose content did not change.
  const [oldPhotos] = await db.query<RowDataPacket[]>(
    'SELECT sha256, telegram_file_id FROM product_photos WHERE product_id = ? AND telegram_file_id IS NOT NULL',
    [productId],
  );
  const fileIds = new Map(oldPhotos.map((p) => [p.sha256 as string, p.telegram_file_id as string]));
  await db.query('DELETE FROM product_photos WHERE product_id = ?', [productId]);
  for (const [i, photo] of file.photos.entries()) {
    await db.query<ResultSetHeader>(
      'INSERT INTO product_photos (product_id, seq, file, sha256, telegram_file_id) VALUES (?, ?, ?, ?, ?)',
      [productId, i + 1, photo.file, photo.sha256, fileIds.get(photo.sha256) ?? null],
    );
  }
  return 'loaded';
}

/** Loads every valid file under root/articles. Invalid and unknown files are reported, not loaded. */
export async function loadAll(root: string, opts: { dryRun: boolean }, deps: LoadDeps): Promise<LoadReport> {
  const report: LoadReport = { loaded: [], unchanged: [], skipped: [], untyped: [] };
  for (const abs of (await listJsonFiles(join(root, 'articles'))).sort()) {
    const file = relative(root, abs).split(sep).join('/');
    let raw: Buffer;
    let data: unknown;
    try {
      raw = await readFile(abs);
      data = JSON.parse(raw.toString('utf8'));
    } catch (e) {
      report.skipped.push({ file, reason: `cannot read JSON: ${(e as Error).message}` });
      continue;
    }
    const errors = validateArticle(data, file);
    if (errors.length > 0) {
      report.skipped.push({ file, reason: `invalid: ${errors.join('; ')}` });
      continue;
    }
    const article = data as ArticleFile;
    const sha = createHash('sha256').update(raw).digest('hex');

    let result: LoadResult;
    try {
      if (opts.dryRun) {
        result = (await findProduct(deps.db, article)) === null ? 'no_product' : 'loaded';
      } else {
        result = await deps.tx((db) => loadArticle(db, article, sha, deps.now()));
      }
    } catch (e) {
      // One bad file (e.g. a value too long for its column) must not stop the others.
      report.skipped.push({ file, reason: `load failed: ${(e as Error).message}` });
      continue;
    }
    if (result === 'loaded') report.loaded.push(file);
    else if (result === 'unchanged') report.unchanged.push(file);
    else report.skipped.push({ file, reason: `no product ${article.article.brand} ${article.article.code_norm} in the DB` });
  }
  // Derived columns follow the code (dictionary, model rules), so they are
  // recomputed for every product, also for files that did not change.
  if (!opts.dryRun) report.untyped = await deps.tx((db) => refreshDerived(db));
  return report;
}

/**
 * Recomputes what is derived from the loaded data by rules in code: the part
 * type of every enriched product and the model families of every fitment row.
 * Returns the products that got no part type ("BRAND CODE: name").
 */
export async function refreshDerived(db: Queryable): Promise<string[]> {
  const [infos] = await db.query<RowDataPacket[]>(
    `SELECT i.product_id, i.name_en, i.name_ru, i.status, p.brand, p.code_raw
       FROM product_info i JOIN products p ON p.id = i.product_id ORDER BY p.brand, p.code_raw`,
  );
  const untyped: string[] = [];
  for (const r of infos) {
    const type = partTypeOf(r.name_en, r.name_ru);
    await db.query('UPDATE product_info SET part_type = ? WHERE product_id = ?', [type, r.product_id]);
    if (type === null && r.status !== 'not_found') untyped.push(`${r.brand} ${r.code_raw}: ${r.name_en ?? r.name_ru ?? '(no name)'}`);
  }

  await db.query('DELETE FROM product_fitment_models');
  const [rows] = await db.query<RowDataPacket[]>('SELECT id, model, chassis FROM product_fitment');
  for (const r of rows) {
    for (const family of fitmentFamilies(r.model as string, r.chassis as string | null)) {
      await db.query('INSERT IGNORE INTO product_fitment_models (fitment_id, model_family) VALUES (?, ?)', [
        r.id,
        family.slice(0, 128),
      ]);
    }
  }
  return untyped;
}
