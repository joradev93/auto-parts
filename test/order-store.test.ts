// Integration test against the local MySQL from .env. Every test inserts its
// own fixtures inside a transaction and rolls back, so real data is untouched.
import { after, afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import type { PoolConnection, ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { pool, withTransaction } from '../src/db.ts';
import {
  addAdmin,
  answerOrder,
  cancelDrafts,
  countSentSince,
  createDraft,
  dueReminders,
  getActiveDraft,
  getCustomer,
  getDealer,
  getOfferForOrder,
  getOrder,
  getLatestVin,
  getSearchLog,
  linkDealerByToken,
  listAdminChats,
  markReminded,
  markSent,
  saveCustomer,
  setDealerLinkToken,
  updateDraft,
  type OfferSnapshot,
} from '../src/orders/order-store.ts';

const DEFAULT_MARKUP = 15;
const CHAT = -999001;
const T0 = new Date('2026-11-18T10:00:00Z');
const minutes = (n: number) => new Date(T0.getTime() + n * 60_000);

let conn: PoolConnection;
let offerId: number;
let zeroOfferId: number;
let inactiveOfferId: number;
let dealerA: number;

async function insert(sql: string, params: unknown[]): Promise<number> {
  const [res] = await conn.query<ResultSetHeader>(sql, params);
  return res.insertId;
}

beforeEach(async () => {
  conn = await pool.getConnection();
  await conn.beginTransaction();
  const dealer = (code: string, markup: number | null, active = 1) =>
    insert('INSERT INTO dealers (code, name, markup_percent, is_active) VALUES (?, ?, ?, ?)', [code, code, markup, active]);
  dealerA = await dealer('ZZ_A', 5);
  const off = await dealer('ZZ_OFF', 5, 0);
  const product = (code: string, raw: string) =>
    insert('INSERT INTO products (brand, code_norm, code_raw, description) VALUES (?, ?, ?, ?)', ['ZZTEST', code, raw, 'Колодки']);
  const p1 = await product('ZZT001', 'ZZT-001');
  const p2 = await product('ZZT002', 'ZZT-002');
  const offer = (dealerId: number, productId: number, price: number, qty: number) =>
    insert(
      `INSERT INTO offers (dealer_id, product_id, qty, price_amd, synced_at) VALUES (?, ?, ?, ?, NOW())`,
      [dealerId, productId, qty, price],
    );
  offerId = await offer(dealerA, p1, 800, 3); // 5% -> 840
  zeroOfferId = await offer(dealerA, p2, 500, 0);
  inactiveOfferId = await offer(off, p1, 100, 5);
});

afterEach(async () => {
  await conn.rollback();
  conn.release();
});

after(async () => {
  await pool.end();
});

async function snapshot(): Promise<OfferSnapshot> {
  const s = await getOfferForOrder(conn, offerId, DEFAULT_MARKUP);
  assert.ok(s);
  return s;
}

async function sentOrder(qty: number, at = T0): Promise<number> {
  const d = await createDraft(conn, CHAT, 'ru', await snapshot(), null, at);
  await updateDraft(conn, d.id, { qty, phone: '+37491123456', address: 'Ереван', status: 'confirm' }, at);
  await markSent(conn, d.id, { name: 'Armen', username: 'armen_p' }, at);
  return d.id;
}

async function offerQty(id = offerId): Promise<number> {
  const [rows] = await conn.query<RowDataPacket[]>('SELECT qty FROM offers WHERE id = ?', [id]);
  return rows[0]!.qty as number;
}

test('getOfferForOrder returns the snapshot with customer price', async () => {
  const s = await snapshot();
  assert.equal(s.offerId, offerId);
  assert.equal(s.dealerId, dealerA);
  assert.equal(s.stockQty, 3);
  assert.equal(s.dealerPriceAmd, 800);
  assert.equal(s.markupPercent, 5);
  assert.equal(s.customerPriceAmd, 840);
  assert.equal(s.brand, 'ZZTEST');
  assert.equal(s.codeNorm, 'ZZT001');
  assert.equal(s.codeRaw, 'ZZT-001');
  assert.equal(s.title, 'Колодки');
  assert.equal(await getOfferForOrder(conn, zeroOfferId, DEFAULT_MARKUP), null);
  assert.equal(await getOfferForOrder(conn, inactiveOfferId, DEFAULT_MARKUP), null);
  assert.equal(await getOfferForOrder(conn, 999_999_999, DEFAULT_MARKUP), null);
});

test('createDraft prefills saved contacts and cancels the previous draft', async () => {
  const first = await createDraft(conn, CHAT, 'ru', await snapshot(), null, T0);
  assert.equal(first.status, 'qty');
  assert.equal(first.phone, null);
  const second = await createDraft(conn, CHAT, 'hy', await snapshot(), { phone: '+37491000000', address: 'Գյումրի' }, T0);
  assert.equal((await getOrder(conn, first.id))?.status, 'cancelled');
  assert.equal(second.status, 'qty');
  assert.equal(second.lang, 'hy');
  assert.equal(second.qty, null);
  assert.equal(second.phone, '+37491000000');
  assert.equal(second.address, 'Գյումրի');
  assert.equal(second.customerPriceAmd, 840);
  assert.equal(second.chatId, CHAT);
});

test('expired draft is not active', async () => {
  const d = await createDraft(conn, CHAT, 'ru', await snapshot(), null, T0);
  assert.equal((await getActiveDraft(conn, CHAT, minutes(29)))?.id, d.id);
  assert.equal(await getActiveDraft(conn, CHAT, minutes(30)), null);
  assert.equal((await getOrder(conn, d.id))?.status, 'expired');
});

test('updateDraft keeps the draft alive', async () => {
  const d = await createDraft(conn, CHAT, 'ru', await snapshot(), null, T0);
  await updateDraft(conn, d.id, { qty: 2, status: 'contact' }, minutes(20));
  const active = await getActiveDraft(conn, CHAT, minutes(45));
  assert.equal(active?.qty, 2);
  assert.equal(active?.status, 'contact');
});

test('cancelDrafts cancels only drafts', async () => {
  const sent = await sentOrder(1);
  const d = await createDraft(conn, CHAT, 'ru', await snapshot(), null, T0);
  await cancelDrafts(conn, CHAT, T0);
  assert.equal((await getOrder(conn, d.id))?.status, 'cancelled');
  assert.equal((await getOrder(conn, sent))?.status, 'sent');
  assert.equal(await getActiveDraft(conn, CHAT, T0), null);
});

test('countSentSince counts only sent orders in the window', async () => {
  await sentOrder(1, minutes(-60 * 25)); // outside 24 h
  await sentOrder(1, T0);
  const accepted = await sentOrder(1, T0);
  await answerOrder(conn, accepted, 'accepted', -999002, T0);
  await createDraft(conn, CHAT, 'ru', await snapshot(), null, T0); // draft, not sent
  assert.equal(await countSentSince(conn, CHAT, minutes(-60 * 24)), 2);
});

test('markSent stores the customer and sent time', async () => {
  const id = await sentOrder(2);
  const o = await getOrder(conn, id);
  assert.equal(o?.status, 'sent');
  assert.equal(o?.customerName, 'Armen');
  assert.equal(o?.customerUsername, 'armen_p');
  assert.equal(o?.sentAt?.getTime(), T0.getTime());
});

test('answerOrder accept reduces stock, not below 0', async () => {
  const two = await sentOrder(2);
  assert.equal(await answerOrder(conn, two, 'accepted', -999002, T0), true);
  assert.equal(await offerQty(), 1);
  const o = await getOrder(conn, two);
  assert.equal(o?.status, 'accepted');
  assert.equal(o?.answeredByChatId, -999002);

  const five = await sentOrder(5);
  assert.equal(await answerOrder(conn, five, 'accepted', -999002, T0), true);
  assert.equal(await offerQty(), 0);
});

test('answerOrder reject sets stock to 0', async () => {
  const id = await sentOrder(1);
  assert.equal(await answerOrder(conn, id, 'rejected', -999003, T0), true);
  assert.equal(await offerQty(), 0);
  assert.equal((await getOrder(conn, id))?.status, 'rejected');
});

test('second answer changes nothing', async () => {
  const id = await sentOrder(1);
  assert.equal(await answerOrder(conn, id, 'accepted', -999002, T0), true);
  assert.equal(await answerOrder(conn, id, 'rejected', -999003, T0), false);
  assert.equal((await getOrder(conn, id))?.status, 'accepted');
  assert.equal(await offerQty(), 2);
});

test('a draft cannot be answered', async () => {
  const d = await createDraft(conn, CHAT, 'ru', await snapshot(), null, T0);
  assert.equal(await answerOrder(conn, d.id, 'accepted', -999002, T0), false);
  assert.equal(await offerQty(), 3);
});

test('dueReminders after 30 minutes, once', async () => {
  const id = await sentOrder(1, T0);
  const due = async (at: Date) => (await dueReminders(conn, at)).filter((o) => o.id === id).length;
  assert.equal(await due(minutes(29)), 0);
  assert.equal(await due(minutes(30)), 1);
  await markReminded(conn, id, minutes(30));
  assert.equal(await due(minutes(60)), 0);
});

test('customers: save and update', async () => {
  assert.equal(await getCustomer(conn, CHAT), null);
  await saveCustomer(conn, CHAT, '+37491123456', 'Ереван', T0);
  await saveCustomer(conn, CHAT, '+37491000000', 'Гюмри', T0);
  assert.deepEqual(await getCustomer(conn, CHAT), { phone: '+37491000000', address: 'Гюмри' });
});

test('dealer link token is one-time', async () => {
  assert.equal(await setDealerLinkToken(conn, 'ZZ_A', 'zztoken1'), true);
  assert.equal(await setDealerLinkToken(conn, 'ZZ_NOPE', 'zztoken2'), false);
  assert.deepEqual(await linkDealerByToken(conn, 'zztoken1', -999002), { name: 'ZZ_A' });
  assert.deepEqual(await getDealer(conn, dealerA), { code: 'ZZ_A', name: 'ZZ_A', chatId: -999002 });
  assert.equal(await linkDealerByToken(conn, 'zztoken1', -999004), null);
  assert.equal((await getDealer(conn, dealerA)).chatId, -999002);
});

test('dealer link used twice at the same moment connects only one chat', async () => {
  await setDealerLinkToken(conn, 'ZZ_A', 'zztoken3');
  // Another chat uses the token right after this call has read it.
  const racing = {
    query: async (sql: string, params?: unknown[]) => {
      const result = await conn.query(sql, params);
      if (/^SELECT .* FROM dealers WHERE link_token/s.test(sql)) {
        await conn.query('UPDATE dealers SET telegram_chat_id = -999008, link_token = NULL WHERE id = ?', [dealerA]);
      }
      return result;
    },
  } as unknown as typeof conn;
  assert.equal(await linkDealerByToken(racing, 'zztoken3', -999007), null);
  assert.equal((await getDealer(conn, dealerA)).chatId, -999008);
});

test('addAdmin is idempotent', async () => {
  await addAdmin(conn, -999003, T0);
  await addAdmin(conn, -999003, T0);
  const chats = await listAdminChats(conn);
  assert.equal(chats.filter((c) => c === -999003).length, 1);
});

test('withTransaction commits, and rolls back on throw', async () => {
  const count = async () => {
    const [rows] = await pool.query<RowDataPacket[]>('SELECT COUNT(*) AS n FROM admins WHERE telegram_chat_id = -999009');
    return Number(rows[0]!.n);
  };
  await assert.rejects(
    withTransaction(async (db) => {
      await addAdmin(db, -999009, T0);
      throw new Error('boom');
    }),
    /boom/,
  );
  assert.equal(await count(), 0);
  await withTransaction((db) => addAdmin(db, -999009, T0));
  assert.equal(await count(), 1);
  await pool.query('DELETE FROM admins WHERE telegram_chat_id = -999009');
});

test('createDraft stores the search fields', async () => {
  const d = await createDraft(conn, CHAT, 'ru', await snapshot(), null, T0, {
    searchLogId: 5,
    searchedCode: '43330-09295',
    matchKind: 'analog',
    customerTitle: 'Опора шаровая',
  });
  assert.equal(d.searchLogId, 5);
  assert.equal(d.searchedCode, '43330-09295');
  assert.equal(d.matchKind, 'analog');
  assert.equal(d.customerTitle, 'Опора шаровая');
  const plain = await createDraft(conn, CHAT, 'ru', await snapshot(), null, T0);
  assert.equal(plain.matchKind, 'exact');
  assert.equal(plain.searchedCode, null);
});

test('getSearchLog returns the row', async () => {
  const [res] = await conn.query<ResultSetHeader>(
    "INSERT INTO search_log (telegram_chat_id, source, query, code_norm, brand, results_count) VALUES (?, 'ai', '43330-09295', '4333009295', 'TOYOTA', 1)",
    [CHAT],
  );
  assert.deepEqual(await getSearchLog(conn, res.insertId), { chatId: CHAT, query: '43330-09295', brand: 'TOYOTA', source: 'ai', chatVehicleId: null });
  assert.equal(await getSearchLog(conn, 999_999_999), null);
});

test('getLatestVin returns the newest VIN of the chat in the window', async () => {
  const [c] = await conn.query<ResultSetHeader>('INSERT INTO ai_conversations (telegram_chat_id, started_at, last_activity_at) VALUES (?, ?, ?)', [CHAT, T0, T0]);
  const add = (vin: string | null, at: Date) =>
    conn.query("INSERT INTO part_requests (conversation_id, telegram_chat_id, raw_text, language, vin, created_at) VALUES (?, ?, 'x', 'ru', ?, ?)", [
      c.insertId,
      CHAT,
      vin,
      at,
    ]);
  await add('VINOLD00000000001', minutes(-100));
  await add('VINNEW00000000002', minutes(-10));
  await add(null, minutes(-5));
  assert.equal(await getLatestVin(conn, CHAT, minutes(-200)), 'VINNEW00000000002');
  assert.equal(await getLatestVin(conn, CHAT, minutes(-1)), null);
});

async function vinRow(status: 'asked' | 'confirmed', vin: string, at: Date): Promise<number> {
  const [r] = await conn.query<ResultSetHeader>(
    `INSERT INTO chat_vehicles (telegram_chat_id, vin, pattern, make, model, year, source, status, created_at)
     VALUES (?, ?, 'ZZZZZZZZZZ', 'ZZMAKE', 'ZZMODEL', 2017, 'vpic', ?, ?)`,
    [CHAT, vin, status, at],
  );
  return r.insertId;
}

test('createDraft links the confirmed VIN car of the chat', async () => {
  const id = await vinRow('confirmed', 'ZZZZZZZZ1ZZ000001', minutes(-5));
  assert.equal((await createDraft(conn, CHAT, 'ru', await snapshot(), null, T0)).chatVehicleId, id);
  await vinRow('asked', 'ZZZZZZZZ1ZZ000002', minutes(-1));
  assert.equal((await createDraft(conn, CHAT, 'ru', await snapshot(), null, T0)).chatVehicleId, null);
});

test('getLatestVin also reads the VINs the bot decoded; the newest wins', async () => {
  const [c] = await conn.query<ResultSetHeader>('INSERT INTO ai_conversations (telegram_chat_id, started_at, last_activity_at) VALUES (?, ?, ?)', [CHAT, T0, T0]);
  await conn.query("INSERT INTO part_requests (conversation_id, telegram_chat_id, raw_text, language, vin, created_at) VALUES (?, ?, 'x', 'ru', ?, ?)", [
    c.insertId,
    CHAT,
    'VINAI000000000001',
    minutes(-20),
  ]);
  await vinRow('asked', 'ZZZZZZZZ1ZZ000003', minutes(-10));
  assert.equal(await getLatestVin(conn, CHAT, minutes(-60)), 'ZZZZZZZZ1ZZ000003');
  await vinRow('asked', 'ZZZZZZZZ1ZZ000004', minutes(-90));
  assert.equal(await getLatestVin(conn, CHAT, minutes(-60)), 'ZZZZZZZZ1ZZ000003');
});
