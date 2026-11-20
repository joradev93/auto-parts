// Order service against the local MySQL from .env (rolled-back transaction per
// test) with a fake Telegram sender.
import { after, afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import type { PoolConnection, ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { formatCard } from '../src/bot/format.ts';
import { pool } from '../src/db.ts';
import {
  cardMarkup,
  ORDER_TEXTS,
  REMOVE_KEYBOARD,
  STAFF_TEXTS,
  adminOrderText,
  dealerOrderText,
  fill,
  summaryKey,
  summaryText,
  type Markup,
} from '../src/orders/messages.ts';
import { getActiveDraft, getCustomer, getOrder, type Order } from '../src/orders/order-store.ts';
import { createOrderService, type ChatInfo, type OrderService } from '../src/orders/service.ts';
import { getPattern, savePattern } from '../src/vin/vin-store.ts';

const CUSTOMER = -999001;
const DEALER_CHAT = -999002;
const ADMIN = -999003;
const STRANGER = -999004;
const SECRET = 'test-admin-secret-1234';
const T0 = new Date('2026-11-18T10:00:00Z');

const chat: ChatInfo = { chatId: CUSTOMER, lang: 'ru', name: 'Armen Petrosyan', username: 'armen_p' };

interface Sent {
  chatId: number;
  text: string;
  markup: Markup;
}

let conn: PoolConnection;
let offerA: number;
let offerB: number;
let dealerA: number;
let dealerB: number;
let clock: Date;
let sent: Sent[];
let failFor: Set<number>;
let svc: OrderService;

async function insert(sql: string, params: unknown[]): Promise<number> {
  const [res] = await conn.query<ResultSetHeader>(sql, params);
  return res.insertId;
}

beforeEach(async () => {
  conn = await pool.getConnection();
  await conn.beginTransaction();
  dealerA = await insert(
    'INSERT INTO dealers (code, name, markup_percent, telegram_chat_id) VALUES (?, ?, ?, ?)',
    ['ZZ_A', 'ZZ_A', 5, DEALER_CHAT],
  );
  dealerB = await insert('INSERT INTO dealers (code, name, markup_percent) VALUES (?, ?, ?)', ['ZZ_B', 'ZZ_B', null]);
  const p = await insert('INSERT INTO products (brand, code_norm, code_raw, description) VALUES (?, ?, ?, ?)', [
    'ZZTEST',
    'ZZT001',
    'ZZT-001',
    'Колодки',
  ]);
  const offer = (d: number, price: number, qty: number) =>
    insert('INSERT INTO offers (dealer_id, product_id, qty, price_amd, synced_at) VALUES (?, ?, ?, ?, NOW())', [d, p, qty, price]);
  offerA = await offer(dealerA, 800, 3); // 5% -> 840
  offerB = await offer(dealerB, 900, 1); // 15% -> 1035 -> 1040
  await conn.query('INSERT INTO admins (telegram_chat_id, created_at) VALUES (?, ?)', [ADMIN, T0]);

  clock = T0;
  sent = [];
  failFor = new Set();
  svc = createOrderService({
    db: conn,
    tx: (fn) => fn(conn),
    sender: {
      send: async (chatId, text, markup) => {
        if (failFor.has(chatId)) throw new Error('Forbidden: bot was blocked by the user');
        sent.push({ chatId, text, markup });
      },
      sendCard: async (chatId, r, lang, searchLogId) => {
        if (failFor.has(chatId)) throw new Error('Forbidden: bot was blocked by the user');
        sent.push({ chatId, text: formatCard(r, lang), markup: cardMarkup(r.offerId, lang, searchLogId) });
      },
    },
    now: () => clock,
    defaultMarkupPercent: 15,
    adminLinkSecret: SECRET,
  });
});

afterEach(async () => {
  await conn.rollback();
  conn.release();
});

after(async () => {
  await pool.end();
});

const to = (chatId: number) => sent.filter((s) => s.chatId === chatId);
const texts = (chatId: number) => to(chatId).map((s) => s.text);
const lastTo = (chatId: number) => to(chatId).at(-1)!;
const data = (m: Markup) => JSON.stringify(m ?? null);
const minutes = (n: number) => new Date(T0.getTime() + n * 60_000);

async function draft(): Promise<Order> {
  const d = await getActiveDraft(conn, CUSTOMER, clock);
  assert.ok(d, 'expected an active draft');
  return d;
}

/** Runs a first order up to the summary. */
async function toSummary(): Promise<Order> {
  await svc.startOrder(chat, offerA, 'ru', null);
  const id = (await draft()).id;
  await svc.handleButton(chat, id, 'q2');
  await svc.handleMessage(chat, { kind: 'contact', phone: '+37491123456' });
  await svc.handleMessage(chat, { kind: 'text', text: 'Ереван, Комитас 5, кв 12' });
  const d = await draft();
  assert.equal(d.status, 'confirm');
  return d;
}

async function sentOrder(): Promise<Order> {
  const d = await toSummary();
  await svc.handleButton(chat, d.id, 'ok', summaryKey(await draft()));
  const o = await getOrder(conn, d.id);
  assert.equal(o?.status, 'sent');
  sent = [];
  return o!;
}

async function offerQty(id: number): Promise<number> {
  const [rows] = await conn.query<RowDataPacket[]>('SELECT qty FROM offers WHERE id = ?', [id]);
  return rows[0]!.qty as number;
}

test('full first order', async () => {
  await svc.startOrder(chat, offerA, 'ru', null);
  assert.equal(lastTo(CUSTOMER).text, ORDER_TEXTS.askQty.ru);
  const d = await toSummary();
  assert.equal(lastTo(CUSTOMER).text, summaryText(d));
  assert.ok(texts(CUSTOMER).includes('Телефон: +37491123456'), 'phone confirmation removes the reply keyboard');
  assert.deepEqual(to(CUSTOMER).find((s) => s.text === 'Телефон: +37491123456')?.markup, REMOVE_KEYBOARD);

  sent = [];
  assert.equal(await svc.handleButton(chat, d.id, 'ok', summaryKey(await draft())), undefined);
  const o = (await getOrder(conn, d.id))!;
  assert.equal(o.status, 'sent');
  assert.equal(o.customerName, 'Armen Petrosyan');
  assert.deepEqual(texts(CUSTOMER), [fill(ORDER_TEXTS.received.ru, { n: d.id })]);
  assert.deepEqual(texts(DEALER_CHAT), [dealerOrderText(o)]);
  assert.match(data(lastTo(DEALER_CHAT).markup), new RegExp(`da:${d.id}.*dr:${d.id}`));
  assert.deepEqual(texts(ADMIN), [adminOrderText(o, 'ZZ_A', 'notified')]);
  assert.deepEqual(await getCustomer(conn, CUSTOMER), { phone: '+37491123456', address: 'Ереван, Комитас 5, кв 12' });
});

test('repeat order goes from quantity to the summary', async () => {
  await sentOrder();
  await svc.startOrder(chat, offerA, 'ru', null);
  const d = await draft();
  assert.equal(d.phone, '+37491123456');
  await svc.handleButton(chat, d.id, 'q1');
  assert.equal((await draft()).status, 'confirm');
  assert.equal(lastTo(CUSTOMER).text, summaryText(await draft()));
});

test('quantity above stock is refused without showing the stock', async () => {
  await svc.startOrder(chat, offerA, 'ru', null);
  await svc.handleButton(chat, (await draft()).id, 'q4');
  assert.equal(lastTo(CUSTOMER).text, ORDER_TEXTS.qtyTooMany.ru);
  assert.equal((await draft()).qty, null);
});

test('cancel from the contact step removes the keyboard', async () => {
  await svc.startOrder(chat, offerA, 'ru', null);
  const id = (await draft()).id;
  await svc.handleButton(chat, id, 'q1');
  assert.equal(await svc.handleMessage(chat, { kind: 'text', text: ORDER_TEXTS.cancelButton.ru }), true);
  assert.deepEqual(lastTo(CUSTOMER), { chatId: CUSTOMER, text: ORDER_TEXTS.cancelled.ru, markup: REMOVE_KEYBOARD });
  assert.equal((await getOrder(conn, id))?.status, 'cancelled');
});

test('cancel button', async () => {
  await svc.startOrder(chat, offerA, 'ru', null);
  const id = (await draft()).id;
  await svc.handleButton(chat, id, 'x');
  assert.equal((await getOrder(conn, id))?.status, 'cancelled');
  assert.equal(lastTo(CUSTOMER).text, ORDER_TEXTS.cancelled.ru);
});

test('old button is stale', async () => {
  await svc.startOrder(chat, offerA, 'ru', null);
  const id = (await draft()).id;
  await svc.handleButton(chat, id, 'x');
  sent = [];
  assert.equal(await svc.handleButton(chat, id, 'q2'), ORDER_TEXTS.stale.ru);
  assert.deepEqual(sent, []);
  await svc.startOrder(chat, offerA, 'ru', null);
  assert.equal(await svc.handleButton(chat, (await draft()).id, 'ok', 'x'), ORDER_TEXTS.stale.ru, 'confirm before the summary');
});

test('daily limit', async () => {
  for (let i = 0; i < 10; i++) {
    await insert(
      `INSERT INTO orders (telegram_chat_id, lang, status, offer_id, dealer_id, product_id, brand, code_raw, code_norm,
                           qty, dealer_price_amd, markup_percent, customer_price_amd, last_activity_at, sent_at, created_at)
       SELECT ?, 'ru', 'sent', o.id, o.dealer_id, o.product_id, 'ZZTEST', 'ZZT-001', 'ZZT001', 1, 800, 5, 840, ?, ?, ?
         FROM offers o WHERE o.id = ?`,
      [CUSTOMER, minutes(-60), minutes(-60), minutes(-60), offerA],
    );
  }
  await svc.startOrder(chat, offerA, 'ru', null);
  assert.deepEqual(texts(CUSTOMER), [ORDER_TEXTS.dailyLimit.ru]);
  assert.equal(await getActiveDraft(conn, CUSTOMER, clock), null);
});

test('sold out on tap shows alternatives', async () => {
  await conn.query('UPDATE offers SET qty = 0 WHERE id = ?', [offerA]);
  await svc.startOrder(chat, offerA, 'ru', null);
  assert.equal(texts(CUSTOMER)[0], ORDER_TEXTS.soldOut.ru);
  assert.equal(to(CUSTOMER).length, 2);
  assert.match(data(lastTo(CUSTOMER).markup), new RegExp(`order:${offerB}:ru`));
});

test('sold out on confirm shows alternatives', async () => {
  const d = await toSummary();
  await conn.query('UPDATE offers SET qty = 0 WHERE id = ?', [offerA]);
  sent = [];
  await svc.handleButton(chat, d.id, 'ok', summaryKey(await draft()));
  assert.equal(texts(CUSTOMER)[0], ORDER_TEXTS.soldOut.ru);
  assert.match(texts(CUSTOMER)[1]!, /1 040/);
  assert.equal((await getOrder(conn, d.id))?.status, 'cancelled');
  assert.deepEqual(texts(DEALER_CHAT), []);
});

test('no alternatives', async () => {
  await conn.query('UPDATE offers SET qty = 0');
  await svc.startOrder(chat, offerA, 'ru', null);
  assert.deepEqual(texts(CUSTOMER), [ORDER_TEXTS.soldOut.ru, ORDER_TEXTS.noAlternatives.ru]);
});

test('Confirm on an older summary is refused', async () => {
  const d = await toSummary();
  const oldKey = summaryKey(d);
  await svc.handleButton(chat, d.id, 'ed');
  await svc.handleButton(chat, d.id, 'eq');
  await svc.handleButton(chat, d.id, 'q1');
  sent = [];
  assert.equal(await svc.handleButton(chat, d.id, 'ok', oldKey), ORDER_TEXTS.oldSummary.ru);
  assert.equal((await draft()).status, 'confirm');
  assert.deepEqual(sent, []);
  assert.equal(await svc.handleButton(chat, d.id, 'ok'), ORDER_TEXTS.oldSummary.ru, 'button without a key');
  await svc.handleButton(chat, d.id, 'ok', summaryKey(await draft()));
  assert.equal((await getOrder(conn, d.id))?.status, 'sent');
  assert.equal((await getOrder(conn, d.id))?.qty, 1);
});

test('stock below the ordered quantity on confirm goes back to quantity', async () => {
  const d = await toSummary();
  await conn.query('UPDATE offers SET qty = 1 WHERE id = ?', [offerA]);
  await svc.handleButton(chat, d.id, 'ok', summaryKey(await draft()));
  const now = await draft();
  assert.equal(now.status, 'qty');
  assert.equal(now.qty, null);
  assert.equal(lastTo(CUSTOMER).text, ORDER_TEXTS.qtyTooMany.ru);
});

test('price changed on confirm', async () => {
  const d = await toSummary();
  await conn.query('UPDATE offers SET price_amd = 1000 WHERE id = ?', [offerA]);
  await svc.handleButton(chat, d.id, 'ok', summaryKey(await draft()));
  const now = await draft();
  assert.equal(now.status, 'confirm');
  assert.equal(now.customerPriceAmd, 1050);
  assert.equal(now.dealerPriceAmd, 1000);
  assert.equal(lastTo(CUSTOMER).text, `${ORDER_TEXTS.priceChanged.ru}\n\n${summaryText(now)}`);
  await svc.handleButton(chat, d.id, 'ok', summaryKey(await draft()));
  assert.equal((await getOrder(conn, d.id))?.status, 'sent');
});

test('default markup with more than 2 decimals does not block confirm', async () => {
  const odd = createOrderService({
    db: conn,
    tx: (fn) => fn(conn),
    sender: { send: async (chatId, text, markup) => void sent.push({ chatId, text, markup }), sendCard: async () => undefined },
    now: () => clock,
    defaultMarkupPercent: 12.345,
    adminLinkSecret: null,
  });
  await odd.startOrder(chat, offerB, 'ru', null); // ZZ_B uses the default markup
  const id = (await draft()).id;
  await odd.handleButton(chat, id, 'q1');
  await odd.handleMessage(chat, { kind: 'contact', phone: '+37491123456' });
  await odd.handleMessage(chat, { kind: 'text', text: 'Ереван, Комитас 5' });
  await odd.handleButton(chat, id, 'ok', summaryKey(await draft()));
  assert.equal((await getOrder(conn, id))?.status, 'sent');
});

test('dealer not connected', async () => {
  await conn.query('UPDATE dealers SET telegram_chat_id = NULL WHERE id = ?', [dealerA]);
  const o = await toSummary();
  await svc.handleButton(chat, o.id, 'ok', summaryKey(await draft()));
  assert.deepEqual(texts(DEALER_CHAT), []);
  assert.ok(texts(ADMIN)[0]!.includes('Дилер: ⚠️ не подключён к боту'));
});

test('dealer send fails', async () => {
  failFor.add(DEALER_CHAT);
  const o = await toSummary();
  await svc.handleButton(chat, o.id, 'ok', summaryKey(await draft()));
  assert.equal((await getOrder(conn, o.id))?.status, 'sent');
  assert.ok(texts(ADMIN)[0]!.includes('Дилер: ⚠️ не удалось отправить'));
  assert.equal(texts(CUSTOMER).at(-1), fill(ORDER_TEXTS.received.ru, { n: o.id }));
});

test('dealer accepts', async () => {
  const o = await sentOrder();
  const res = await svc.answer(DEALER_CHAT, o.id, 'accepted');
  assert.deepEqual(res, { callbackText: STAFF_TEXTS.acceptedSuffix, pressedSuffix: STAFF_TEXTS.acceptedSuffix });
  assert.deepEqual(texts(CUSTOMER), [fill(ORDER_TEXTS.accepted.ru, { n: o.id })]);
  assert.deepEqual(texts(ADMIN), [fill(STAFF_TEXTS.dealerAccepted, { n: o.id })]);
  assert.equal(await offerQty(offerA), 1);
  const again = await svc.answer(ADMIN, o.id, 'rejected');
  assert.deepEqual(again, { callbackText: STAFF_TEXTS.alreadyAccepted });
});

test('admin rejects', async () => {
  const o = await sentOrder();
  const res = await svc.answer(ADMIN, o.id, 'rejected');
  assert.equal(res.pressedSuffix, STAFF_TEXTS.rejectedSuffix);
  assert.equal(texts(CUSTOMER)[0], fill(ORDER_TEXTS.rejected.ru, { n: o.id }));
  assert.match(data(lastTo(CUSTOMER).markup), new RegExp(`order:${offerB}:ru`));
  assert.ok(!texts(ADMIN).some((t) => t.includes('дилер ответил')));
  assert.equal(await offerQty(offerA), 0);
});

test('stranger cannot answer', async () => {
  const o = await sentOrder();
  assert.deepEqual(await svc.answer(STRANGER, o.id, 'accepted'), { callbackText: STAFF_TEXTS.noAccess });
  assert.equal((await getOrder(conn, o.id))?.status, 'sent');
  assert.deepEqual(sent, []);
});

test('answer on a draft or unknown order', async () => {
  await svc.startOrder(chat, offerA, 'ru', null);
  const id = (await draft()).id;
  assert.deepEqual(await svc.answer(ADMIN, id, 'accepted'), { callbackText: STAFF_TEXTS.notActive });
  assert.deepEqual(await svc.answer(ADMIN, 999_999_999, 'accepted'), { callbackText: STAFF_TEXTS.notActive });
});

test('contact or cancel label without a draft removes the keyboard', async () => {
  assert.equal(await svc.handleMessage(chat, { kind: 'contact', phone: '+37491123456' }), true);
  assert.equal(await svc.handleMessage(chat, { kind: 'text', text: ORDER_TEXTS.cancelButton.hy }), true);
  assert.deepEqual(sent, [
    { chatId: CUSTOMER, text: ORDER_TEXTS.stale.ru, markup: REMOVE_KEYBOARD },
    { chatId: CUSTOMER, text: ORDER_TEXTS.stale.ru, markup: REMOVE_KEYBOARD },
  ]);
  assert.equal(await svc.handleMessage(chat, { kind: 'text', text: 'ZZT001' }), false);
  assert.equal(await svc.handleMessage(chat, { kind: 'nonText' }), false);
});

test('text after expiry goes to search', async () => {
  await svc.startOrder(chat, offerA, 'ru', null);
  clock = minutes(31);
  assert.equal(await svc.handleMessage(chat, { kind: 'text', text: 'ZZT001' }), false);
});

test('wrong input repeats the question', async () => {
  await svc.startOrder(chat, offerA, 'ru', null);
  assert.equal(await svc.handleMessage(chat, { kind: 'nonText' }), true);
  assert.equal(lastTo(CUSTOMER).text, ORDER_TEXTS.askQty.ru);
  await svc.handleMessage(chat, { kind: 'text', text: '1' });
  await svc.handleMessage(chat, { kind: 'text', text: 'not a phone' });
  assert.equal(lastTo(CUSTOMER).text, ORDER_TEXTS.badPhone.ru);
});

test('offer gone during the draft cancels it with alternatives', async () => {
  await svc.startOrder(chat, offerA, 'ru', null);
  const id = (await draft()).id;
  await conn.query('UPDATE offers SET qty = 0 WHERE id = ?', [offerA]);
  await svc.handleButton(chat, id, 'q1');
  assert.equal((await getOrder(conn, id))?.status, 'cancelled');
  assert.ok(texts(CUSTOMER).includes(ORDER_TEXTS.soldOut.ru));
});

test('edit menu', async () => {
  const d = await toSummary();
  await svc.handleButton(chat, d.id, 'ed');
  assert.equal(lastTo(CUSTOMER).text, ORDER_TEXTS.editMenu.ru);
  await svc.handleButton(chat, d.id, 'ea');
  assert.equal(lastTo(CUSTOMER).text, ORDER_TEXTS.askAddress.ru);
  await svc.handleMessage(chat, { kind: 'text', text: 'Гюмри, Ширакаци 1' });
  assert.equal((await draft()).address, 'Гюмри, Ширакаци 1');
  assert.equal((await draft()).status, 'confirm');
});

test('order language comes from the card', async () => {
  await svc.startOrder(chat, offerA, 'hy', null);
  assert.equal(lastTo(CUSTOMER).text, ORDER_TEXTS.askQty.hy);
  assert.equal((await draft()).lang, 'hy');
});

test('admin link', async () => {
  assert.equal(await svc.linkFromStart(-999005, `admin_${SECRET}`), STAFF_TEXTS.adminLinked);
  const [rows] = await conn.query<RowDataPacket[]>('SELECT 1 FROM admins WHERE telegram_chat_id = -999005');
  assert.equal(rows.length, 1);
  assert.equal(await svc.linkFromStart(-999006, `admin_${SECRET.slice(0, -1)}x`), null);
  assert.equal(await svc.linkFromStart(-999006, 'admin_short'), null);
  assert.equal(await svc.linkFromStart(-999006, 'hello'), null);
});

test('admin link is off without a secret', async () => {
  const off = createOrderService({
    db: conn,
    tx: (fn) => fn(conn),
    sender: { send: async () => undefined, sendCard: async () => undefined },
    now: () => clock,
    defaultMarkupPercent: 15,
    adminLinkSecret: null,
  });
  assert.equal(await off.linkFromStart(-999005, 'admin_'), null);
});

test('dealer link is one-time', async () => {
  await conn.query("UPDATE dealers SET link_token = 'zzTok123' WHERE id = ?", [dealerA]);
  assert.equal(await svc.linkFromStart(-999007, 'dealer_zzTok123'), fill(STAFF_TEXTS.dealerLinked, { name: 'ZZ_A' }));
  assert.equal(await svc.linkFromStart(-999008, 'dealer_zzTok123'), null);
  const [rows] = await conn.query<RowDataPacket[]>('SELECT telegram_chat_id FROM dealers WHERE id = ?', [dealerA]);
  assert.equal(Number(rows[0]!.telegram_chat_id), -999007);
});

test('reminder once after 30 minutes', async () => {
  const o = await sentOrder();
  clock = minutes(29);
  await svc.sendReminders();
  assert.deepEqual(texts(ADMIN), []);
  clock = minutes(30);
  await svc.sendReminders();
  assert.deepEqual(texts(ADMIN), [fill(STAFF_TEXTS.reminder, { n: o.id })]);
  assert.match(data(lastTo(ADMIN).markup), new RegExp(`da:${o.id}`));
  await svc.sendReminders();
  assert.equal(texts(ADMIN).length, 1);
});

test('reminder waits until an admin is connected', async () => {
  await conn.query('DELETE FROM admins'); // rolled back with the test
  const o = await sentOrder();
  clock = minutes(30);
  await svc.sendReminders();
  assert.deepEqual(sent, []);
  await conn.query('INSERT INTO admins (telegram_chat_id, created_at) VALUES (?, ?)', [ADMIN, clock]);
  clock = minutes(31);
  await svc.sendReminders();
  assert.deepEqual(texts(ADMIN), [fill(STAFF_TEXTS.reminder, { n: o.id })]);
});

test('cancelDrafts', async () => {
  await svc.startOrder(chat, offerA, 'ru', null);
  await svc.cancelDrafts(CUSTOMER);
  assert.equal(await getActiveDraft(conn, CUSTOMER, clock), null);
});

// --- orders from an analog card ----------------------------------------------

/** Product ZZT003 (description holds its own code) found by OEM ZZ330-09295; two offers. */
async function addAnalog(verified = 0): Promise<{ offerC: number; offerC2: number }> {
  const p = await insert('INSERT INTO products (brand, code_norm, code_raw, description) VALUES (?, ?, ?, ?)', [
    'ZZTEST',
    'ZZT003',
    'ZZT-003',
    'Опора, ZZT-003',
  ]);
  const offer = (d: number, price: number) =>
    insert('INSERT INTO offers (dealer_id, product_id, qty, price_amd, synced_at) VALUES (?, ?, 5, ?, NOW())', [d, p, price]);
  const offerC = await offer(dealerA, 1000);
  const offerC2 = await offer(dealerB, 1200);
  await conn.query(
    `INSERT INTO product_info (product_id, status, name_ru, is_car_maker, researched_at, file_sha256, loaded_at)
     VALUES (?, 'done', 'Опора шаровая', 0, NOW(), ?, NOW())`,
    [p, 'a'.repeat(64)],
  );
  await conn.query(
    "INSERT INTO product_cross_refs (product_id, type, brand, code, code_norm, verified) VALUES (?, 'oem', 'TOYOTA', 'ZZ330-09295', 'ZZ33009295', ?)",
    [p, verified],
  );
  return { offerC, offerC2 };
}

const searchLog = (chatId: number, query: string, brand: string | null = null) =>
  insert(
    "INSERT INTO search_log (telegram_chat_id, source, query, code_norm, brand, results_count) VALUES (?, 'direct', ?, ?, ?, 1)",
    [chatId, query, query.replace(/[^0-9A-Z]/gi, '').toUpperCase(), brand],
  );

async function analogToSummary(offerId: number, logId: number | null): Promise<Order> {
  await svc.startOrder(chat, offerId, 'ru', logId);
  const id = (await draft()).id;
  await svc.handleButton(chat, id, 'q1');
  await svc.handleMessage(chat, { kind: 'contact', phone: '+37491123456' });
  await svc.handleMessage(chat, { kind: 'text', text: 'Ереван, Комитас 5, кв 12' });
  return draft();
}

test('order from an analog card stores searched code, match and customer title', async () => {
  const { offerC } = await addAnalog();
  const logId = await searchLog(CUSTOMER, 'ZZ330-09295');
  await svc.startOrder(chat, offerC, 'ru', logId);
  const d = await draft();
  assert.equal(d.searchLogId, logId);
  assert.equal(d.searchedCode, 'ZZ330-09295');
  assert.equal(d.matchKind, 'analog_unverified');
  assert.equal(d.customerTitle, 'Опора шаровая');
  assert.equal(d.codeRaw, 'ZZT-003'); // the real article stays for the dealer
});

test('search log of another chat starts an exact order', async () => {
  const { offerC } = await addAnalog();
  const logId = await searchLog(STRANGER, 'ZZ330-09295');
  await svc.startOrder(chat, offerC, 'ru', logId);
  const d = await draft();
  assert.equal(d.matchKind, 'exact');
  assert.equal(d.searchLogId, null);
  assert.equal(d.searchedCode, null);
});

test('missing search log id starts an exact order', async () => {
  const { offerC } = await addAnalog();
  await svc.startOrder(chat, offerC, 'ru', 999_999_999);
  assert.equal((await draft()).matchKind, 'exact');
});

test('customer summary of an analog order has the customer code and no dealer code or description', async () => {
  const { offerC } = await addAnalog(1);
  const d = await analogToSummary(offerC, await searchLog(CUSTOMER, 'ZZ330-09295'));
  assert.equal(d.matchKind, 'analog');
  const summary = lastTo(CUSTOMER).text;
  assert.ok(summary.includes('ZZ330-09295'), summary);
  assert.ok(summary.includes('ZZTEST'), summary);
  assert.ok(summary.includes('Опора шаровая'), summary);
  assert.doesNotMatch(summary, /ZZT-?003/);
});

test('dealer gets the real article; admin gets the unverified warning line', async () => {
  const { offerC } = await addAnalog();
  const d = await analogToSummary(offerC, await searchLog(CUSTOMER, 'ZZ330-09295'));
  await svc.handleButton(chat, d.id, 'ok', summaryKey(d));
  assert.match(texts(DEALER_CHAT)[0]!, /ZZTEST ZZT-003/);
  assert.doesNotMatch(texts(DEALER_CHAT)[0]!, /ZZ330-09295/);
  assert.ok(texts(ADMIN)[0]!.includes('⚠️ Клиент искал: ZZ330-09295 (непроверенный аналог — проверьте)'), texts(ADMIN)[0]);
});

test('alternatives after a rejection use the searched code and carry the search log id', async () => {
  const { offerC, offerC2 } = await addAnalog(1);
  const logId = await searchLog(CUSTOMER, 'ZZ330-09295');
  const d = await analogToSummary(offerC, logId);
  await svc.handleButton(chat, d.id, 'ok', summaryKey(d));
  sent = [];
  await svc.answer(ADMIN, d.id, 'rejected');
  const card = lastTo(CUSTOMER);
  assert.match(data(card.markup), new RegExp(`order:${offerC2}:ru:${logId}`));
  assert.ok(card.text.startsWith('ZZ330-09295'), card.text);
  assert.doesNotMatch(card.text, /ZZT-?003/);
});

test('sold out on an analog tap shows the other analogs of the customer code', async () => {
  const { offerC, offerC2 } = await addAnalog(1);
  const logId = await searchLog(CUSTOMER, 'ZZ330-09295');
  await conn.query('UPDATE offers SET qty = 0 WHERE id = ?', [offerC]);
  await svc.startOrder(chat, offerC, 'ru', logId);
  assert.equal(texts(CUSTOMER)[0], ORDER_TEXTS.soldOut.ru);
  assert.match(data(lastTo(CUSTOMER).markup), new RegExp(`order:${offerC2}:ru:${logId}`));
});

test('an order without a search log never shows the dealer article or description to the customer', async () => {
  // A crafted or stripped button: order:<offerId>:<lang> for an analog card.
  const { offerC } = await addAnalog(1);
  const d = await analogToSummary(offerC, null);
  assert.equal(d.matchKind, 'exact');
  const summary = lastTo(CUSTOMER).text;
  assert.doesNotMatch(summary, /ZZT-?003/);
  assert.ok(summary.includes('ZZTEST\nОпора шаровая'), summary);
});

test('an exact order from a logged search shows the dealer article', async () => {
  const d = await analogToSummary(offerA, await searchLog(CUSTOMER, 'ZZT-001'));
  assert.equal(d.matchKind, 'exact');
  assert.ok(lastTo(CUSTOMER).text.includes('ZZTEST ZZT-001'), lastTo(CUSTOMER).text);
});

test('alternatives of an order without a search log show only exact matches', async () => {
  // Product ZZT003 has ZZT001 (offer A's own code) as a cross-ref.
  const { offerC } = await addAnalog(1);
  await conn.query(
    "INSERT INTO product_cross_refs (product_id, type, brand, code, code_norm, verified) SELECT product_id, 'analog', 'ZZTEST', 'ZZT-001', 'ZZT001', 1 FROM offers WHERE id = ?",
    [offerC],
  );
  const o = await sentOrder(); // offer A, old-style: no search log
  await svc.answer(ADMIN, o.id, 'rejected');
  const cards = to(CUSTOMER).filter((s) => data(s.markup).includes('order:'));
  assert.deepEqual(cards.map((c) => data(c.markup).match(/order:(\d+)/)![1]), [String(offerB)]);
});

// --- orders from cards found by car -------------------------------------------

const vehicleLog = (chatId: number, query: string) =>
  insert("INSERT INTO search_log (telegram_chat_id, source, query, code_norm, results_count) VALUES (?, 'vehicle', ?, '', 1)", [
    chatId,
    query,
  ]);

test('an order from a vehicle card is a vehicle order without a code in the summary', async () => {
  const { offerC } = await addAnalog(1);
  const d = await analogToSummary(offerC, await vehicleLog(CUSTOMER, 'TOYOTA 4RUNNER 2010 · ball joint'));
  assert.equal(d.matchKind, 'vehicle');
  assert.equal(d.searchedCode, 'TOYOTA 4RUNNER 2010 · ball joint');
  assert.equal(d.customerTitle, 'Опора шаровая');
  const summary = lastTo(CUSTOMER).text;
  assert.ok(summary.includes('ZZTEST\nОпора шаровая'), summary);
  assert.doesNotMatch(summary, /ZZT-?003|TOYOTA 4RUNNER/);
});

test('a long vehicle search text is cut to 64 characters', async () => {
  const { offerC } = await addAnalog(1);
  await svc.startOrder(chat, offerC, 'ru', await vehicleLog(CUSTOMER, `TOYOTA ${'X'.repeat(100)} 2010 · ball joint`));
  assert.equal((await draft()).searchedCode?.length, 64);
});

test('admin message of a vehicle order has the vehicle line and the latest VIN', async () => {
  const { offerC } = await addAnalog(1);
  const conversation = await insert('INSERT INTO ai_conversations (telegram_chat_id, started_at, last_activity_at) VALUES (?, ?, ?)', [
    CUSTOMER,
    T0,
    T0,
  ]);
  const request = (vin: string, at: Date) =>
    insert(
      "INSERT INTO part_requests (conversation_id, telegram_chat_id, raw_text, language, vin, created_at) VALUES (?, ?, 'x', 'ru', ?, ?)",
      [conversation, CUSTOMER, vin, at],
    );
  await request('JTEBU5JR0A5000001', minutes(-60 * 24 * 40)); // too old
  await request('JTEBU5JR0A5000002', minutes(-60));
  const d = await analogToSummary(offerC, await vehicleLog(CUSTOMER, 'TOYOTA 4RUNNER 2010 · ball joint'));
  await svc.handleButton(chat, d.id, 'ok', summaryKey(d));
  const admin = texts(ADMIN)[0]!;
  assert.ok(admin.includes('⚠️ Подобрано по машине: TOYOTA 4RUNNER 2010 · ball joint — уточните VIN'), admin);
  assert.ok(admin.includes('VIN: JTEBU5JR0A5000002'), admin);
  assert.match(texts(DEALER_CHAT)[0]!, /ZZTEST ZZT-003/);
});

test('a rejected vehicle order gets the vehicle no-alternatives text and no cards', async () => {
  const { offerC } = await addAnalog(1);
  const d = await analogToSummary(offerC, await vehicleLog(CUSTOMER, 'TOYOTA 4RUNNER 2010 · ball joint'));
  await svc.handleButton(chat, d.id, 'ok', summaryKey(d));
  sent = [];
  await svc.answer(ADMIN, d.id, 'rejected');
  assert.equal(texts(CUSTOMER).at(-1), ORDER_TEXTS.vehicleNoAlternatives.ru);
  assert.ok(!to(CUSTOMER).some((s) => data(s.markup).includes('order:')));
});

// --- VIN car on orders: admin confirm button (A) and two customers (C) ---

const PATTERN = 'ZZZZZZZZZZ';
const OTHER: ChatInfo = { chatId: -999011, lang: 'ru', name: 'Other', username: null };

/** A confirmed VIN car of a chat, made just before its order. */
async function vinCar(chatId: number, source: 'vpic' | 'customer' | 'local', model = 'ZZ Runner'): Promise<number> {
  return insert(
    `INSERT INTO chat_vehicles (telegram_chat_id, vin, pattern, make, model, year, source, status, created_at, confirmed_at)
     VALUES (?, 'ZZZZZZZZ1ZZ000001', ?, 'ZZMAKE', ?, 2012, ?, 'confirmed', ?, ?)`,
    [chatId, PATTERN, model, source, clock, clock],
  );
}

/** One order of `c` sent with `phone`; returns it. */
async function orderAs(c: ChatInfo, phone: string): Promise<Order> {
  await svc.startOrder(c, offerA, 'ru', null);
  const d = await getActiveDraft(conn, c.chatId, clock);
  assert.ok(d);
  await svc.handleButton(c, d.id, 'q1');
  await svc.handleMessage(c, { kind: 'contact', phone });
  await svc.handleMessage(c, { kind: 'text', text: 'Ереван' });
  await svc.handleButton(c, d.id, 'ok', summaryKey((await getActiveDraft(conn, c.chatId, clock))!));
  return (await getOrder(conn, d.id))!;
}

const hasCarButton = (m: Markup) => data(m).includes('vc:');
const hasDealerButtons = (m: Markup) => data(m).includes('"da:');

test('the admin message offers "car is right" only for a car the customer named', async () => {
  await conn.query('DELETE FROM vin_patterns WHERE pattern = ?', [PATTERN]);
  await vinCar(CUSTOMER, 'customer');
  const o = await orderAs(chat, '+37491123456');
  assert.equal(o.chatVehicleId !== null, true);
  const admin = lastTo(ADMIN);
  assert.ok(hasCarButton(admin.markup) && hasDealerButtons(admin.markup), data(admin.markup));
  assert.ok(admin.text.includes('🚗 Подобрано по VIN') || admin.text.includes('🚗 По VIN'), admin.text);
  const dealer = to(DEALER_CHAT).at(-1)!;
  assert.ok(!hasCarButton(dealer.markup) && hasDealerButtons(dealer.markup));
});

test('no button for a vPIC car', async () => {
  await vinCar(CUSTOMER, 'vpic');
  await orderAs(chat, '+37491123456');
  assert.ok(!hasCarButton(lastTo(ADMIN).markup));
});

test('admin confirms the car: the pattern is stored as admin; dealer buttons stay while unanswered', async () => {
  await conn.query('DELETE FROM vin_patterns WHERE pattern = ?', [PATTERN]);
  await vinCar(CUSTOMER, 'customer');
  const o = await orderAs(chat, '+37491123456');
  const res = await svc.confirmCar(ADMIN, o.id);
  assert.equal(res.callbackText, STAFF_TEXTS.carConfirmed);
  assert.ok(hasDealerButtons(res.markup) && !hasCarButton(res.markup));
  const p = await getPattern(conn, PATTERN);
  assert.deepEqual([p?.source, p?.car.make, p?.car.model, p?.car.year], ['admin', 'ZZMAKE', 'ZZ Runner', 2012]);
});

test('only an admin can confirm the car', async () => {
  await vinCar(CUSTOMER, 'customer');
  const o = await orderAs(chat, '+37491123456');
  assert.equal((await svc.confirmCar(DEALER_CHAT, o.id)).callbackText, STAFF_TEXTS.noAccess);
  assert.equal((await svc.confirmCar(ADMIN, 999999999)).callbackText, STAFF_TEXTS.notActive);
});

test('confirm after the dealer answered: stored, no dealer buttons come back', async () => {
  await conn.query('DELETE FROM vin_patterns WHERE pattern = ?', [PATTERN]);
  await vinCar(CUSTOMER, 'customer');
  const o = await orderAs(chat, '+37491123456');
  await svc.answer(DEALER_CHAT, o.id, 'accepted');
  const res = await svc.confirmCar(ADMIN, o.id);
  assert.equal(res.markup, undefined);
  assert.equal((await getPattern(conn, PATTERN))?.source, 'admin');
});

test('an admin answering keeps the "car is right" button', async () => {
  await conn.query('DELETE FROM vin_patterns WHERE pattern = ?', [PATTERN]);
  await vinCar(CUSTOMER, 'customer');
  const o = await orderAs(chat, '+37491123456');
  const res = await svc.answer(ADMIN, o.id, 'accepted');
  assert.ok(hasCarButton(res.markup) && !hasDealerButtons(res.markup), data(res.markup));
  const dealerRes = await svc.answer(DEALER_CHAT, o.id, 'rejected'); // already answered
  assert.equal(dealerRes.markup, undefined);
});

test('two customers with other chats and phones naming the same car teach the pattern', async () => {
  await conn.query('DELETE FROM vin_patterns WHERE pattern = ?', [PATTERN]);
  await vinCar(CUSTOMER, 'customer');
  await orderAs(chat, '+37491123456');
  assert.equal(await getPattern(conn, PATTERN), null);
  await vinCar(OTHER.chatId, 'customer', 'ZZRUNNER');
  await orderAs(OTHER, '+37491999999');
  const p = await getPattern(conn, PATTERN);
  assert.deepEqual([p?.source, p?.car.model], ['customers', 'ZZRUNNER']);
});

test('the same phone in another chat does not count; a vPIC pattern is never replaced', async () => {
  await conn.query('DELETE FROM vin_patterns WHERE pattern = ?', [PATTERN]);
  await vinCar(CUSTOMER, 'customer');
  await orderAs(chat, '+37491123456');
  await vinCar(OTHER.chatId, 'customer');
  await orderAs(OTHER, '+37491123456');
  assert.equal(await getPattern(conn, PATTERN), null);

  await savePattern(conn, PATTERN, { make: 'ZZMAKE', model: 'FROM_VPIC', year: 2012, engine: null, chassis: null, fuel: null, body: null }, 'vpic', clock);
  const third: ChatInfo = { ...OTHER, chatId: -999012 };
  await vinCar(third.chatId, 'customer');
  await orderAs(third, '+37491888888');
  assert.equal((await getPattern(conn, PATTERN))?.car.model, 'FROM_VPIC');
});

test('another car of the same pattern does not teach it', async () => {
  await conn.query('DELETE FROM vin_patterns WHERE pattern = ?', [PATTERN]);
  await vinCar(CUSTOMER, 'customer');
  await orderAs(chat, '+37491123456');
  await vinCar(OTHER.chatId, 'customer', 'ZZOTHER');
  await orderAs(OTHER, '+37491999999');
  assert.equal(await getPattern(conn, PATTERN), null);
});

test('a vehicle order links the VIN car only when its search was for that car', async () => {
  const carId = await vinCar(CUSTOMER, 'vpic');
  const other = await insert(
    "INSERT INTO search_log (telegram_chat_id, source, query, code_norm, results_count) VALUES (?, 'vehicle', 'ZZMAKE ZZOTHER 2015 · brake pads', '', 1)",
    [CUSTOMER],
  );
  await svc.startOrder(chat, offerA, 'ru', other);
  assert.deepEqual([(await draft()).matchKind, (await draft()).chatVehicleId], ['vehicle', null]);
  const own = await insert(
    "INSERT INTO search_log (telegram_chat_id, source, query, code_norm, results_count, chat_vehicle_id) VALUES (?, 'vehicle', 'ZZMAKE ZZ RUNNER 2012 · brake pads', '', 1, ?)",
    [CUSTOMER, carId],
  );
  await svc.startOrder(chat, offerA, 'ru', own);
  assert.equal((await draft()).chatVehicleId, carId);
  await svc.startOrder(chat, offerA, 'ru', null); // a code order still links the confirmed car
  assert.equal((await draft()).chatVehicleId, carId);
});

test('the same phone written with and without + is one customer for rule C', async () => {
  await conn.query('DELETE FROM vin_patterns WHERE pattern = ?', [PATTERN]);
  await vinCar(CUSTOMER, 'customer');
  await orderAs(chat, '+37491123456');
  await vinCar(OTHER.chatId, 'customer');
  await orderAs(OTHER, '37491123456');
  assert.equal(await getPattern(conn, PATTERN), null);
});

test('an exact order from a logged search keeps our name in the customer language', async () => {
  const [rows] = await conn.query<RowDataPacket[]>('SELECT product_id FROM offers WHERE id = ?', [offerA]);
  await conn.query(
    `INSERT INTO product_info (product_id, status, name_ru, name_hy, is_car_maker, researched_at, file_sha256, loaded_at)
     VALUES (?, 'done', 'Колодки тормозные', 'Արգելակային կոճղակներ', 0, NOW(), ?, NOW())`,
    [rows[0]!.product_id, 'b'.repeat(64)],
  );
  await svc.startOrder(chat, offerA, 'hy', await searchLog(CUSTOMER, 'ZZT-001'));
  assert.equal((await draft()).customerTitle, 'Արգելակային կոճղակներ');
});
