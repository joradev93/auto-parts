import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import type { RowDataPacket } from 'mysql2/promise';
import { pool } from '../src/db.ts';

after(async () => {
  await pool.end();
});

test('every pool connection uses UTC, so DB defaults match times written from Node', async () => {
  const conns = await Promise.all([pool.getConnection(), pool.getConnection()]);
  try {
    for (const c of conns) {
      const [rows] = await c.query<RowDataPacket[]>('SELECT @@session.time_zone AS tz, UTC_TIMESTAMP() = NOW() AS same');
      assert.equal(rows[0]?.tz, '+00:00');
      assert.equal(Number(rows[0]?.same), 1);
    }
  } finally {
    for (const c of conns) c.release();
  }
});
