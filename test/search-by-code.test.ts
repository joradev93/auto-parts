// Integration test against the local MySQL from .env. Every test inserts its
// own fixtures inside a transaction and rolls back, so real data is untouched.
import { after, afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import type { PoolConnection, ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { pool } from '../src/db.ts';
import { logSearch } from '../src/ai/request-store.ts';
import { searchByCode } from '../src/search/search-by-code.ts';

const DEFAULT_MARKUP = 15;
let conn: PoolConnection;
let dealerB: number;
let p1: number;

async function insert(sql: string, params: unknown[]): Promise<number> {
  const [res] = await conn.query<ResultSetHeader>(sql, params);
  return res.insertId;
}

beforeEach(async () => {
  conn = await pool.getConnection();
  await conn.beginTransaction();

  const dealer = (code: string, markup: number | null, active = 1) =>
    insert('INSERT INTO dealers (code, name, markup_percent, is_active) VALUES (?, ?, ?, ?)', [
      code,
      code,
      markup,
      active,
    ]);
  const a = await dealer('ZZ_A', 5);
  const b = await dealer('ZZ_B', null);
  dealerB = b;
  const c = await dealer('ZZ_C', 0);
  const off = await dealer('ZZ_OFF', 5, 0);

  const product = (code: string, raw: string, description: string | null) =>
    insert('INSERT INTO products (brand, code_norm, code_raw, description) VALUES (?, ?, ?, ?)', [
      'ZZTEST',
      code,
      raw,
      description,
    ]);
  p1 = await product('ZZT001', 'ZZT-001', 'Колодки');
  const p2 = await product('ZZT002', 'ZZT-002', null);

  const offer = (dealerId: number, productId: number, price: number, qty: number, title: string | null = null) =>
    insert(
      `INSERT INTO offers (dealer_id, product_id, qty, price_amd, dealer_title, synced_at)
       VALUES (?, ?, ?, ?, ?, NOW())`,
      [dealerId, productId, qty, price, title],
    );
  await offer(a, p1, 800, 3); // 5%  -> 840
  await offer(b, p1, 800, 1); // 15% -> 920
  await offer(c, p1, 862, 1); // 0%  -> 870
  await offer(off, p1, 100, 5); // inactive dealer -> excluded
  await offer(a, p2, 500, 0); // qty 0 -> excluded
  await offer(b, p2, 300, 2, 'Датчик'); // 15% -> 345 -> 350
});

afterEach(async () => {
  await conn.rollback();
  conn.release();
});

after(async () => {
  await pool.end();
});

test('returns all in-stock offers of active dealers, cheapest first', async () => {
  const results = await searchByCode(conn, 'ZZT001', DEFAULT_MARKUP);
  assert.deepEqual(
    results.map((r) => r.priceAmd),
    [840, 870, 920],
  );
  for (const r of results) {
    assert.equal(r.brand, 'ZZTEST');
    assert.equal(r.displayCode, 'ZZT-001');
    assert.equal(r.dealerTitle, 'Колодки');
    assert.equal(r.match, 'exact');
  }
});

test('own markup 0 does not fall back to default', async () => {
  const results = await searchByCode(conn, 'ZZT001', DEFAULT_MARKUP);
  assert.ok(results.some((r) => r.priceAmd === 870));
  assert.ok(!results.some((r) => r.priceAmd === 990));
});

test('normalizes the query', async () => {
  const results = await searchByCode(conn, 'zzт-001', DEFAULT_MARKUP); // Cyrillic т
  assert.equal(results.length, 3);
});

test('falls back to dealer title and skips qty 0', async () => {
  const results = await searchByCode(conn, 'ZZT002', DEFAULT_MARKUP);
  assert.equal(results.length, 1);
  assert.equal(results[0]?.priceAmd, 350);
  assert.equal(results[0]?.dealerTitle, 'Датчик');
});

test('result has no dealer fields', async () => {
  const [r] = await searchByCode(conn, 'ZZT001', DEFAULT_MARKUP);
  assert.ok(r);
  assert.deepEqual(Object.keys(r).sort(), [
    'brand',
    'brandCountry',
    'dealerTitle',
    'displayCode',
    'madeIn',
    'match',
    'names',
    'offerId',
    'photo',
    'position',
    'priceAmd',
    'productId',
  ]);
});

test('database rejects a negative dealer markup', async () => {
  // A negative markup would show a price below the dealer price.
  await assert.rejects(
    conn.query('INSERT INTO dealers (code, name, markup_percent) VALUES (?, ?, ?)', ['ZZ_NEG', 'ZZ_NEG', -5]),
    /chk_dealers_markup_percent/,
  );
});

test('empty or unknown code returns []', async () => {
  assert.deepEqual(await searchByCode(conn, ' - ', DEFAULT_MARKUP), []);
  assert.deepEqual(await searchByCode(conn, 'ZZT999', DEFAULT_MARKUP), []);
});

// --- cross-references ---------------------------------------------------------

let p3: number;

/** An enriched product ZZT003 whose own description contains its code. */
async function addAnalog(): Promise<void> {
  p3 = await insert('INSERT INTO products (brand, code_norm, code_raw, description) VALUES (?, ?, ?, ?)', [
    'ZZTEST',
    'ZZT003',
    'ZZT-003',
    'Опора, ZZT-003',
  ]);
  await insert(
    'INSERT INTO offers (dealer_id, product_id, qty, price_amd, dealer_title, synced_at) VALUES (?, ?, 2, 100, ?, NOW())',
    [dealerB, p3, 'Опора ZZT-003'],
  ); // 15% -> 115 -> 120
  await conn.query(
    `INSERT INTO product_info (product_id, status, name_en, name_ru, name_hy, brand_country, made_in, is_car_maker,
                               researched_at, file_sha256, loaded_at)
     VALUES (?, 'done', 'Ball joint', 'Опора шаровая', 'Գնդային հոդ', 'Japan', 'Taiwan', 0, NOW(), ?, NOW())`,
    [p3, 'a'.repeat(64)],
  );
  const ref = (type: string, brand: string, code: string, verified: number) =>
    conn.query(
      'INSERT INTO product_cross_refs (product_id, type, brand, code, code_norm, verified) VALUES (?, ?, ?, ?, ?, ?)',
      [p3, type, brand, code, code.replace(/[^A-Z0-9]/gi, '').toUpperCase(), verified],
    );
  await ref('oem', 'TOYOTA', 'ZZ330-09295', 1);
  await ref('analog', 'FEBI', 'ZZ02800', 0);
  await ref('analog', 'FEBI', 'ZZ028', 1);
  await ref('analog', 'HYUNDAI/KIA', 'ZZ530-00000', 1);
  await ref('analog', 'ZZOTHER', 'ZZA111', 0);
  await ref('oem', 'ZZCAR', 'ZZA111', 1);
  await ref('analog', 'ZZTEST', 'ZZT-002', 1);
  await conn.query("INSERT INTO product_photos (product_id, seq, file, sha256) VALUES (?, 2, 'photos/ZZTEST/ZZT003/2.jpg', ?)", [
    p3,
    'b'.repeat(64),
  ]);
  await conn.query(
    "INSERT INTO product_photos (product_id, seq, file, sha256, telegram_file_id) VALUES (?, 1, 'photos/ZZTEST/ZZT003/1.jpg', ?, 'F1')",
    [p3, 'a'.repeat(64)],
  );
}

test('verified cross-ref gives an analog with the customer code and no dealer code', async () => {
  await addAnalog();
  const results = await searchByCode(conn, 'ZZ330-09295', DEFAULT_MARKUP);
  assert.equal(results.length, 1);
  const [r] = results;
  assert.equal(r?.match, 'analog');
  assert.equal(r?.displayCode, 'ZZ330-09295');
  assert.equal(r?.brand, 'ZZTEST');
  assert.equal(r?.dealerTitle, null);
  assert.equal(r?.productId, p3);
  // The photo path is internal (the card sender reads the file; Telegram gets
  // only its bytes), so it is left out of the leak check.
  const json = JSON.stringify(results.map(({ photo: _photo, ...shown }) => shown));
  assert.ok(!json.includes('ZZT003') && !json.includes('ZZT-003'), json);
});

test('unverified cross-ref gives analog_unverified', async () => {
  await addAnalog();
  const [r] = await searchByCode(conn, 'ZZ02800', DEFAULT_MARKUP);
  assert.equal(r?.match, 'analog_unverified');
});

test('a code shorter than 6 characters gets no analogs', async () => {
  await addAnalog();
  assert.deepEqual(await searchByCode(conn, 'ZZ028', DEFAULT_MARKUP), []);
});

test('brand filter keeps only that brand cross-refs', async () => {
  await addAnalog();
  assert.equal((await searchByCode(conn, 'ZZ02800', DEFAULT_MARKUP, 'febi')).length, 1);
  assert.deepEqual(await searchByCode(conn, 'ZZ02800', DEFAULT_MARKUP, 'MEYLE'), []);
  assert.equal((await searchByCode(conn, 'ZZ33009295', DEFAULT_MARKUP, ' Toyota ')).length, 1);
  assert.equal((await searchByCode(conn, 'ZZ33009295', DEFAULT_MARKUP, null)).length, 1);
});

test('brand aliases match', async () => {
  await addAnalog();
  assert.equal((await searchByCode(conn, 'ZZ53000000', DEFAULT_MARKUP, 'Kia')).length, 1);
  assert.equal((await searchByCode(conn, 'ZZ53000000', DEFAULT_MARKUP, 'hyundai')).length, 1);
});

test('exact match ignores the brand', async () => {
  const results = await searchByCode(conn, 'ZZT-001', DEFAULT_MARKUP, 'OTHER');
  assert.equal(results.length, 3);
  assert.ok(results.every((r) => r.match === 'exact'));
});

test('a product matched exactly and by cross-ref counts once as exact', async () => {
  await conn.query(
    "INSERT INTO product_cross_refs (product_id, type, brand, code, code_norm, verified) VALUES (?, 'analog', 'X', 'ZZT001', 'ZZT001', 1)",
    [p1],
  );
  const results = await searchByCode(conn, 'ZZT001', DEFAULT_MARKUP);
  assert.equal(results.length, 3);
  assert.ok(results.every((r) => r.match === 'exact'));
});

test('verified wins over unverified for the same product', async () => {
  await addAnalog();
  const results = await searchByCode(conn, 'ZZA111', DEFAULT_MARKUP);
  assert.deepEqual(results.map((r) => r.match), ['analog']);
});

test('exact results come before analogs even when an analog is cheaper', async () => {
  await addAnalog();
  const results = await searchByCode(conn, 'ZZT-002', DEFAULT_MARKUP);
  assert.deepEqual(
    results.map((r) => [r.match, r.priceAmd]),
    [
      ['exact', 350],
      ['analog', 120],
    ],
  );
});

test('names, countries and the first photo come from the enrichment tables', async () => {
  await addAnalog();
  const [r] = await searchByCode(conn, 'ZZ33009295', DEFAULT_MARKUP);
  assert.deepEqual(r?.names, { hy: 'Գնդային հոդ', ru: 'Опора шаровая', en: 'Ball joint' });
  assert.equal(r?.brandCountry, 'Japan');
  assert.equal(r?.madeIn, 'Taiwan');
  assert.equal(r?.photo?.file, 'photos/ZZTEST/ZZT003/1.jpg');
  assert.equal(r?.photo?.telegramFileId, 'F1');
  const [plain] = await searchByCode(conn, 'ZZT001', DEFAULT_MARKUP);
  assert.deepEqual(plain?.names, { hy: null, ru: null, en: null });
  assert.equal(plain?.photo, null);
});

test('logSearch returns the new id and stores the brand', async () => {
  const id = await logSearch(conn, { chatId: -999001, source: 'ai', query: 'MEYLE 1', codeNorm: '1', resultsCount: 0, brand: 'MEYLE' });
  const [rows] = await conn.query<RowDataPacket[]>('SELECT brand, telegram_chat_id FROM search_log WHERE id = ?', [id]);
  assert.equal(rows[0]?.brand, 'MEYLE');
  assert.equal(Number(rows[0]?.telegram_chat_id), -999001);
});
