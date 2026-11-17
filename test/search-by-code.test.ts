// Integration test against the local MySQL from .env. Every test inserts its
// own fixtures inside a transaction and rolls back, so real data is untouched.
import { after, afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import type { PoolConnection, ResultSetHeader } from 'mysql2/promise';
import { pool } from '../src/db.ts';
import { searchByCode } from '../src/search/search-by-code.ts';

const DEFAULT_MARKUP = 15;
let conn: PoolConnection;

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
  const c = await dealer('ZZ_C', 0);
  const off = await dealer('ZZ_OFF', 5, 0);

  const product = (code: string, raw: string, description: string | null) =>
    insert('INSERT INTO products (brand, code_norm, code_raw, description) VALUES (?, ?, ?, ?)', [
      'ZZTEST',
      code,
      raw,
      description,
    ]);
  const p1 = await product('ZZT001', 'ZZT-001', 'Колодки');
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
    assert.equal(r.codeRaw, 'ZZT-001');
    assert.equal(r.title, 'Колодки');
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
  assert.equal(results[0]?.title, 'Датчик');
});

test('result has no dealer fields', async () => {
  const [r] = await searchByCode(conn, 'ZZT001', DEFAULT_MARKUP);
  assert.ok(r);
  assert.deepEqual(Object.keys(r).sort(), ['brand', 'codeRaw', 'offerId', 'priceAmd', 'title']);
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
