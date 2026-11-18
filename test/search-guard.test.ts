// Search limit per chat, against the local MySQL (rolled-back transaction).
import { after, afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import type { PoolConnection } from 'mysql2/promise';
import { pool } from '../src/db.ts';
import { createSearchGuard, type SearchGuard } from '../src/search/search-guard.ts';

const CHAT = -999101;
const ADMIN = -999102;
const T0 = new Date('2026-11-18T10:00:00Z');
const minutes = (n: number) => new Date(T0.getTime() + n * 60_000);

let conn: PoolConnection;
let clock: Date;
let notices: string[];
let guard: SearchGuard;

beforeEach(async () => {
  conn = await pool.getConnection();
  await conn.beginTransaction();
  await conn.query('INSERT INTO admins (telegram_chat_id, created_at) VALUES (?, ?)', [ADMIN, T0]);
  clock = T0;
  notices = [];
  guard = createSearchGuard({
    db: conn,
    now: () => clock,
    limits: { perHour: 10, perDay: 30 },
    notifyAdmins: async (text) => {
      notices.push(text);
    },
  });
});

afterEach(async () => {
  await conn.rollback();
  conn.release();
});

after(async () => {
  await pool.end();
});

async function searches(chatId: number, n: number, at: Date): Promise<void> {
  for (let i = 0; i < n; i++) {
    await conn.query(
      "INSERT INTO search_log (telegram_chat_id, source, query, code_norm, results_count, created_at) VALUES (?, 'direct', 'X1', 'X1', 0, ?)",
      [chatId, at],
    );
  }
}

test('10 searches in an hour block the 11th', async () => {
  await searches(CHAT, 9, minutes(-30));
  assert.equal(await guard.allow(CHAT), true);
  await searches(CHAT, 1, minutes(-1));
  assert.equal(await guard.allow(CHAT), false);
  clock = minutes(31); // the first 9 are now older than an hour
  assert.equal(await guard.allow(CHAT), true);
});

test('30 searches in a day block the 31st even when spread out', async () => {
  for (let h = 1; h <= 6; h++) await searches(CHAT, 5, minutes(-60 * h - 5));
  assert.equal(await guard.allow(CHAT), false);
  clock = minutes(60 * 20); // the oldest 5 drop out of the 24 hours
  assert.equal(await guard.allow(CHAT), true);
});

test('admin chat is never blocked', async () => {
  await searches(ADMIN, 40, minutes(-5));
  assert.equal(await guard.allow(ADMIN), true);
  assert.deepEqual(notices, []);
});

test('admin notice once per chat per day', async () => {
  await searches(CHAT, 10, minutes(-5));
  assert.equal(await guard.allow(CHAT, { name: 'Armen', username: 'armen_p' }), false);
  assert.equal(await guard.allow(CHAT), false);
  assert.equal(notices.length, 1);
  assert.match(notices[0]!, /-999101/);
  assert.match(notices[0]!, /Armen @armen_p/);
  assert.match(notices[0]!, /10 за час/);
  clock = new Date('2026-11-19T00:01:00Z'); // next UTC day: blocked again -> one more notice
  await searches(CHAT, 10, new Date('2026-11-19T00:00:00Z'));
  assert.equal(await guard.allow(CHAT), false);
  assert.equal(notices.length, 2);
});
