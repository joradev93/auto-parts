// VIN pattern cache, chat cars and the decoder, against the local MySQL
// (rolled-back transaction per test). vPIC is a fake fetch that counts calls.
import { after, afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { PoolConnection } from 'mysql2/promise';
import { pool } from '../src/db.ts';
import { decodeVin } from '../src/vin/decoder.ts';
import {
  countChatVehiclesToday,
  createChatVehicle,
  getChatVehicle,
  getPattern,
  savePattern,
  updateChatVehicle,
} from '../src/vin/vin-store.ts';
import type { DecodedCar, FetchFn } from '../src/vin/vpic.ts';

const camry = JSON.parse(readFileSync(new URL('./fixtures/vpic-camry-2012.json', import.meta.url), 'utf8'));
const euNoModel = JSON.parse(readFileSync(new URL('./fixtures/vpic-eu-nomodel.json', import.meta.url), 'utf8'));
const CAMRY_A = '4T1BF1FK0CU123456';
const CAMRY_B = '4T1BF1FK1CU999999'; // same pattern, other serial
const CHAT = -999201;
const T0 = new Date('2026-11-19T10:00:00Z');
const days = (n: number) => new Date(T0.getTime() + n * 24 * 60 * 60_000);

let conn: PoolConnection;
let calls: number;
let body: unknown;
let fail: boolean;

const fetchFn: FetchFn = async () => {
  calls++;
  if (fail) throw new Error('network down');
  return { ok: true, status: 200, json: async () => body };
};
const decode = (vin: string, now = T0) => decodeVin(conn, vin, { fetchFn, now: () => now });

const car = (over: Partial<DecodedCar> = {}): DecodedCar => ({
  make: 'ZZMAKE',
  model: 'ZZMODEL',
  year: 2017,
  engine: null,
  chassis: null,
  fuel: null,
  body: null,
  ...over,
});

beforeEach(async () => {
  conn = await pool.getConnection();
  await conn.beginTransaction();
  // Real VIN patterns may already be cached by the running bot.
  await conn.query("DELETE FROM vin_patterns WHERE pattern IN ('4T1BF1FKCU', 'VF3XXXXXXX', 'ZZZZZZZZZZ', 'LGXCE4CBR2')");
  calls = 0;
  body = camry;
  fail = false;
});

afterEach(async () => {
  await conn.rollback();
  conn.release();
});

after(async () => {
  await pool.end();
});

const quiet = async <T>(fn: () => Promise<T>): Promise<T> => {
  const original = console.error;
  console.error = () => undefined;
  try {
    return await fn();
  } finally {
    console.error = original;
  }
};

test('vPIC answer is cached by pattern: the second VIN of the same car makes no call', async () => {
  const a = await decode(CAMRY_A);
  const b = await decode(CAMRY_B);
  assert.equal(calls, 1);
  for (const r of [a, b]) {
    assert.equal(r.source, 'vpic');
    assert.equal(r.car.model, 'Camry');
    assert.equal(r.car.year, 2012);
    assert.equal(r.car.chassis, 'ASV50, GSV50, AVV50');
  }
  assert.equal((await getPattern(conn, '4T1BF1FKCU'))?.source, 'vpic');
});

test('vpic none is cached for 30 days, then asked again', async () => {
  body = euNoModel;
  const vin = 'VF3XXXXXXXXXXXXXX';
  const first = await decode(vin);
  assert.equal(calls, 1);
  assert.equal(first.source, 'local');
  assert.equal(first.car.make, 'PEUGEOT');
  assert.equal(first.car.model, null);
  await decode(vin, days(10));
  assert.equal(calls, 1);
  await decode(vin, days(31));
  assert.equal(calls, 2);
});

test('vPIC error stores nothing and returns the local decode', async () => {
  fail = true;
  const r = await quiet(() => decode(CAMRY_A));
  assert.equal(r.source, 'local');
  assert.equal(r.car.make, 'TOYOTA');
  assert.equal(r.car.model, null);
  assert.equal(r.car.year, 2012);
  assert.equal(await getPattern(conn, '4T1BF1FKCU'), null);
});

test('a Chinese VIN never reaches vPIC', async () => {
  const r = await decode('LGXCE4CB1R2065480');
  assert.equal(calls, 0);
  assert.deepEqual([r.car.make, r.car.year, r.source], ['BYD', 2024, 'local']);
});

test('Tesla Shanghai LRW goes to vPIC', async () => {
  await decode('LRW3E7EK1PC000001');
  assert.equal(calls, 1);
});

test('customers never overwrite vpic or admin; admin overwrites everything', async () => {
  const p = 'ZZZZZZZZZZ';
  assert.equal(await savePattern(conn, p, car({ model: 'FROM_VPIC' }), 'vpic', T0), true);
  assert.equal(await savePattern(conn, p, car({ model: 'FROM_CUSTOMERS' }), 'customers', T0), false);
  assert.equal((await getPattern(conn, p))?.car.model, 'FROM_VPIC');
  assert.equal(await savePattern(conn, p, car({ model: 'FROM_ADMIN' }), 'admin', T0), true);
  assert.equal(await savePattern(conn, p, car({ model: 'VPIC_AGAIN' }), 'vpic', T0), false);
  assert.equal(await savePattern(conn, p, car({ model: 'ADMIN_AGAIN' }), 'admin', T0), true);
  const row = await getPattern(conn, p);
  assert.deepEqual([row?.source, row?.car.model], ['admin', 'ADMIN_AGAIN']);
});

test('customers may replace vpic_none and customers', async () => {
  const p = 'ZZZZZZZZZZ';
  await savePattern(conn, p, car({ model: null }), 'vpic_none', T0);
  assert.equal(await savePattern(conn, p, car({ model: 'A' }), 'customers', T0), true);
  assert.equal(await savePattern(conn, p, car({ model: 'B' }), 'customers', T0), true);
  assert.equal((await getPattern(conn, p))?.car.model, 'B');
});

test('chat vehicle: a dropped newest row hides the chat car, older rows too', async () => {
  const base = { chatId: CHAT, pattern: 'ZZZZZZZZZZ', ...car(), source: 'vpic' as const, pendingText: null, rejected: null };
  await createChatVehicle(conn, { ...base, vin: 'ZZZZZZZZ1ZZ000001', status: 'confirmed' }, T0);
  const second = await createChatVehicle(conn, { ...base, vin: 'ZZZZZZZZ1ZZ000002', status: 'confirmed' }, new Date(T0.getTime() + 60_000));
  await updateChatVehicle(conn, second, { status: 'dropped' }, T0);
  assert.equal(await getChatVehicle(conn, CHAT, new Date(T0.getTime() + 120_000)), null);
});

test('a cached customers row is used without vPIC', async () => {
  await savePattern(conn, '4T1BF1FKCU', car({ make: 'TOYOTA', model: 'Camry Hybrid' }), 'customers', T0);
  const r = await decode(CAMRY_A);
  assert.equal(calls, 0);
  assert.deepEqual([r.source, r.car.model], ['customers', 'Camry Hybrid']);
});

test('chat vehicle: newest row of 24 h, any status; count per UTC day', async () => {
  const base = { chatId: CHAT, pattern: 'ZZZZZZZZZZ', ...car(), source: 'vpic' as const, pendingText: 'kalodka', rejected: null };
  const first = await createChatVehicle(conn, { ...base, vin: 'ZZZZZZZZ1ZZ000001', status: 'confirmed' }, T0);
  const second = await createChatVehicle(conn, { ...base, vin: 'ZZZZZZZZ1ZZ000002', status: 'asked' }, new Date(T0.getTime() + 60_000));
  const newest = await getChatVehicle(conn, CHAT, new Date(T0.getTime() + 120_000));
  assert.equal(newest?.id, second);
  assert.equal(newest?.status, 'asked');
  assert.equal(newest?.pendingText, 'kalodka');
  assert.equal(newest?.pendingUsed, false);
  assert.equal(await getChatVehicle(conn, CHAT, days(2)), null);

  await updateChatVehicle(conn, first, { status: 'confirmed', pendingUsed: true, model: 'X' }, T0);
  const [rows] = await conn.query<import('mysql2/promise').RowDataPacket[]>(
    'SELECT model, pending_used, confirmed_at FROM chat_vehicles WHERE id = ?',
    [first],
  );
  assert.deepEqual([rows[0]?.model, rows[0]?.pending_used], ['X', 1]);
  assert.ok(rows[0]?.confirmed_at);

  assert.equal(await countChatVehiclesToday(conn, CHAT, T0), 2);
  assert.equal(await countChatVehiclesToday(conn, CHAT, days(1)), 0);
});

test('"vPIC does not know" never replaces a known car', async () => {
  const p = 'ZZZZZZZZZZ';
  await savePattern(conn, p, car({ model: 'LEARNED' }), 'customers', T0);
  assert.equal(await savePattern(conn, p, car({ model: null }), 'vpic_none', T0), false);
  await savePattern(conn, p, car({ model: 'FROM_VPIC' }), 'vpic', T0);
  assert.equal(await savePattern(conn, p, car({ model: null }), 'vpic_none', T0), false);
  assert.equal((await getPattern(conn, p))?.car.model, 'FROM_VPIC');
});

test('a failed cache write (e.g. a deadlock) still returns the decoded car', async () => {
  const failingWrites = {
    query: ((sql: string, params?: unknown) =>
      sql.includes('INSERT INTO vin_patterns')
        ? Promise.reject(new Error('Deadlock found when trying to get lock'))
        : conn.query(sql, params as never)) as typeof conn.query,
  };
  const r = await quiet(() => decodeVin(failingWrites, CAMRY_A, { fetchFn, now: () => T0 }));
  assert.deepEqual([r.source, r.car.model], ['vpic', 'Camry']);
  body = euNoModel;
  const none = await quiet(() => decodeVin(failingWrites, 'VF3XXXXXXXXXXXXXX', { fetchFn, now: () => T0 }));
  assert.equal(none.source, 'local');
});

test('saving a pattern uses no deprecated MySQL syntax', async () => {
  const p = 'ZZZZZZZZZZ';
  await savePattern(conn, p, car(), 'vpic', T0);
  await savePattern(conn, p, car({ model: 'AGAIN' }), 'vpic', T0); // the update branch
  const [warnings] = await conn.query<import('mysql2/promise').RowDataPacket[]>('SHOW WARNINGS');
  assert.deepEqual(warnings.filter((w) => w.Code === 1287), []);
  assert.equal((await getPattern(conn, p))?.car.model, 'AGAIN');
});
