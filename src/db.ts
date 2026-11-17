import mysql, { type PoolConnection } from 'mysql2/promise';
import { dbConfig } from './config.ts';

export const pool = mysql.createPool({
  ...dbConfig,
  charset: 'utf8mb4',
  connectionLimit: 10,
  // Keep DATETIME values in UTC on both sides: `timezone` covers values sent
  // from Node, the session time zone covers CURRENT_TIMESTAMP / NOW() defaults.
  timezone: 'Z',
});

pool.on('connection', (conn) => {
  conn.query("SET time_zone = '+00:00'");
});

/**
 * Runs `fn` in one transaction on its own pool connection: COMMIT when it
 * resolves, ROLLBACK when it throws. Store functions never open transactions
 * themselves; callers that need one pass this (tests pass their own
 * connection, which is already inside a rolled-back transaction).
 */
export async function withTransaction<T>(fn: (db: PoolConnection) => Promise<T>): Promise<T> {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const result = await fn(conn);
    await conn.commit();
    return result;
  } catch (err) {
    await conn.rollback().catch(() => undefined);
    throw err;
  } finally {
    conn.release();
  }
}
