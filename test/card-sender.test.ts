// Card sending: generated card images with a file_id cache per bot, and
// today's photo/text card as the fallback. Telegram is a fake; the DB part
// runs inside a rolled-back transaction.
import { after, afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { GrammyError, InputFile } from 'grammy';
import type { PoolConnection, ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { sendOfferCard, type CardApi, type CardSenderDeps } from '../src/bot/card-sender.ts';
import { cardCaption, cardHash, cardView } from '../src/cards/view.ts';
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

/** A Telegram API error as grammY throws it. */
const tgError = (code: number, description: string) =>
  new GrammyError(`Call to 'sendPhoto' failed! (${code}: ${description})`, { ok: false, error_code: code, description }, 'sendPhoto', {});

function fakeApi(opts: { failPhoto?: boolean; failFileIds?: string[]; cachedError?: Error } = {}) {
  const calls: Call[] = [];
  const api: CardApi = {
    sendMessage: async (chatId, text, other) => {
      calls.push({ method: 'sendMessage', chatId, body: text, other });
      return { message_id: 901 };
    },
    sendPhoto: async (chatId, photo, other) => {
      calls.push({ method: 'sendPhoto', chatId, body: photo, other });
      if (opts.failPhoto) throw new Error('Bad Request: wrong file identifier');
      if (typeof photo === 'string' && opts.failFileIds?.includes(photo)) {
        throw opts.cachedError ?? tgError(400, 'Bad Request: wrong file identifier/HTTP URL specified');
      }
      return { message_id: 902, photo: [{ file_id: 'small' }, { file_id: 'big' }] };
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
    photo: photo && { id: photoId, file: photo.file ?? 'photos/ZZTEST/ZZT003/1.jpg', sha256: 'a'.repeat(64), telegramFileId: photo.telegramFileId },
  });

// --- fallback: the card image cannot be rendered, today's card is sent ---------

const fallbackDeps = (api: CardApi): CardSenderDeps => ({
  api,
  db: conn,
  photoRoot: root,
  botId: () => 1,
  render: async () => {
    throw new Error('render failed');
  },
});

test('sends by the cached file_id', async () => {
  const { api, calls } = fakeApi();
  const r = analog({ telegramFileId: 'F1' });
  await sendOfferCard(fallbackDeps(api), 100, r, 'hy', 55);
  assert.equal(calls.length, 1);
  assert.equal(calls[0]?.method, 'sendPhoto');
  assert.equal(calls[0]?.body, 'F1');
  assert.equal(calls[0]?.other?.caption, formatCard(r, 'hy'));
  assert.match(JSON.stringify(calls[0]?.other?.reply_markup), /"ca:7:hy:55"/);
});

test('uploads the file without its path and stores the largest file_id', async () => {
  const { api, calls } = fakeApi();
  await sendOfferCard(fallbackDeps(api), 100, analog({ telegramFileId: null }), 'ru', null);
  assert.equal(calls.length, 1);
  const upload = calls[0]?.body;
  assert.ok(upload instanceof InputFile);
  // The folder names carry the dealer article; Telegram must not get them.
  assert.ok(!String(upload.filename).includes('ZZT003'), String(upload.filename));
  assert.equal(await fileIdInDb(), 'big');
  assert.match(JSON.stringify(calls[0]?.other?.reply_markup), /"ca:7:ru"/);
});

test('missing photo file falls back to a text card', async () => {
  const { api, calls } = fakeApi();
  const r = analog({ telegramFileId: null, file: 'photos/ZZTEST/ZZT003/9.jpg' });
  await sendOfferCard(fallbackDeps(api), 100, r, 'ru', null);
  assert.deepEqual(calls.map((c) => c.method), ['sendMessage']);
  assert.equal(calls[0]?.body, formatCard(r, 'ru'));
  assert.equal(await fileIdInDb(), null);
});

test('Telegram error on sendPhoto falls back to a text card', async () => {
  const { api, calls } = fakeApi({ failPhoto: true });
  await sendOfferCard(fallbackDeps(api), 100, analog({ telegramFileId: 'F1' }), 'ru', 55);
  assert.deepEqual(calls.map((c) => c.method), ['sendPhoto', 'sendMessage']);
  assert.match(JSON.stringify(calls[1]?.other?.reply_markup), /"ca:7:ru:55"/);
});

test('no photo sends a text card', async () => {
  const { api, calls } = fakeApi();
  const r = analog(null);
  await sendOfferCard(fallbackDeps(api), 100, r, 'en', null);
  assert.deepEqual(calls.map((c) => [c.method, c.body]), [['sendMessage', formatCard(r, 'en')]]);
});

// --- card images -----------------------------------------------------------------

const BOT = 424242;

function imageDeps(api: CardApi, over: Partial<CardSenderDeps> = {}) {
  const rendered: unknown[] = [];
  const deps: CardSenderDeps = {
    api,
    db: conn,
    photoRoot: root,
    botId: () => BOT,
    render: async (view) => {
      rendered.push(view);
      return Buffer.from('PNG');
    },
    ...over,
  };
  return { deps, rendered };
}

const cachedId = async (botId: number, hash: string) => {
  const [rows] = await conn.query<RowDataPacket[]>(
    'SELECT telegram_file_id FROM card_images WHERE bot_id = ? AND content_hash = ?',
    [botId, hash],
  );
  return rows[0]?.telegram_file_id ?? null;
};

const exact = () => searchResult({ offerId: 9, brand: 'ZZTEST', displayCode: 'ZZT-003', dealerTitle: 'Колодки & Co' });

test('cache miss renders, uploads card.png and stores the largest file_id', async () => {
  const { api, calls } = fakeApi();
  const { deps, rendered } = imageDeps(api);
  const r = exact();
  await sendOfferCard(deps, 100, r, 'ru', 55);
  assert.equal(rendered.length, 1);
  assert.equal(calls.length, 1);
  assert.equal(calls[0]?.method, 'sendPhoto');
  const upload = calls[0]?.body;
  assert.ok(upload instanceof InputFile);
  assert.equal(upload.filename, 'card.png');
  const view = cardView(r, 'ru');
  assert.equal(calls[0]?.other?.caption, cardCaption(r, view));
  assert.equal((calls[0]?.other as { parse_mode?: string }).parse_mode, 'HTML');
  assert.match(JSON.stringify(calls[0]?.other?.reply_markup), /"ca:9:ru:55"/);
  assert.equal(await cachedId(BOT, cardHash(view)), 'big');
});

test('cache hit sends the file_id and does not render', async () => {
  const r = exact();
  await conn.query('INSERT INTO card_images (bot_id, content_hash, telegram_file_id) VALUES (?, ?, ?)', [BOT, cardHash(cardView(r, 'ru')), 'F1']);
  const { api, calls } = fakeApi();
  const { deps, rendered } = imageDeps(api);
  await sendOfferCard(deps, 100, r, 'ru', 55);
  assert.equal(rendered.length, 0);
  assert.deepEqual(calls.map((c) => [c.method, c.body]), [['sendPhoto', 'F1']]);
  assert.equal((calls[0]?.other as { parse_mode?: string }).parse_mode, 'HTML');
});

test('same card for another bot id is a miss', async () => {
  const r = exact();
  await conn.query('INSERT INTO card_images (bot_id, content_hash, telegram_file_id) VALUES (?, ?, ?)', [1, cardHash(cardView(r, 'ru')), 'F1']);
  const { api, calls } = fakeApi();
  const { deps, rendered } = imageDeps(api);
  await sendOfferCard(deps, 100, r, 'ru', null);
  assert.equal(rendered.length, 1);
  assert.ok(calls[0]?.body instanceof InputFile);
  assert.equal(await cachedId(1, cardHash(cardView(r, 'ru'))), 'F1');
});

test('dead cached file_id: rendered and uploaded once, row replaced', async () => {
  const r = exact();
  const hash = cardHash(cardView(r, 'ru'));
  await conn.query('INSERT INTO card_images (bot_id, content_hash, telegram_file_id) VALUES (?, ?, ?)', [BOT, hash, 'F1']);
  const { api, calls } = fakeApi({ failFileIds: ['F1'] });
  const { deps, rendered } = imageDeps(api);
  await sendOfferCard(deps, 100, r, 'ru', null);
  assert.equal(calls.length, 2);
  assert.equal(calls[0]?.body, 'F1');
  assert.ok(calls[1]?.body instanceof InputFile);
  assert.equal(rendered.length, 1);
  assert.equal(await cachedId(BOT, hash), 'big');
});

test('render error falls back to the text card and stores nothing', async () => {
  const { api, calls } = fakeApi();
  const { deps } = imageDeps(api, {
    render: async () => {
      throw new Error('boom');
    },
  });
  const r = exact();
  await sendOfferCard(deps, 100, r, 'ru', null);
  assert.deepEqual(calls.map((c) => [c.method, c.body]), [['sendMessage', formatCard(r, 'ru')]]);
  assert.equal(await cachedId(BOT, cardHash(cardView(r, 'ru'))), null);
});

test('store failure is logged; the card is already sent', async () => {
  const { api, calls } = fakeApi();
  const db = {
    query: (sql: string, params?: unknown) =>
      sql.includes('INSERT INTO card_images') ? Promise.reject(new Error('db down')) : conn.query(sql, params as never),
  } as unknown as CardSenderDeps['db'];
  const { deps } = imageDeps(api, { db });
  await sendOfferCard(deps, 100, exact(), 'ru', null);
  assert.equal(calls.length, 1);
  assert.ok(calls[0]?.body instanceof InputFile);
});

test('missing photo file renders with the placeholder (real renderer)', async () => {
  const { api, calls } = fakeApi();
  const { deps } = imageDeps(api, { render: undefined });
  const r = analog({ telegramFileId: null, file: 'photos/ZZTEST/ZZT003/9.jpg' });
  await sendOfferCard(deps, 100, r, 'ru', null);
  assert.deepEqual(calls.map((c) => c.method), ['sendPhoto']);
  assert.ok(calls[0]?.body instanceof InputFile);
});

test('analog card: upload name and caption carry no dealer article', async () => {
  const { api, calls } = fakeApi();
  const { deps } = imageDeps(api);
  await sendOfferCard(deps, 100, analog({ telegramFileId: null }), 'ru', null);
  const upload = calls[0]?.body as InputFile;
  assert.equal(upload.filename, 'card.png');
  assert.ok(!String(calls[0]?.other?.caption).includes('ZZT'), String(calls[0]?.other?.caption));
});

test('a photo file missing on disk is drawn as "no photo" and cached as such', async () => {
  const { api } = fakeApi();
  const { deps, rendered } = imageDeps(api);
  const r = analog({ telegramFileId: null, file: 'photos/ZZTEST/ZZT003/2.jpg' });
  await sendOfferCard(deps, 100, r, 'ru', null); // file missing: placeholder
  assert.equal((rendered[0] as { photo: unknown }).photo, null);
  await writeFile(path.join(root, 'photos/ZZTEST/ZZT003/2.jpg'), Buffer.from([0xff, 0xd8, 0xff]));
  await sendOfferCard(deps, 100, r, 'ru', null); // the file is back: a new image with the photo
  assert.equal(rendered.length, 2);
  assert.deepEqual((rendered[1] as { photo: unknown }).photo, { file: 'photos/ZZTEST/ZZT003/2.jpg', sha256: 'a'.repeat(64) });
});

for (const [name, error] of [
  ['403 (bot blocked)', tgError(403, 'Forbidden: bot was blocked by the user')],
  ['429 (too many requests)', tgError(429, 'Too Many Requests: retry after 5')],
  ['a network error', new Error('socket hang up')],
] as const) {
  test(`cached file_id failing with ${name}: row kept, no upload, plain card instead`, async () => {
    const r = exact();
    const hash = cardHash(cardView(r, 'ru'));
    await conn.query('INSERT INTO card_images (bot_id, content_hash, telegram_file_id) VALUES (?, ?, ?)', [BOT, hash, 'F1']);
    const { api, calls } = fakeApi({ failFileIds: ['F1'], cachedError: error });
    const { deps, rendered } = imageDeps(api);
    await sendOfferCard(deps, 100, r, 'ru', null);
    assert.equal(rendered.length, 0);
    assert.deepEqual(calls.map((c) => c.method), ['sendPhoto', 'sendMessage']);
    assert.equal(await cachedId(BOT, hash), 'F1');
  });
}

const shownCards = async () => {
  const [rows] = await conn.query<RowDataPacket[]>(
    'SELECT message_id, offer_id FROM card_messages WHERE telegram_chat_id = -999401 ORDER BY message_id',
  );
  return rows.map((r) => [r.message_id, r.offer_id]);
};

test('a sent card is remembered with its message id and offer', async () => {
  const { api } = fakeApi();
  await sendOfferCard({ api, db: conn, photoRoot: root, botId: () => 1, render: async () => Buffer.from('png') }, -999401, analog(null), 'ru', null);
  assert.deepEqual(await shownCards(), [[902, 7]]);
});

test('a text fallback card is remembered too', async () => {
  const { api } = fakeApi({ failPhoto: true });
  await sendOfferCard(fallbackDeps(api), -999401, analog(null), 'ru', null);
  assert.deepEqual(await shownCards(), [[901, 7]]);
});
