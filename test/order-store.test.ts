// Integration test against the local MySQL from .env. Every test inserts its
// own fixtures inside a transaction and rolls back, so real data is untouched.
import { after, afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import type { PoolConnection, ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { pool, withTransaction } from '../src/db.ts';
import type { LineSearch } from '../src/cart/cart-store.ts';
import {
  addAdmin,
  addOrderMessage,
  answerLine,
  cancelDrafts,
  cancelLine,
  cancelUnpaid,
  countPlacedSince,
  createCheckoutDraft,
  dueDealerReminders,
  findOrderMessage,
  getActiveDraft,
  getCustomer,
  getDealer,
  getLine,
  getOfferForOrder,
  getOrder,
  getLatestVin,
  getPatternOrders,
  getSearchLog,
  linkDealerByToken,
  listAdminChats,
  listOrderMessages,
  listPlacedOrders,
  markDealerReminded,
  markPaid,
  placeOrder,
  saveCustomer,
  setDealerLinkToken,
  settleOrder,
  updateDraft,
  type NewLine,
  type OfferSnapshot,
} from '../src/orders/order-store.ts';

const DEFAULT_MARKUP = 15;
const CHAT = -999001;
const ADMIN = -999002;
const DEALER_CHAT = -999003;
const T0 = new Date('2026-11-18T10:00:00Z');
const minutes = (n: number) => new Date(T0.getTime() + n * 60_000);
const SAVED = { phone: '+37491123456', address: 'Ереван' };
const CUSTOMER = { name: 'Armen', username: 'armen_p' };
const NO_SEARCH: LineSearch = {
  searchLogId: null,
  searchedCode: null,
  matchKind: 'exact',
  customerTitle: null,
  chatVehicleId: null,
  carText: null,
};

let conn: PoolConnection;
let offerId: number;
let offerB: number;
let zeroOfferId: number;
let inactiveOfferId: number;
let dealerA: number;
let dealerB: number;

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
  dealerB = await dealer('ZZ_B', 10);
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
  offerB = await offer(dealerB, p2, 1000, 4); // 10% -> 1100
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

async function snapshot(id = offerId): Promise<OfferSnapshot> {
  const s = await getOfferForOrder(conn, id, DEFAULT_MARKUP);
  assert.ok(s);
  return s;
}

async function offerQty(id = offerId): Promise<number> {
  const [rows] = await conn.query<RowDataPacket[]>('SELECT qty FROM offers WHERE id = ?', [id]);
  return rows[0]!.qty as number;
}

async function lineRows(orderId: number): Promise<RowDataPacket[]> {
  const [rows] = await conn.query<RowDataPacket[]>('SELECT * FROM order_lines WHERE order_id = ? ORDER BY position', [orderId]);
  return rows;
}

/** A placed order (awaiting_payment) with one line per given offer. */
async function placed(lines: { offer?: number; qty: number; search?: LineSearch }[], at = T0, chatId = CHAT): Promise<number> {
  const d = await createCheckoutDraft(conn, chatId, 'ru', SAVED, at);
  const newLines: NewLine[] = [];
  for (const l of lines) newLines.push({ offer: await snapshot(l.offer), qty: l.qty, search: l.search ?? NO_SEARCH });
  assert.equal(await placeOrder(conn, d.id, newLines, CUSTOMER, at), true);
  return d.id;
}

/** A paid order: its lines are 'sent'. Returns the order id and line ids by position. */
async function paid(lines: { offer?: number; qty: number; search?: LineSearch }[], at = T0): Promise<{ id: number; lines: number[] }> {
  const id = await placed(lines, at);
  assert.equal(await markPaid(conn, id, ADMIN, at), true);
  const o = await getOrder(conn, id);
  return { id, lines: o!.lines.map((l) => l.id) };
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

test('createCheckoutDraft starts at the first missing step and cancels the previous draft', async () => {
  const first = await createCheckoutDraft(conn, CHAT, 'ru', null, T0);
  assert.equal(first.status, 'contact');
  assert.equal(first.phone, null);
  assert.equal(first.address, null);
  assert.equal(first.placedAt, null);
  assert.equal(first.summaryShown, null);
  const second = await createCheckoutDraft(conn, CHAT, 'hy', { phone: '+37491000000', address: 'Գյումրի' }, T0);
  assert.equal((await getOrder(conn, first.id))?.status, 'cancelled');
  assert.equal(second.status, 'confirm');
  assert.equal(second.lang, 'hy');
  assert.equal(second.chatId, CHAT);
  assert.equal(second.phone, '+37491000000');
  assert.equal(second.address, 'Գյումրի');
  assert.deepEqual((await getOrder(conn, second.id))?.lines, []);
});

test('createCheckoutDraft status: phone known but no address -> address', async () => {
  const d = await createCheckoutDraft(conn, CHAT, 'ru', { phone: '+37491000000', address: '' }, T0);
  assert.equal(d.status, 'address');
  assert.equal(d.phone, '+37491000000');
});

test('expired draft is not active', async () => {
  const d = await createCheckoutDraft(conn, CHAT, 'ru', null, T0);
  assert.equal((await getActiveDraft(conn, CHAT, minutes(29)))?.id, d.id);
  assert.equal(await getActiveDraft(conn, CHAT, minutes(30)), null);
  assert.equal((await getOrder(conn, d.id))?.status, 'expired');
});

test('updateDraft keeps the draft alive and stores the shown summary', async () => {
  const d = await createCheckoutDraft(conn, CHAT, 'ru', null, T0);
  const shown = [{ cartItemId: 7, offerId, qty: 2, customerPriceAmd: 840 }];
  await updateDraft(conn, d.id, { phone: '+37491000000', status: 'address', summaryShown: shown }, minutes(20));
  const active = await getActiveDraft(conn, CHAT, minutes(45));
  assert.equal(active?.status, 'address');
  assert.equal(active?.phone, '+37491000000');
  assert.deepEqual(active?.summaryShown, shown);
  await updateDraft(conn, d.id, { summaryShown: null }, minutes(21));
  assert.equal((await getActiveDraft(conn, CHAT, minutes(22)))?.summaryShown, null);
});

test('updateDraft does not change a placed order', async () => {
  const id = await placed([{ qty: 1 }]);
  await updateDraft(conn, id, { phone: '+37400000000', status: 'contact' }, minutes(1));
  const o = await getOrder(conn, id);
  assert.equal(o?.status, 'awaiting_payment');
  assert.equal(o?.phone, SAVED.phone);
});

test('cancelDrafts cancels only drafts', async () => {
  const id = await placed([{ qty: 1 }]);
  const d = await createCheckoutDraft(conn, CHAT, 'ru', null, T0);
  await cancelDrafts(conn, CHAT, T0);
  assert.equal((await getOrder(conn, d.id))?.status, 'cancelled');
  assert.equal((await getOrder(conn, id))?.status, 'awaiting_payment');
  assert.equal(await getActiveDraft(conn, CHAT, T0), null);
});

test('placeOrder stores the lines with the price snapshot, only once', async () => {
  const d = await createCheckoutDraft(conn, CHAT, 'ru', SAVED, T0);
  const search: LineSearch = {
    searchLogId: null,
    searchedCode: '43330-09295',
    matchKind: 'analog',
    customerTitle: 'Опора шаровая',
    chatVehicleId: null,
    carText: 'Opel Astra 2006',
  };
  const lines: NewLine[] = [
    { offer: await snapshot(), qty: 2, search },
    { offer: await snapshot(offerB), qty: 1, search: NO_SEARCH },
  ];
  assert.equal(await placeOrder(conn, d.id, lines, CUSTOMER, minutes(1)), true);
  const o = await getOrder(conn, d.id);
  assert.equal(o?.status, 'awaiting_payment');
  assert.equal(o?.placedAt?.getTime(), minutes(1).getTime());
  assert.equal(o?.customerName, 'Armen');
  assert.equal(o?.customerUsername, 'armen_p');
  assert.equal(o?.lines.length, 2);
  const [a, b] = o!.lines;
  assert.equal(a!.position, 1);
  assert.equal(a!.status, 'pending');
  assert.equal(a!.orderId, d.id);
  assert.equal(a!.offerId, offerId);
  assert.equal(a!.dealerId, dealerA);
  assert.equal(a!.brand, 'ZZTEST');
  assert.equal(a!.codeRaw, 'ZZT-001');
  assert.equal(a!.codeNorm, 'ZZT001');
  assert.equal(a!.title, 'Колодки');
  assert.equal(a!.qty, 2);
  assert.equal(a!.dealerPriceAmd, 800);
  assert.equal(a!.markupPercent, 5);
  assert.equal(a!.customerPriceAmd, 840);
  assert.equal(a!.searchedCode, '43330-09295');
  assert.equal(a!.matchKind, 'analog');
  assert.equal(a!.customerTitle, 'Опора шаровая');
  assert.equal(a!.carText, 'Opel Astra 2006');
  assert.equal(a!.chatVehicleId, null);
  assert.equal(a!.answeredAt, null);
  assert.equal(a!.answeredByChatId, null);
  assert.equal(a!.remindedAt, null);
  assert.equal(b!.position, 2);
  assert.equal(b!.dealerId, dealerB);
  assert.equal(b!.customerPriceAmd, 1100);
  assert.equal(b!.matchKind, 'exact');

  assert.equal(await placeOrder(conn, d.id, lines, CUSTOMER, minutes(2)), false);
  assert.equal((await lineRows(d.id)).length, 2);
  assert.deepEqual(await getLine(conn, a!.id), a);
  assert.equal(await getLine(conn, 999_999_999), null);
});

test('placeOrder needs a draft at the confirm step', async () => {
  const d = await createCheckoutDraft(conn, CHAT, 'ru', null, T0); // status 'contact'
  assert.equal(await placeOrder(conn, d.id, [{ offer: await snapshot(), qty: 1, search: NO_SEARCH }], CUSTOMER, T0), false);
  assert.equal((await lineRows(d.id)).length, 0);
  assert.equal((await getOrder(conn, d.id))?.status, 'contact');
});

test('countPlacedSince counts placed orders in the window', async () => {
  await placed([{ qty: 1 }], minutes(-60 * 25)); // outside 24 h
  await placed([{ qty: 1 }], T0);
  const cancelled = await placed([{ qty: 1 }], T0);
  await cancelUnpaid(conn, cancelled, ADMIN, T0);
  await createCheckoutDraft(conn, CHAT, 'ru', SAVED, T0); // draft, not placed
  assert.equal(await countPlacedSince(conn, CHAT, minutes(-60 * 24)), 2);
});

test('listPlacedOrders skips drafts, newest first, with lines, limit respected', async () => {
  const old = await placed([{ qty: 1 }], minutes(-10));
  const mid = await placed([{ qty: 1 }, { offer: offerB, qty: 2 }], minutes(-5));
  const last = await placed([{ qty: 1 }], minutes(-1));
  await createCheckoutDraft(conn, CHAT, 'ru', SAVED, T0); // draft
  await placed([{ qty: 1 }], T0, -999055); // another chat
  const all = await listPlacedOrders(conn, CHAT, 10);
  assert.deepEqual(
    all.map((o) => o.id),
    [last, mid, old],
  );
  assert.deepEqual(
    all[1]!.lines.map((l) => l.position),
    [1, 2],
  );
  assert.deepEqual(
    (await listPlacedOrders(conn, CHAT, 2)).map((o) => o.id),
    [last, mid],
  );
});

test('markPaid: first press wins, lines go to the dealers', async () => {
  const id = await placed([{ qty: 1 }, { offer: offerB, qty: 1 }]);
  assert.equal(await markPaid(conn, id, ADMIN, minutes(3)), true);
  assert.equal(await markPaid(conn, id, -999004, minutes(4)), false);
  const o = await getOrder(conn, id);
  assert.equal(o?.status, 'paid');
  assert.equal(o?.paidAt?.getTime(), minutes(3).getTime());
  assert.equal(o?.paidByChatId, ADMIN);
  assert.deepEqual(
    o?.lines.map((l) => l.status),
    ['sent', 'sent'],
  );
});

test('markPaid does not pay a draft', async () => {
  const d = await createCheckoutDraft(conn, CHAT, 'ru', SAVED, T0);
  assert.equal(await markPaid(conn, d.id, ADMIN, T0), false);
});

test('cancelUnpaid cancels an unpaid order and its lines, not a paid one', async () => {
  const id = await placed([{ qty: 1 }, { offer: offerB, qty: 1 }]);
  assert.equal(await cancelUnpaid(conn, id, ADMIN, minutes(2)), true);
  assert.equal(await cancelUnpaid(conn, id, ADMIN, minutes(3)), false);
  const o = await getOrder(conn, id);
  assert.equal(o?.status, 'cancelled');
  assert.equal(o?.cancelledAt?.getTime(), minutes(2).getTime());
  assert.deepEqual(
    o?.lines.map((l) => l.status),
    ['cancelled', 'cancelled'],
  );
  const [h] = await conn.query<RowDataPacket[]>('SELECT cancelled_by_chat_id FROM orders WHERE id = ?', [id]);
  assert.equal(Number(h[0]!.cancelled_by_chat_id), ADMIN);

  const p = await paid([{ qty: 1 }]);
  assert.equal(await cancelUnpaid(conn, p.id, ADMIN, T0), false);
  assert.equal((await getOrder(conn, p.id))?.status, 'paid');
});

test('answerLine accept lowers the stock; the second answer changes nothing', async () => {
  const p = await paid([{ qty: 2 }]);
  assert.equal(await answerLine(conn, p.lines[0]!, 'accepted', ['sent'], DEALER_CHAT, minutes(5)), true);
  assert.equal(await offerQty(), 1);
  const l = await getLine(conn, p.lines[0]!);
  assert.equal(l?.status, 'accepted');
  assert.equal(l?.answeredByChatId, DEALER_CHAT);
  assert.equal(l?.answeredAt?.getTime(), minutes(5).getTime());
  assert.equal(await answerLine(conn, p.lines[0]!, 'rejected', ['sent'], DEALER_CHAT, minutes(6)), false);
  assert.equal((await getLine(conn, p.lines[0]!))?.status, 'accepted');
  assert.equal(await offerQty(), 1);
});

test('answerLine accept never takes the stock below 0', async () => {
  const p = await paid([{ qty: 5 }]);
  assert.equal(await answerLine(conn, p.lines[0]!, 'accepted', ['sent'], DEALER_CHAT, T0), true);
  assert.equal(await offerQty(), 0);
});

test('answerLine reject sets the stock to 0; an admin may still accept it', async () => {
  const p = await paid([{ qty: 1 }]);
  assert.equal(await answerLine(conn, p.lines[0]!, 'rejected', ['sent'], DEALER_CHAT, T0), true);
  assert.equal(await offerQty(), 0);
  assert.equal((await getLine(conn, p.lines[0]!))?.status, 'rejected');
  assert.equal(await answerLine(conn, p.lines[0]!, 'accepted', ['sent'], DEALER_CHAT, T0), false);
  assert.equal(await answerLine(conn, p.lines[0]!, 'accepted', ['sent', 'rejected'], ADMIN, minutes(9)), true);
  assert.equal(await offerQty(), 0);
  const l = await getLine(conn, p.lines[0]!);
  assert.equal(l?.status, 'accepted');
  assert.equal(l?.answeredByChatId, ADMIN);
});

test('answerLine does not answer an unpaid line', async () => {
  const id = await placed([{ qty: 1 }]);
  const line = (await getOrder(conn, id))!.lines[0]!;
  assert.equal(await answerLine(conn, line.id, 'accepted', ['sent', 'rejected'], ADMIN, T0), false);
  assert.equal(await offerQty(), 3);
});

test('cancelLine cancels only a rejected line', async () => {
  const p = await paid([{ qty: 1 }, { offer: offerB, qty: 1 }]);
  assert.equal(await cancelLine(conn, p.lines[0]!, T0), false);
  await answerLine(conn, p.lines[0]!, 'rejected', ['sent'], DEALER_CHAT, T0);
  assert.equal(await cancelLine(conn, p.lines[0]!, minutes(1)), true);
  assert.equal(await cancelLine(conn, p.lines[0]!, minutes(2)), false);
  const [r] = await conn.query<RowDataPacket[]>('SELECT status, cancelled_at FROM order_lines WHERE id = ?', [p.lines[0]]);
  assert.equal(r[0]!.status, 'cancelled');
  assert.equal((r[0]!.cancelled_at as Date).getTime(), minutes(1).getTime());
});

test('settleOrder: accepted + cancelled -> confirmed, once', async () => {
  const p = await paid([{ qty: 1 }, { offer: offerB, qty: 1 }]);
  await answerLine(conn, p.lines[0]!, 'accepted', ['sent'], DEALER_CHAT, T0);
  assert.equal(await settleOrder(conn, p.id, T0), null); // line 2 still sent
  await answerLine(conn, p.lines[1]!, 'rejected', ['sent'], DEALER_CHAT, T0);
  assert.equal(await settleOrder(conn, p.id, T0), null); // line 2 rejected, not cancelled yet
  await cancelLine(conn, p.lines[1]!, T0);
  assert.equal(await settleOrder(conn, p.id, minutes(1)), 'confirmed');
  assert.equal((await getOrder(conn, p.id))?.status, 'confirmed');
  assert.equal(await settleOrder(conn, p.id, minutes(2)), null);
});

test('settleOrder: every line cancelled -> cancelled', async () => {
  const p = await paid([{ qty: 1 }, { offer: offerB, qty: 1 }]);
  for (const id of p.lines) {
    await answerLine(conn, id, 'rejected', ['sent'], DEALER_CHAT, T0);
    await cancelLine(conn, id, T0);
  }
  assert.equal(await settleOrder(conn, p.id, minutes(7)), 'cancelled');
  const o = await getOrder(conn, p.id);
  assert.equal(o?.status, 'cancelled');
  assert.equal(o?.cancelledAt?.getTime(), minutes(7).getTime());
  assert.equal(await settleOrder(conn, p.id, minutes(8)), null);
});

test('settleOrder only settles a paid order', async () => {
  const id = await placed([{ qty: 1 }]);
  assert.equal(await settleOrder(conn, id, T0), null);
  assert.equal((await getOrder(conn, id))?.status, 'awaiting_payment');
});

test('order messages: add, list, find', async () => {
  const id = await placed([{ qty: 1 }]);
  await addOrderMessage(conn, { orderId: id, chatId: ADMIN, messageId: 11, role: 'admin', dealerId: null });
  await addOrderMessage(conn, { orderId: id, chatId: DEALER_CHAT, messageId: 12, role: 'dealer', dealerId: dealerA });
  assert.deepEqual(await listOrderMessages(conn, id), [
    { chatId: ADMIN, messageId: 11, role: 'admin', dealerId: null },
    { chatId: DEALER_CHAT, messageId: 12, role: 'dealer', dealerId: dealerA },
  ]);
  assert.deepEqual(await findOrderMessage(conn, DEALER_CHAT, 12), { orderId: id });
  assert.equal(await findOrderMessage(conn, DEALER_CHAT, 13), null);
});

test('dueDealerReminders: one per dealer per order, 30 minutes after payment', async () => {
  const p = await paid([{ qty: 1 }, { offer: offerB, qty: 1 }], T0);
  const due = async (at: Date) => (await dueDealerReminders(conn, at)).filter((r) => r.orderId === p.id);
  assert.deepEqual(await due(minutes(29)), []);
  assert.deepEqual(await due(minutes(31)), [
    { orderId: p.id, dealerId: dealerA },
    { orderId: p.id, dealerId: dealerB },
  ]);
  await markDealerReminded(conn, p.id, dealerA, minutes(31));
  assert.deepEqual(await due(minutes(40)), [{ orderId: p.id, dealerId: dealerB }]);
  await answerLine(conn, p.lines[1]!, 'accepted', ['sent'], DEALER_CHAT, minutes(41));
  assert.deepEqual(await due(minutes(50)), []);
});

test('dueDealerReminders: two lines of one dealer give one row', async () => {
  const p = await paid([{ qty: 1 }, { qty: 1 }], T0);
  assert.deepEqual(
    (await dueDealerReminders(conn, minutes(31))).filter((r) => r.orderId === p.id),
    [{ orderId: p.id, dealerId: dealerA }],
  );
  await markDealerReminded(conn, p.id, dealerA, minutes(31));
  assert.deepEqual(
    (await dueDealerReminders(conn, minutes(60))).filter((r) => r.orderId === p.id),
    [],
  );
});

test('dueDealerReminders ignores unpaid orders', async () => {
  const id = await placed([{ qty: 1 }], T0);
  assert.deepEqual(
    (await dueDealerReminders(conn, minutes(60))).filter((r) => r.orderId === id),
    [],
  );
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

test('two dealers answering two lines of one order at the same moment: both succeed, the order settles once', async () => {
  // Needs committed rows: two connections cannot see each other's open transactions.
  const RACE_CHAT = -999077;
  let dealerId = 0;
  const productIds: number[] = [];
  let orderId = 0;
  try {
    const ids = await withTransaction(async (db) => {
      const [d] = await db.query<ResultSetHeader>(
        "INSERT INTO dealers (code, name, markup_percent, is_active) VALUES ('ZZ_RACE', 'ZZ_RACE', 5, 1)",
      );
      dealerId = d.insertId;
      const offer = async (code: string) => {
        const [p] = await db.query<ResultSetHeader>(
          "INSERT INTO products (brand, code_norm, code_raw, description) VALUES ('ZZTEST', ?, ?, 'Колодки')",
          [code, code],
        );
        productIds.push(p.insertId);
        const [o] = await db.query<ResultSetHeader>(
          'INSERT INTO offers (dealer_id, product_id, qty, price_amd, synced_at) VALUES (?, ?, 5, 800, NOW())',
          [dealerId, p.insertId],
        );
        return o.insertId;
      };
      const o1 = await offer('ZZRACE01');
      const o2 = await offer('ZZRACE02');
      const draft = await createCheckoutDraft(db, RACE_CHAT, 'ru', SAVED, T0);
      orderId = draft.id;
      const snap = async (id: number) => (await getOfferForOrder(db, id, DEFAULT_MARKUP))!;
      const lines: NewLine[] = [
        { offer: await snap(o1), qty: 1, search: NO_SEARCH },
        { offer: await snap(o2), qty: 1, search: NO_SEARCH },
      ];
      assert.equal(await placeOrder(db, orderId, lines, CUSTOMER, T0), true);
      assert.equal(await markPaid(db, orderId, ADMIN, T0), true);
      return (await getOrder(db, orderId))!.lines.map((l) => l.id);
    });

    // Both transactions start answering together, and each pauses after its
    // first locking query, so the other one runs its lock step in between.
    let ready = 0;
    const bothReady = async () => {
      ready++;
      while (ready < 2) await new Promise((r) => setTimeout(r, 5));
    };
    const answer = (lineId: number) =>
      withTransaction(async (conn2) => {
        let paused = false;
        const db = {
          query: async (sql: string, params?: unknown[]) => {
            const result = await conn2.query(sql, params);
            if (!paused && /FOR UPDATE/.test(sql)) {
              paused = true;
              await new Promise((r) => setTimeout(r, 50));
            }
            return result;
          },
        } as unknown as typeof conn2;
        await conn2.query('SELECT 1');
        await bothReady();
        assert.equal(await answerLine(db, lineId, 'accepted', ['sent'], DEALER_CHAT, minutes(5)), true);
        return settleOrder(db, orderId, minutes(5));
      });
    // allSettled: the cleanup below must not run while the other transaction is still open.
    const settled = await Promise.allSettled([answer(ids[0]!), answer(ids[1]!)]);
    for (const r of settled) if (r.status === 'rejected') throw r.reason;
    const results = settled.map((r) => (r as PromiseFulfilledResult<'confirmed' | 'cancelled' | null>).value);
    assert.deepEqual(results.filter((r) => r === 'confirmed'), ['confirmed']);
    assert.deepEqual(results.filter((r) => r !== 'confirmed'), [null]);
    const [rows] = await pool.query<RowDataPacket[]>('SELECT status FROM orders WHERE id = ?', [orderId]);
    assert.equal(rows[0]!.status, 'confirmed');
  } finally {
    if (orderId) {
      await pool.query('DELETE FROM order_lines WHERE order_id = ?', [orderId]);
      await pool.query('DELETE FROM orders WHERE id = ?', [orderId]);
    }
    await pool.query('DELETE FROM orders WHERE telegram_chat_id = ?', [RACE_CHAT]);
    if (dealerId) await pool.query('DELETE FROM offers WHERE dealer_id = ?', [dealerId]);
    if (productIds.length) await pool.query('DELETE FROM products WHERE id IN (?)', [productIds]);
    if (dealerId) await pool.query('DELETE FROM dealers WHERE id = ?', [dealerId]);
  }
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

test('getPatternOrders counts lines of paid or confirmed orders, not cancelled lines', async () => {
  const car = await vinRow('confirmed', 'ZZZZZZZZ1ZZ000009', minutes(-5));
  const withCar: LineSearch = { ...NO_SEARCH, chatVehicleId: car };
  const ids = async () => (await getPatternOrders(conn, 'ZZZZZZZZZZ')).map((r) => r.orderId).sort((a, b) => a - b);

  const unpaid = await placed([{ qty: 1, search: withCar }]); // awaiting_payment: ignored
  assert.deepEqual(await ids(), []);
  const p = await paid([{ qty: 1, search: withCar }, { offer: offerB, qty: 1, search: withCar }]);
  assert.deepEqual(await ids(), [p.id, p.id]); // one row per line
  await answerLine(conn, p.lines[1]!, 'rejected', ['sent'], DEALER_CHAT, T0);
  await cancelLine(conn, p.lines[1]!, T0);
  assert.deepEqual(await ids(), [p.id]);
  await answerLine(conn, p.lines[0]!, 'accepted', ['sent'], DEALER_CHAT, T0);
  assert.equal(await settleOrder(conn, p.id, T0), 'confirmed');
  const rows = await getPatternOrders(conn, 'ZZZZZZZZZZ');
  assert.deepEqual(rows, [
    { orderId: p.id, chatId: CHAT, phone: SAVED.phone, make: 'ZZMAKE', model: 'ZZMODEL', year: 2017, source: 'vpic' },
  ]);
  assert.ok(unpaid);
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
