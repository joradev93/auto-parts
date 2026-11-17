// Order service against the local MySQL from .env (rolled-back transaction per
// test) with a fake Telegram sender.
import { after, afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import type { PoolConnection, ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { pool } from '../src/db.ts';
import {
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
  const dealerB = await insert('INSERT INTO dealers (code, name, markup_percent) VALUES (?, ?, ?)', ['ZZ_B', 'ZZ_B', null]);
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
  await svc.startOrder(chat, offerA, 'ru');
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
  await svc.startOrder(chat, offerA, 'ru');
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
  await svc.startOrder(chat, offerA, 'ru');
  const d = await draft();
  assert.equal(d.phone, '+37491123456');
  await svc.handleButton(chat, d.id, 'q1');
  assert.equal((await draft()).status, 'confirm');
  assert.equal(lastTo(CUSTOMER).text, summaryText(await draft()));
});

test('quantity above stock is refused without showing the stock', async () => {
  await svc.startOrder(chat, offerA, 'ru');
  await svc.handleButton(chat, (await draft()).id, 'q4');
  assert.equal(lastTo(CUSTOMER).text, ORDER_TEXTS.qtyTooMany.ru);
  assert.equal((await draft()).qty, null);
});

test('cancel from the contact step removes the keyboard', async () => {
  await svc.startOrder(chat, offerA, 'ru');
  const id = (await draft()).id;
  await svc.handleButton(chat, id, 'q1');
  assert.equal(await svc.handleMessage(chat, { kind: 'text', text: ORDER_TEXTS.cancelButton.ru }), true);
  assert.deepEqual(lastTo(CUSTOMER), { chatId: CUSTOMER, text: ORDER_TEXTS.cancelled.ru, markup: REMOVE_KEYBOARD });
  assert.equal((await getOrder(conn, id))?.status, 'cancelled');
});

test('cancel button', async () => {
  await svc.startOrder(chat, offerA, 'ru');
  const id = (await draft()).id;
  await svc.handleButton(chat, id, 'x');
  assert.equal((await getOrder(conn, id))?.status, 'cancelled');
  assert.equal(lastTo(CUSTOMER).text, ORDER_TEXTS.cancelled.ru);
});

test('old button is stale', async () => {
  await svc.startOrder(chat, offerA, 'ru');
  const id = (await draft()).id;
  await svc.handleButton(chat, id, 'x');
  sent = [];
  assert.equal(await svc.handleButton(chat, id, 'q2'), ORDER_TEXTS.stale.ru);
  assert.deepEqual(sent, []);
  await svc.startOrder(chat, offerA, 'ru');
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
  await svc.startOrder(chat, offerA, 'ru');
  assert.deepEqual(texts(CUSTOMER), [ORDER_TEXTS.dailyLimit.ru]);
  assert.equal(await getActiveDraft(conn, CUSTOMER, clock), null);
});

test('sold out on tap shows alternatives', async () => {
  await conn.query('UPDATE offers SET qty = 0 WHERE id = ?', [offerA]);
  await svc.startOrder(chat, offerA, 'ru');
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
  await svc.startOrder(chat, offerA, 'ru');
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
    sender: { send: async (chatId, text, markup) => void sent.push({ chatId, text, markup }) },
    now: () => clock,
    defaultMarkupPercent: 12.345,
    adminLinkSecret: null,
  });
  await odd.startOrder(chat, offerB, 'ru'); // ZZ_B uses the default markup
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
  await svc.startOrder(chat, offerA, 'ru');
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
  await svc.startOrder(chat, offerA, 'ru');
  clock = minutes(31);
  assert.equal(await svc.handleMessage(chat, { kind: 'text', text: 'ZZT001' }), false);
});

test('wrong input repeats the question', async () => {
  await svc.startOrder(chat, offerA, 'ru');
  assert.equal(await svc.handleMessage(chat, { kind: 'nonText' }), true);
  assert.equal(lastTo(CUSTOMER).text, ORDER_TEXTS.askQty.ru);
  await svc.handleMessage(chat, { kind: 'text', text: '1' });
  await svc.handleMessage(chat, { kind: 'text', text: 'not a phone' });
  assert.equal(lastTo(CUSTOMER).text, ORDER_TEXTS.badPhone.ru);
});

test('offer gone during the draft cancels it with alternatives', async () => {
  await svc.startOrder(chat, offerA, 'ru');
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
  await svc.startOrder(chat, offerA, 'hy');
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
    sender: { send: async () => undefined },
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
  await svc.startOrder(chat, offerA, 'ru');
  await svc.cancelDrafts(CUSTOMER);
  assert.equal(await getActiveDraft(conn, CUSTOMER, clock), null);
});
