import mysql from 'mysql2/promise';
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
