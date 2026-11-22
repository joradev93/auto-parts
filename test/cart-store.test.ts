// Integration test against the local MySQL from .env. Every test runs inside a
// transaction that is rolled back, so real data is untouched.
import { after, afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import type { PoolConnection, ResultSetHeader } from 'mysql2/promise';
import { pool } from '../src/db.ts';
import {
  clearCart,
  deleteCartItem,
  findCartItem,
  insertCartItem,
  listCart,
  offerQtyInCart,
  setCartQty,
  type LineSearch,
} from '../src/cart/cart-store.ts';

const CHAT = -999001;
const OTHER = -999002;
const NOW = new Date('2026-11-20T10:00:00Z');
const daysAgo = (n: number) => new Date(NOW.getTime() - n * 86_400_000);

let conn: PoolConnection;
let offerId: number;
let vehicleId: number;

async function insert(sql: string, params: unknown[]): Promise<number> {
  const [res] = await conn.query<ResultSetHeader>(sql, params);
  return res.insertId;
}

const search = (over: Partial<LineSearch> = {}): LineSearch => ({
  searchLogId: null,
  searchedCode: null,
  matchKind: 'exact',
  customerTitle: null,
  chatVehicleId: null,
  carText: null,
  ...over,
});

beforeEach(async () => {
  conn = await pool.getConnection();
  await conn.beginTransaction();
  const dealer = await insert('INSERT INTO dealers (code, name, markup_percent, is_active) VALUES (?, ?, ?, ?)', ['ZZ_A', 'ZZ_A', 5, 1]);
  const product = await insert('INSERT INTO products (brand, code_norm, code_raw, description) VALUES (?, ?, ?, ?)', [
    'ZZTEST',
    'ZZT001',
    'ZZT-001',
    'Колодки',
  ]);
  offerId = await insert('INSERT INTO offers (dealer_id, product_id, qty, price_amd, synced_at) VALUES (?, ?, ?, ?, NOW())', [
    dealer,
    product,
    5,
    800,
  ]);
  vehicleId = await insert(
    `INSERT INTO chat_vehicles (telegram_chat_id, vin, pattern, source, status, created_at) VALUES (?, ?, ?, ?, ?, ?)`,
    [CHAT, 'ZZZZZZZZZZZZZZZZZ', 'ZZZZZZZZZZ', 'rules', 'confirmed', NOW],
  );
});

afterEach(async () => {
  await conn.rollback();
  conn.release();
});

after(async () => {
  await pool.end();
});

test('insert then list returns the item with qty 1 and its search fields', async () => {
  const id = await insertCartItem(
    conn,
    CHAT,
    offerId,
    search({ searchedCode: 'ABC-1', matchKind: 'analog', customerTitle: 'Pads', chatVehicleId: vehicleId, carText: 'Opel' }),
    NOW,
  );
  const items = await listCart(conn, CHAT, NOW);
  assert.equal(items.length, 1);
  const it = items[0]!;
  assert.equal(it.id, id);
  assert.equal(it.chatId, CHAT);
  assert.equal(it.offerId, offerId);
  assert.equal(it.qty, 1);
  assert.equal(it.searchLogId, null);
  assert.equal(it.searchedCode, 'ABC-1');
  assert.equal(it.matchKind, 'analog');
  assert.equal(it.customerTitle, 'Pads');
  assert.equal(it.chatVehicleId, vehicleId);
  assert.equal(it.carText, 'Opel');
  assert.ok(it.addedAt instanceof Date && it.updatedAt instanceof Date);
});

test('findCartItem is NULL-safe on the car', async () => {
  await insertCartItem(conn, CHAT, offerId, search({ chatVehicleId: vehicleId }), NOW);
  assert.ok(await findCartItem(conn, CHAT, offerId, vehicleId, null));
  assert.equal(await findCartItem(conn, CHAT, offerId, null, null), null);
  assert.equal(await findCartItem(conn, OTHER, offerId, vehicleId, null), null);
  await insertCartItem(conn, CHAT, offerId, search({ carText: 'Astra' }), NOW);
  assert.ok(await findCartItem(conn, CHAT, offerId, null, 'Astra'));
});

test('setCartQty works for the own chat only', async () => {
  const id = await insertCartItem(conn, CHAT, offerId, search(), NOW);
  assert.equal(await setCartQty(conn, OTHER, id, 5, NOW), false);
  assert.equal((await listCart(conn, CHAT, NOW))[0]!.qty, 1);
  assert.equal(await setCartQty(conn, CHAT, id, 5, NOW), true);
  assert.equal((await listCart(conn, CHAT, NOW))[0]!.qty, 5);
});

test('listCart deletes items not updated for more than 30 days', async () => {
  const old = await insertCartItem(conn, CHAT, offerId, search({ carText: 'old' }), daysAgo(31));
  const fresh = await insertCartItem(conn, CHAT, offerId, search({ carText: 'fresh' }), daysAgo(29));
  const items = await listCart(conn, CHAT, NOW);
  assert.deepEqual(items.map((i) => i.id), [fresh]);
  assert.notEqual(old, fresh);
});

test('deleteCartItem works for the own chat only', async () => {
  const id = await insertCartItem(conn, CHAT, offerId, search(), NOW);
  assert.equal(await deleteCartItem(conn, OTHER, id), false);
  assert.equal(await deleteCartItem(conn, CHAT, id), true);
  assert.equal((await listCart(conn, CHAT, NOW)).length, 0);
});

test('offerQtyInCart sums all lines of the offer', async () => {
  const a = await insertCartItem(conn, CHAT, offerId, search({ carText: 'a' }), NOW);
  await setCartQty(conn, CHAT, a, 2, NOW);
  await insertCartItem(conn, CHAT, offerId, search({ carText: 'b' }), NOW);
  assert.equal(await offerQtyInCart(conn, CHAT, offerId), 3);
  assert.equal(await offerQtyInCart(conn, OTHER, offerId), 0);
});

test('clearCart empties only that chat', async () => {
  await insertCartItem(conn, CHAT, offerId, search(), NOW);
  await insertCartItem(conn, OTHER, offerId, search(), NOW);
  await clearCart(conn, CHAT);
  assert.equal((await listCart(conn, CHAT, NOW)).length, 0);
  assert.equal((await listCart(conn, OTHER, NOW)).length, 1);
});
