// Search by car against the local MySQL (rolled-back transaction per test).
// Fixtures use the made-up make ZZMAKE so real data never matches.
import { after, afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import type { PoolConnection, ResultSetHeader } from 'mysql2/promise';
import { pool } from '../src/db.ts';
import { refreshDerived } from '../src/enrichment/load.ts';
import { offersForProducts, searchByVehicle, type VehicleQuery } from '../src/search/search-by-vehicle.ts';

const MARKUP = 15;
let conn: PoolConnection;
const ids: Record<string, number> = {};

async function insert(sql: string, params: unknown[]): Promise<number> {
  const [res] = await conn.query<ResultSetHeader>(sql, params);
  return res.insertId;
}

async function product(
  code: string,
  opts: { name: string; type: string | null; qty?: number; fit: { model: string; from: number | null; to: number | null; chassis?: string; position?: string }[] },
): Promise<void> {
  const dealer = ids.dealer!;
  const p = await insert('INSERT INTO products (brand, code_norm, code_raw, description) VALUES (?, ?, ?, ?)', [
    'ZZTEST',
    code,
    code.replace(/(\d)/, '-$1'),
    `Опора, ${code.replace(/(\d)/, '-$1')}`,
  ]);
  ids[code] = p;
  await insert('INSERT INTO offers (dealer_id, product_id, qty, price_amd, synced_at) VALUES (?, ?, ?, 1000, NOW())', [
    dealer,
    p,
    opts.qty ?? 2,
  ]);
  await conn.query(
    `INSERT INTO product_info (product_id, status, name_en, brand_country, is_car_maker, researched_at, file_sha256, loaded_at)
     VALUES (?, 'done', ?, 'Japan', 0, NOW(), ?, NOW())`,
    [p, opts.name, 'a'.repeat(64)],
  );
  for (const f of opts.fit) {
    await insert(
      `INSERT INTO product_fitment (product_id, make, model, chassis, year_from, year_to, position, verified)
       VALUES (?, 'ZZMAKE', ?, ?, ?, ?, ?, 1)`,
      [p, f.model, f.chassis ?? null, f.from, f.to, f.position ?? null],
    );
  }
  void opts.type;
}

beforeEach(async () => {
  conn = await pool.getConnection();
  await conn.beginTransaction();
  ids.dealer = await insert("INSERT INTO dealers (code, name, markup_percent) VALUES ('ZZ_V', 'ZZ_V', 5)", []);
  await product('ZZV1', {
    name: 'Front lower ball joint right',
    type: 'ball joint',
    fit: [{ model: 'ZZRUNNER III', from: 2009, to: null, chassis: 'GRN28#, TRN28#', position: 'front, lower arm' }],
  });
  await product('ZZV2', { name: 'Ball joint', type: 'ball joint', fit: [{ model: 'ZZCRUISER', from: 2008, to: 2015 }] });
  await product('ZZV3', { name: 'Ball joint', type: 'ball joint', fit: [{ model: 'ZZCRUISER PRADO', from: 2009, to: 2020 }] });
  await product('ZZV4', { name: 'Odd part', type: null, fit: [{ model: 'ZZRUNNER', from: 2009, to: 2015 }] });
  await product('ZZV5', { name: 'Ball joint', type: 'ball joint', qty: 0, fit: [{ model: 'ZZRUNNER', from: 2010, to: 2010 }] });
  await refreshDerived(conn); // part types from the names, model families from the models
});

afterEach(async () => {
  await conn.rollback();
  conn.release();
});

after(async () => {
  await pool.end();
});

const q = (over: Partial<VehicleQuery> = {}): VehicleQuery => ({
  make: 'zzmake',
  model: 'zz runner',
  year: 2012,
  partType: 'ball joint',
  ...over,
});
const products = (r: { offers: { productId: number }[] }) => r.offers.map((o) => o.productId);

test('finds by make, model family and year; case and spacing do not matter', async () => {
  const r = await searchByVehicle(conn, q(), MARKUP);
  assert.deepEqual(products(r), [ids.ZZV1]);
  assert.equal(r.offers[0]?.match, 'vehicle');
  assert.equal(r.offers[0]?.displayCode, '');
  assert.equal(r.offers[0]?.dealerTitle, null);
});

test('NULL end year means still made', async () => {
  assert.deepEqual(products(await searchByVehicle(conn, q({ year: 2030 }), MARKUP)), [ids.ZZV1]);
});

test('a year outside the range finds nothing', async () => {
  const r = await searchByVehicle(conn, q({ year: 2005 }), MARKUP);
  assert.deepEqual(r.offers, []);
});

test('ZZCRUISER does not return ZZCRUISER PRADO', async () => {
  assert.deepEqual(products(await searchByVehicle(conn, q({ model: 'zzcruiser', year: 2010 }), MARKUP)), [ids.ZZV2]);
  assert.deepEqual(products(await searchByVehicle(conn, q({ model: 'ZZCruiser Prado', year: 2010 }), MARKUP)), [ids.ZZV3]);
});

test('chassis narrows with the # wildcard; a filter that removes everything is dropped and reported', async () => {
  const hit = await searchByVehicle(conn, q({ chassis: 'grn285' }), MARKUP);
  assert.deepEqual(products(hit), [ids.ZZV1]);
  assert.deepEqual(hit.droppedFilters, []);
  const miss = await searchByVehicle(conn, q({ chassis: 'XXX999' }), MARKUP);
  assert.deepEqual(products(miss), [ids.ZZV1]);
  assert.deepEqual(miss.droppedFilters, ['chassis']);
});

test('position drops the opposite side', async () => {
  assert.deepEqual((await searchByVehicle(conn, q({ position: 'left' }), MARKUP)).offers, []);
  assert.deepEqual((await searchByVehicle(conn, q({ position: 'rear' }), MARKUP)).offers, []);
  assert.deepEqual(products(await searchByVehicle(conn, q({ position: 'front' }), MARKUP)), [ids.ZZV1]);
});

test('only in-stock offers', async () => {
  const r = await searchByVehicle(conn, q({ year: 2010 }), MARKUP);
  assert.ok(!products(r).includes(ids.ZZV5!));
});

test('untyped products become candidates', async () => {
  const typed = await searchByVehicle(conn, q({ partType: 'tie rod' }), MARKUP);
  assert.deepEqual(typed.offers, []);
  assert.deepEqual(typed.candidates.map((c) => c.name), ['Odd part']);
  const any = await searchByVehicle(conn, q({ partType: null }), MARKUP);
  assert.deepEqual(any.offers, []);
  assert.deepEqual(any.candidates.map((c) => c.productId).sort(), [ids.ZZV1, ids.ZZV4].sort());
});

test('results carry no dealer code or description', async () => {
  const r = await searchByVehicle(conn, q({ partType: null }), MARKUP);
  const typed = await searchByVehicle(conn, q(), MARKUP);
  const json = JSON.stringify([r.candidates, typed.offers.map(({ photo: _p, ...shown }) => shown)]);
  assert.doesNotMatch(json, /ZZV-?\d/);
});

test('offersForProducts returns vehicle cards for those products', async () => {
  const r = await offersForProducts(conn, [ids.ZZV4!, ids.ZZV5!], MARKUP);
  assert.deepEqual(r.map((o) => [o.productId, o.match]), [[ids.ZZV4, 'vehicle']]);
});

test('a Cyrillic model is searched, not an SQL error', async () => {
  const r = await searchByVehicle(conn, q({ model: 'зз руннер' }), MARKUP);
  assert.deepEqual(products(r), [ids.ZZV1]);
  assert.deepEqual((await searchByVehicle(conn, q({ model: 'Կամրի' }), MARKUP)).offers, []);
});

test('a generation number or the make inside the model still finds the car', async () => {
  assert.deepEqual(products(await searchByVehicle(conn, q({ model: 'zz runner 55' }), MARKUP)), [ids.ZZV1]);
  assert.deepEqual(products(await searchByVehicle(conn, q({ model: 'ZZMake ZZ Runner' }), MARKUP)), [ids.ZZV1]);
});

test('a chassis list narrows by any of its codes', async () => {
  const r = await searchByVehicle(conn, q({ chassis: 'XXX1, GRN285' }), MARKUP);
  assert.deepEqual(products(r), [ids.ZZV1]);
  assert.deepEqual(r.droppedFilters, []);
  const slash = await searchByVehicle(conn, q({ chassis: 'XXX1/GRN285' }), MARKUP);
  assert.deepEqual(slash.droppedFilters, []);
});
