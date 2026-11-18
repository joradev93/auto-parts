// Integration test against the local MySQL from .env. Every test runs inside a
// transaction that is rolled back, so real data is untouched.
import { after, afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { PoolConnection, ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { pool } from '../src/db.ts';
import { loadAll, loadArticle, refreshDerived } from '../src/enrichment/load.ts';
import type { ArticleFile } from '../src/enrichment/types.ts';

const T0 = new Date('2026-11-18T10:00:00Z');
const SHA_A = 'a'.repeat(64);
const SHA_B = 'b'.repeat(64);

let conn: PoolConnection;
let productId: number;

beforeEach(async () => {
  conn = await pool.getConnection();
  await conn.beginTransaction();
  const [res] = await conn.query<ResultSetHeader>(
    'INSERT INTO products (brand, code_norm, code_raw, description) VALUES (?, ?, ?, ?)',
    ['ZZTEST', 'ZZT001', 'ZZT-001', 'Опора'],
  );
  productId = res.insertId;
});

afterEach(async () => {
  await conn.rollback();
  conn.release();
});

after(async () => {
  await pool.end();
});

function article(): ArticleFile {
  return {
    schema_version: 1,
    article: { brand: 'ZZTEST', code_raw: 'ZZT-001', code_norm: 'ZZT001', dealer: 'AUTOGO', dealer_description_ru: 'Опора' },
    status: 'done',
    researched_at: '2026-11-18T09:00:00Z',
    researched_by: 'claude-code/claude-opus-5-5',
    sources: [
      {
        id: 's1',
        url: 'https://shop.example.com/zzt001',
        site: 'shop.example.com',
        kind: 'shop',
        fetched_at: '2026-11-18T08:00:00Z',
        gave: ['cross_refs', 'fitment'],
      },
      {
        id: 's2',
        url: 'https://catalog.example.com/zzt001',
        site: 'catalog.example.com',
        kind: 'brand_catalog',
        brand: 'ZZTEST',
        fetched_at: '2026-11-18T08:00:00Z',
        gave: ['name.en', 'name.ru', 'position', 'brand.country', 'made_in', 'cross_refs', 'fitment', 'photos'],
      },
    ],
    name: {
      en: { value: 'Ball joint', source_ids: ['s2'] },
      ru: { value: 'Опора шаровая', source_ids: ['s2'] },
      hy: { value: 'Գնդային հոդ', translated_from: 'ru' },
    },
    position: { value: 'front lower', source_ids: ['s2'] },
    brand: { name: 'ZZTEST', is_car_maker: false, country: { value: 'Japan', source_ids: ['s2'] } },
    made_in: { value: 'Taiwan', source_ids: ['s2'] },
    cross_refs: [
      { type: 'oem', brand: 'TOYOTA', code: '43330-09295', code_norm: '4333009295', source_ids: ['s2'], verified: true },
      { type: 'analog', brand: 'FEBI', code: '43028', code_norm: '43028', source_ids: ['s1'], verified: false },
      { type: 'analog', brand: 'ZZTEST', code: 'ZZT 001', code_norm: 'ZZT001', source_ids: ['s1'], verified: false },
    ],
    fitment: [
      { make: 'TOYOTA', model: 'Hilux', chassis: 'GUN125', year_from: 2015, year_to: 2020, source_ids: ['s2'], verified: true },
      { make: 'TOYOTA', model: 'Fortuner', year_from: 2015, source_ids: ['s1'], verified: false },
    ],
    photos: [
      { file: 'photos/ZZTEST/ZZT001/1.jpg', image_url: 'https://catalog.example.com/1.jpg', source_id: 's2', sha256: SHA_A, bytes: 100 },
      { file: 'photos/ZZTEST/ZZT001/2.jpg', image_url: 'https://catalog.example.com/2.jpg', source_id: 's2', sha256: SHA_B, bytes: 200 },
    ],
    notes: [],
    searched: [{ what: 'web search: "ZZTEST ZZT001"', at: '2026-11-18T07:00:00Z', useful: true }],
  };
}

async function rows(sql: string): Promise<RowDataPacket[]> {
  const [r] = await conn.query<RowDataPacket[]>(sql, [productId]);
  return r;
}
const info = async () => (await rows('SELECT * FROM product_info WHERE product_id = ?'))[0];
const refs = () => rows('SELECT * FROM product_cross_refs WHERE product_id = ? ORDER BY code_norm');
const fitment = () => rows('SELECT * FROM product_fitment WHERE product_id = ? ORDER BY id');
const photos = () => rows('SELECT * FROM product_photos WHERE product_id = ? ORDER BY seq');

test('loadArticle stores info, cross-refs, fitment and photos', async () => {
  assert.equal(await loadArticle(conn, article(), SHA_A, T0), 'loaded');
  const i = await info();
  assert.equal(i?.status, 'done');
  assert.equal(i?.name_en, 'Ball joint');
  assert.equal(i?.name_ru, 'Опора шаровая');
  assert.equal(i?.name_hy, 'Գնդային հոդ');
  assert.equal(i?.position, 'front lower');
  assert.equal(i?.brand_country, 'Japan');
  assert.equal(i?.made_in, 'Taiwan');
  assert.equal(i?.is_car_maker, 0);
  assert.equal(i?.file_sha256, SHA_A);

  const r = await refs();
  assert.deepEqual(
    r.map((x) => [x.type, x.brand, x.code, x.code_norm, x.verified]),
    [
      ['oem', 'TOYOTA', '43330-09295', '4333009295', 1],
      ['analog', 'FEBI', '43028', '43028', 0],
    ].sort((a, b) => String(a[3]).localeCompare(String(b[3]))),
  );

  const f = await fitment();
  assert.equal(f.length, 2);
  assert.equal(f[0]!.chassis, 'GUN125');
  assert.equal(f[0]!.year_to, 2020);
  assert.equal(f[1]!.model, 'Fortuner');
  assert.equal(f[1]!.verified, 0);

  const p = await photos();
  assert.deepEqual(
    p.map((x) => [x.seq, x.file, x.sha256, x.telegram_file_id]),
    [
      [1, 'photos/ZZTEST/ZZT001/1.jpg', SHA_A, null],
      [2, 'photos/ZZTEST/ZZT001/2.jpg', SHA_B, null],
    ],
  );
});

test('a cross-ref equal to the product own code is not stored', async () => {
  await loadArticle(conn, article(), SHA_A, T0);
  assert.ok(!(await refs()).some((x) => x.code_norm === 'ZZT001'));
});

test('unchanged file is skipped', async () => {
  await loadArticle(conn, article(), SHA_A, T0);
  const before = (await refs()).map((x) => x.id);
  assert.equal(await loadArticle(conn, article(), SHA_A, T0), 'unchanged');
  assert.deepEqual((await refs()).map((x) => x.id), before);
});

test('changed file replaces rows and keeps telegram_file_id of an unchanged photo', async () => {
  await loadArticle(conn, article(), SHA_A, T0);
  await conn.query("UPDATE product_photos SET telegram_file_id = 'F1' WHERE product_id = ? AND seq = 1", [productId]);
  await conn.query("UPDATE product_photos SET telegram_file_id = 'F2' WHERE product_id = ? AND seq = 2", [productId]);

  const changed = article();
  changed.cross_refs = changed.cross_refs.filter((c) => c.brand !== 'FEBI');
  changed.photos[1]!.sha256 = 'c'.repeat(64);
  assert.equal(await loadArticle(conn, changed, SHA_B, T0), 'loaded');

  assert.deepEqual((await refs()).map((x) => x.code_norm), ['4333009295']);
  assert.deepEqual((await photos()).map((x) => x.telegram_file_id), ['F1', null]);
  assert.equal((await info())?.file_sha256, SHA_B);
});

test('unknown product is not loaded', async () => {
  const other = article();
  other.article = { ...other.article, code_raw: 'ZZT-404', code_norm: 'ZZT404' };
  assert.equal(await loadArticle(conn, other, SHA_A, T0), 'no_product');
  const [r] = await conn.query<RowDataPacket[]>(
    "SELECT COUNT(*) AS n FROM product_info i JOIN products p ON p.id = i.product_id WHERE p.code_norm = 'ZZT404'",
  );
  assert.equal(Number(r[0]!.n), 0);
});

test('not_found file stores the status and no child rows', async () => {
  const nf = article();
  nf.status = 'not_found';
  nf.name = { en: null, ru: null, hy: null };
  nf.position = null;
  nf.made_in = null;
  nf.cross_refs = [];
  nf.fitment = [];
  nf.photos = [];
  assert.equal(await loadArticle(conn, nf, SHA_A, T0), 'loaded');
  assert.equal((await info())?.status, 'not_found');
  assert.equal((await refs()).length, 0);
  assert.equal((await fitment()).length, 0);
  assert.equal((await photos()).length, 0);
});

test('loadAll loads valid files and reports invalid and unknown ones', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'zz-enrich-'));
  try {
    await mkdir(path.join(root, 'articles/ZZTEST'), { recursive: true });
    await writeFile(path.join(root, 'articles/ZZTEST/ZZT001.json'), JSON.stringify(article()));
    const broken = { ...article(), schema_version: 2 };
    broken.article = { ...broken.article, code_raw: 'ZZT-002', code_norm: 'ZZT002' };
    await writeFile(path.join(root, 'articles/ZZTEST/ZZT002.json'), JSON.stringify(broken));
    const unknown = article();
    unknown.article = { ...unknown.article, code_raw: 'ZZT-404', code_norm: 'ZZT404' };
    unknown.photos = [];
    await writeFile(path.join(root, 'articles/ZZTEST/ZZT404.json'), JSON.stringify(unknown));

    const deps = { db: conn, tx: <T>(fn: (db: typeof conn) => Promise<T>) => fn(conn), now: () => T0 };

    const dry = await loadAll(root, { dryRun: true }, deps);
    assert.deepEqual(dry.loaded, ['articles/ZZTEST/ZZT001.json']);
    assert.equal(await info(), undefined, 'dry run writes nothing');

    const report = await loadAll(root, { dryRun: false }, deps);
    assert.deepEqual(report.loaded, ['articles/ZZTEST/ZZT001.json']);
    assert.deepEqual(
      report.skipped.map((s) => s.file),
      ['articles/ZZTEST/ZZT002.json', 'articles/ZZTEST/ZZT404.json'],
    );
    assert.ok(report.skipped[0]!.reason.includes('schema_version'), report.skipped[0]!.reason);
    assert.ok(report.skipped[1]!.reason.includes('no product'), report.skipped[1]!.reason);
    assert.equal((await info())?.status, 'done');

    const again = await loadAll(root, { dryRun: false }, deps);
    assert.deepEqual(again.unchanged, ['articles/ZZTEST/ZZT001.json']);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('loadAll skips a file the DB rejects and goes on with the others', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'zz-enrich-'));
  try {
    await conn.query("INSERT INTO products (brand, code_norm, code_raw) VALUES ('ZZTEST', 'ZZT005', 'ZZT-005')");
    await mkdir(path.join(root, 'articles/ZZTEST'), { recursive: true });
    const tooLong = article();
    tooLong.article = { ...tooLong.article, code_raw: 'ZZT-005', code_norm: 'ZZT005' };
    tooLong.photos = [];
    tooLong.fitment[0]!.chassis = 'X'.repeat(300);
    await writeFile(path.join(root, 'articles/ZZTEST/ZZT005.json'), JSON.stringify(tooLong));
    await writeFile(path.join(root, 'articles/ZZTEST/ZZT001.json'), JSON.stringify(article()));

    // A failed file rolls back its own transaction only.
    const tx = async <T>(fn: (db: typeof conn) => Promise<T>): Promise<T> => {
      await conn.query('SAVEPOINT one_file');
      try {
        const r = await fn(conn);
        await conn.query('RELEASE SAVEPOINT one_file');
        return r;
      } catch (e) {
        await conn.query('ROLLBACK TO SAVEPOINT one_file');
        throw e;
      }
    };
    const report = await loadAll(root, { dryRun: false }, { db: conn, tx, now: () => T0 });
    assert.deepEqual(report.loaded, ['articles/ZZTEST/ZZT001.json']);
    assert.equal(report.skipped.length, 1);
    assert.equal(report.skipped[0]!.file, 'articles/ZZTEST/ZZT005.json');
    assert.match(report.skipped[0]!.reason, /load failed/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('long real-world values fit the columns', async () => {
  const long = article();
  long.fitment[0]!.chassis = 'GGN155, GGN165, GUN15#, GUN16#, KUN156, KUN165, LAN155, TGN156, TGN16#';
  long.fitment[0]!.modification = 'M'.repeat(250);
  assert.equal(await loadArticle(conn, long, SHA_A, T0), 'loaded');
});

const families = async () => {
  const [r] = await conn.query<RowDataPacket[]>(
    `SELECT m.model_family FROM product_fitment_models m JOIN product_fitment f ON f.id = m.fitment_id
      WHERE f.product_id = ? ORDER BY m.model_family`,
    [productId],
  );
  return r.map((x) => x.model_family as string);
};

test('refreshDerived sets part_type and model families, and lists untyped products', async () => {
  const a = article();
  a.fitment[0]!.model = '4 RUNNER III';
  await loadArticle(conn, a, SHA_A, T0);
  const [odd] = await conn.query<ResultSetHeader>(
    "INSERT INTO products (brand, code_norm, code_raw) VALUES ('ZZTEST', 'ZZT007', 'ZZT-007')",
  );
  await conn.query(
    `INSERT INTO product_info (product_id, status, name_en, is_car_maker, researched_at, file_sha256, loaded_at)
     VALUES (?, 'partial', 'Something odd', 0, NOW(), ?, NOW())`,
    [odd.insertId, SHA_B],
  );
  const untyped = await refreshDerived(conn);
  assert.equal((await info())?.part_type, 'ball joint');
  assert.deepEqual(await families(), ['4RUNNER', 'FORTUNER']);
  assert.ok(untyped.includes('ZZTEST ZZT-007: Something odd'), JSON.stringify(untyped));
});

test('loadAll refreshes derived columns also for unchanged files', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'zz-enrich-'));
  try {
    await mkdir(path.join(root, 'articles/ZZTEST'), { recursive: true });
    await writeFile(path.join(root, 'articles/ZZTEST/ZZT001.json'), JSON.stringify(article()));
    const deps = { db: conn, tx: <T>(fn: (db: typeof conn) => Promise<T>) => fn(conn), now: () => T0 };
    await loadAll(root, { dryRun: false }, deps);
    await conn.query('UPDATE product_info SET part_type = NULL WHERE product_id = ?', [productId]);
    const again = await loadAll(root, { dryRun: false }, deps);
    assert.deepEqual(again.unchanged, ['articles/ZZTEST/ZZT001.json']);
    assert.equal((await info())?.part_type, 'ball joint');
    assert.ok(Array.isArray(again.untyped));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
