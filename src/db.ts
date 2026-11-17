import mysql from 'mysql2/promise';
import { dbConfig } from './config.ts';

export const pool = mysql.createPool({
  ...dbConfig,
  charset: 'utf8mb4',
  connectionLimit: 10,
  // Keep DATETIME values in UTC on both sides.
  timezone: 'Z',
});
