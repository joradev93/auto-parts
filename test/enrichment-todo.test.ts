// Integration test against the local MySQL from .env. Every test inserts its
// own fixtures inside a transaction and rolls back, so real data is untouched.
import { after, afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import type { PoolConnection, ResultSetHeader } from 'mysql2/promise';
import { pool } from '../src/db.ts';
import { listTodo } from '../src/enrichment/todo.ts';

let conn: PoolConnection;
const CODES = ['ZZT001', 'ZZT002', 'ZZO001', 'ZZN001'];
const none = () => false;

async function insert(sql: string, params: unknown[]): Promise<number> {
  const [res] = await conn.query<ResultSetHeader>(sql, params);
  return res.insertId;
}

beforeEach(async () => {
  conn = await pool.getConnection();
  await conn.beginTransaction();
  const dealer = await insert('INSERT INTO dealers (code, name) VALUES (?, ?)', ['ZZ_A', 'ZZ_A']);
  const product = (brand: string, code: string, raw: string, description: string | null) =>
    insert('INSERT INTO products (brand, code_norm, code_raw, description) VALUES (?, ?, ?, ?)', [
      brand,
      code,
      raw,
      description,
    ]);
  const offer = (productId: number, title: string | null) =>
    insert(
      'INSERT INTO offers (dealer_id, product_id, qty, price_amd, dealer_title, synced_at) VALUES (?, ?, 1, 100, ?, NOW())',
      [dealer, productId, title],
    );
  await offer(await product('ZZTEST', 'ZZT002', 'ZZT-002', null), 'Фильтр');
  await offer(await product('ZZTEST', 'ZZT001', 'ZZT-001', 'Колодки'), 'ignored');
  await offer(await product('ZZOTHER', 'ZZO001', 'ZZO 001', 'Датчик'), null);
  await product('ZZTEST', 'ZZN001', 'ZZN001', 'No offers');
});

afterEach(async () => {
  await conn.rollback();
  conn.release();
});

after(() => pool.end());

test('lists products without a JSON file, biggest brand first', async () => {
  const { items } = await listTodo(conn, { codes: CODES }, none);
  assert.deepEqual(items, [
    {
      brand: 'ZZTEST',
      code_raw: 'ZZT-001',
      code_norm: 'ZZT001',
      dealer: 'ZZ_A',
      dealer_description_ru: 'Колодки',
      file: 'articles/ZZTEST/ZZT001.json',
    },
    {
      brand: 'ZZTEST',
      code_raw: 'ZZT-002',
      code_norm: 'ZZT002',
      dealer: 'ZZ_A',
      dealer_description_ru: 'Фильтр',
      file: 'articles/ZZTEST/ZZT002.json',
    },
    {
      brand: 'ZZOTHER',
      code_raw: 'ZZO 001',
      code_norm: 'ZZO001',
      dealer: 'ZZ_A',
      dealer_description_ru: 'Датчик',
      file: 'articles/ZZOTHER/ZZO001.json',
    },
  ]);
});

test('skips articles that already have a file', async () => {
  const { items } = await listTodo(conn, { codes: CODES }, (p) => p === 'articles/ZZTEST/ZZT001.json');
  assert.deepEqual(
    items.map((i) => i.code_norm),
    ['ZZT002', 'ZZO001'],
  );
});

test('filters by brand and codes, then limits', async () => {
  const byBrand = await listTodo(conn, { brand: 'zzother' }, none);
  assert.deepEqual(byBrand.items.map((i) => i.code_norm), ['ZZO001']);

  const byCode = await listTodo(conn, { codes: ['zzt-002'] }, none);
  assert.deepEqual(byCode.items.map((i) => i.code_norm), ['ZZT002']);

  const limited = await listTodo(
    conn,
    { codes: CODES, limit: 1 },
    (p) => p === 'articles/ZZTEST/ZZT001.json',
  );
  assert.deepEqual(limited.items.map((i) => i.code_norm), ['ZZT002'], 'limit applies after skipping');
});

test('product without offers is not listed', async () => {
  const { items } = await listTodo(conn, { codes: ['ZZN001'] }, none);
  assert.deepEqual(items, []);
});

test('reports brand folder collisions', async () => {
  await insert('INSERT INTO products (brand, code_norm, code_raw) VALUES (?, ?, ?)', ['ZZ/TEST', 'ZZC001', 'ZZC001']);
  await insert('INSERT INTO products (brand, code_norm, code_raw) VALUES (?, ?, ?)', ['ZZ TEST', 'ZZC002', 'ZZC002']);
  const { collisions } = await listTodo(conn, { codes: CODES }, none);
  assert.ok(collisions.includes('ZZ_TEST'), JSON.stringify(collisions));
});
