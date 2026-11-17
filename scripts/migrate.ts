// Applies migrations/*.sql in name order. Each file runs once; applied names
// are stored in schema_migrations. MySQL DDL is not transactional, so a file
// that fails halfway must be fixed by hand before re-running.
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import mysql from 'mysql2/promise';
import { dbConfig } from '../src/config.ts';

const MIGRATIONS_DIR = path.resolve(import.meta.dirname, '../migrations');

const conn = await mysql.createConnection({ ...dbConfig, multipleStatements: true });
try {
  await conn.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      name       VARCHAR(255) PRIMARY KEY,
      applied_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
    )`);

  const [rows] = await conn.query<mysql.RowDataPacket[]>('SELECT name FROM schema_migrations');
  const applied = new Set(rows.map((r) => r.name as string));

  const files = (await readdir(MIGRATIONS_DIR)).filter((f) => f.endsWith('.sql')).sort();
  let count = 0;
  for (const file of files) {
    if (applied.has(file)) continue;
    console.log(`Applying ${file}`);
    const sql = await readFile(path.join(MIGRATIONS_DIR, file), 'utf8');
    await conn.query(sql);
    await conn.query('INSERT INTO schema_migrations (name) VALUES (?)', [file]);
    count++;
  }
  console.log(count ? `Applied ${count} migration(s).` : 'Nothing to apply.');
} finally {
  await conn.end();
}
