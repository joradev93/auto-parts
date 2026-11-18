// Card sending with photos. Telegram is a fake; the DB part (storing the
// Telegram file_id) runs inside a rolled-back transaction.
import { after, afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { InputFile } from 'grammy';
import type { PoolConnection, ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { sendOfferCard, type CardApi } from '../src/bot/card-sender.ts';
import { formatCard } from '../src/bot/format.ts';
import { pool } from '../src/db.ts';
import { searchResult } from './fixtures/search-result.ts';

let conn: PoolConnection;
let photoId: number;
let root: string;

beforeEach(async () => {
  conn = await pool.getConnection();
  await conn.beginTransaction();
  const [p] = await conn.query<ResultSetHeader>(
    "INSERT INTO products (brand, code_norm, code_raw) VALUES ('ZZTEST', 'ZZT003', 'ZZT-003')",
  );
  const [ph] = await conn.query<ResultSetHeader>(
    "INSERT INTO product_photos (product_id, seq, file, sha256) VALUES (?, 1, 'photos/ZZTEST/ZZT003/1.jpg', ?)",
    [p.insertId, 'a'.repeat(64)],
  );
  photoId = ph.insertId;
  root = await mkdtemp(path.join(os.tmpdir(), 'zz-cards-'));
  await mkdir(path.join(root, 'photos/ZZTEST/ZZT003'), { recursive: true });
  await writeFile(path.join(root, 'photos/ZZTEST/ZZT003/1.jpg'), Buffer.from([0xff, 0xd8, 0xff]));
});

afterEach(async () => {
  await conn.rollback();
  conn.release();
  await rm(root, { recursive: true, force: true });
});

after(async () => {
  await pool.end();
});

interface Call {
  method: 'sendMessage' | 'sendPhoto';
  chatId: number;
  body: unknown; // text or photo
  other?: { caption?: string; reply_markup?: unknown };
}

function fakeApi(opts: { failPhoto?: boolean } = {}) {
  const calls: Call[] = [];
  const api: CardApi = {
    sendMessage: async (chatId, text, other) => {
      calls.push({ method: 'sendMessage', chatId, body: text, other });
    },
    sendPhoto: async (chatId, photo, other) => {
      calls.push({ method: 'sendPhoto', chatId, body: photo, other });
      if (opts.failPhoto) throw new Error('Bad Request: wrong file identifier');
      return { photo: [{ file_id: 'small' }, { file_id: 'big' }] };
    },
  };
  return { api, calls };
}

const fileIdInDb = async () => {
  const [rows] = await conn.query<RowDataPacket[]>('SELECT telegram_file_id FROM product_photos WHERE id = ?', [photoId]);
  return rows[0]?.telegram_file_id ?? null;
};

const analog = (photo: { telegramFileId: string | null; file?: string } | null) =>
  searchResult({
    offerId: 7,
    match: 'analog',
    brand: 'ZZTEST',
    displayCode: '4333009295',
    photo: photo && { id: photoId, file: photo.file ?? 'photos/ZZTEST/ZZT003/1.jpg', telegramFileId: photo.telegramFileId },
  });

test('sends by the cached file_id', async () => {
  const { api, calls } = fakeApi();
  const r = analog({ telegramFileId: 'F1' });
  await sendOfferCard({ api, db: conn, photoRoot: root }, 100, r, 'hy', 55);
  assert.equal(calls.length, 1);
  assert.equal(calls[0]?.method, 'sendPhoto');
  assert.equal(calls[0]?.body, 'F1');
  assert.equal(calls[0]?.other?.caption, formatCard(r, 'hy'));
  assert.match(JSON.stringify(calls[0]?.other?.reply_markup), /"order:7:hy:55"/);
});

test('uploads the file without its path and stores the largest file_id', async () => {
  const { api, calls } = fakeApi();
  await sendOfferCard({ api, db: conn, photoRoot: root }, 100, analog({ telegramFileId: null }), 'ru', null);
  assert.equal(calls.length, 1);
  const upload = calls[0]?.body;
  assert.ok(upload instanceof InputFile);
  // The folder names carry the dealer article; Telegram must not get them.
  assert.ok(!String(upload.filename).includes('ZZT003'), String(upload.filename));
  assert.equal(await fileIdInDb(), 'big');
  assert.match(JSON.stringify(calls[0]?.other?.reply_markup), /"order:7:ru"/);
});

test('missing photo file falls back to a text card', async () => {
  const { api, calls } = fakeApi();
  const r = analog({ telegramFileId: null, file: 'photos/ZZTEST/ZZT003/9.jpg' });
  await sendOfferCard({ api, db: conn, photoRoot: root }, 100, r, 'ru', null);
  assert.deepEqual(calls.map((c) => c.method), ['sendMessage']);
  assert.equal(calls[0]?.body, formatCard(r, 'ru'));
  assert.equal(await fileIdInDb(), null);
});

test('Telegram error on sendPhoto falls back to a text card', async () => {
  const { api, calls } = fakeApi({ failPhoto: true });
  await sendOfferCard({ api, db: conn, photoRoot: root }, 100, analog({ telegramFileId: 'F1' }), 'ru', 55);
  assert.deepEqual(calls.map((c) => c.method), ['sendPhoto', 'sendMessage']);
  assert.match(JSON.stringify(calls[1]?.other?.reply_markup), /"order:7:ru:55"/);
});

test('no photo sends a text card', async () => {
  const { api, calls } = fakeApi();
  const r = analog(null);
  await sendOfferCard({ api, db: conn, photoRoot: root }, 100, r, 'en', null);
  assert.deepEqual(calls.map((c) => [c.method, c.body]), [['sendMessage', formatCard(r, 'en')]]);
});
