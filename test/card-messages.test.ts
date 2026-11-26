// Which part each sent card showed, for replies to a card and for check_fit,
// against the local MySQL (rolled-back transaction per test).
import { after, afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import type { PoolConnection, ResultSetHeader } from 'mysql2/promise';
import { pool } from '../src/db.ts';
import { cardOffer, rememberCard, repliedCardNote, wasShown } from '../src/cards/card-messages.ts';

const CHAT = -999411;
let conn: PoolConnection;
let offerId: number;

beforeEach(async () => {
  conn = await pool.getConnection();
  await conn.beginTransaction();
  const [d] = await conn.query<ResultSetHeader>("INSERT INTO dealers (code, name, markup_percent) VALUES ('ZZ_CM', 'ZZ', 5)");
  const [p] = await conn.query<ResultSetHeader>(
    "INSERT INTO products (brand, code_norm, code_raw, description) VALUES ('ZZTEST', 'ZZCM001', 'ZZCM-001', 'Сайлентблок ZZCM-001')",
  );
  const [o] = await conn.query<ResultSetHeader>(
    'INSERT INTO offers (dealer_id, product_id, qty, price_amd, synced_at) VALUES (?, ?, 1, 3500, NOW())',
    [d.insertId, p.insertId],
  );
  offerId = o.insertId;
  await conn.query(
    `INSERT INTO product_info (product_id, status, name_hy, name_en, position, brand_country, made_in, is_car_maker, researched_at, file_sha256, loaded_at)
     VALUES (?, 'done', 'Սայլենտբլոկ', 'Silent block', 'rear axle', 'Germany', 'China', 0, NOW(), ?, NOW())`,
    [p.insertId, 'a'.repeat(64)],
  );
});

afterEach(async () => {
  await conn.rollback();
  conn.release();
});

after(async () => {
  await pool.end();
});

test('a remembered card gives its offer back, for its own chat only', async () => {
  await rememberCard(conn, CHAT, 55, offerId);
  assert.equal(await cardOffer(conn, CHAT, 55), offerId);
  assert.equal(await cardOffer(conn, CHAT, 56), null);
  assert.equal(await cardOffer(conn, CHAT + 1, 55), null);
  assert.equal(await wasShown(conn, CHAT, offerId), true);
  assert.equal(await wasShown(conn, CHAT + 1, offerId), false);
});

test('the same message twice does not fail', async () => {
  await rememberCard(conn, CHAT, 55, offerId);
  await rememberCard(conn, CHAT, 55, offerId);
  assert.equal(await cardOffer(conn, CHAT, 55), offerId);
});

test('reply note: the safe details of the card part, no price, no dealer code or description', async () => {
  await rememberCard(conn, CHAT, 55, offerId);
  const note = await repliedCardNote(conn, CHAT, 55, 'hy');
  assert.ok(note);
  assert.match(note, /^\[The customer replied to our card of part p\d+: /);
  assert.match(note, /"title":"Սայլենտբլոկ"/);
  assert.match(note, /"position":"rear axle"/);
  assert.match(note, /"brand_country":"Germany"/);
  assert.match(note, /"made_in":"China"/);
  assert.match(note, /\]\n$/);
  assert.doesNotMatch(note, /ZZCM|3500|3 ?675|Сайлентблок ZZCM/);
});

test('reply note: null for a message that is not a card', async () => {
  assert.equal(await repliedCardNote(conn, CHAT, 99, 'hy'), null);
});
