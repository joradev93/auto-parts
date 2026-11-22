// The staff side of orders (payment, dealer answers, redraws, reminders,
// chat linking) against the local MySQL from .env (rolled-back transaction per
// test) with a fake Telegram sender.
import { after, afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import type { PoolConnection, ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import type { LineSearch } from '../src/cart/cart-store.ts';
import { pool } from '../src/db.ts';
import { fill, ORDER_TEXTS, STAFF_TEXTS, type Markup } from '../src/orders/messages.ts';
import {
  createCheckoutDraft,
  getLine,
  getOfferForOrder,
  getOrder,
  placeOrder,
} from '../src/orders/order-store.ts';
import { createStaff, type Staff } from '../src/orders/staff.ts';
import { getPattern, savePattern } from '../src/vin/vin-store.ts';

const CUSTOMER = -999101;
const OTHER = -999102;
const ADMIN = -999110;
const ADMIN2 = -999111;
const STRANGER = -999112;
const DEALER_A_CHAT = -999120;
const DEALER_B_CHAT = -999121;
const T0 = new Date('2026-11-20T10:00:00Z');
const MARKUP = 15;
const SUPPORT = '+374 10 123456';
const PHONE = '+37491123456';
const PATTERN = 'ZZZZZZZZZZ';

const NO_SEARCH: LineSearch = {
  searchLogId: null,
  searchedCode: null,
  matchKind: 'exact',
  customerTitle: null,
  chatVehicleId: null,
  carText: null,
};

interface Sent {
  chatId: number;
  messageId: number;
  text: string;
  markup: Markup;
}

let conn: PoolConnection;
let clock: Date;
let dealerA: number;
let dealerB: number;
let dealerC: number; // no chat
let offerA1: number; // ZZT-001, dealer A, stock 3
let offerA2: number; // ZZT-002, dealer A, stock 5
let offerB1: number; // ZZT-003, dealer B, stock 4
let offerC1: number; // ZZT-004, dealer C, stock 2
let sent: Sent[];
let edits: Sent[];
let failEdits: Set<number>; // message ids whose edit throws
let errors: unknown[][];
let staff: Staff;
const realConsoleError = console.error;

async function insert(sql: string, params: unknown[]): Promise<number> {
  const [res] = await conn.query<ResultSetHeader>(sql, params);
  return res.insertId;
}

function build(): void {
  let nextId = 5000;
  const sender = {
    send: async (chatId: number, text: string, markup?: Markup) => {
      const messageId = ++nextId;
      sent.push({ chatId, messageId, text, markup });
      return messageId;
    },
    edit: async (chatId: number, messageId: number, text: string, markup?: Markup) => {
      if (failEdits.has(messageId)) throw new Error('Bad Request: message to edit not found');
      edits.push({ chatId, messageId, text, markup });
    },
    sendCard: async () => {},
  };
  staff = createStaff({
    db: conn,
    tx: (fn) => fn(conn),
    sender,
    now: () => clock,
    defaultMarkupPercent: MARKUP,
    adminLinkSecret: 'zzSecret42',
    supportPhone: SUPPORT,
  });
}

beforeEach(async () => {
  conn = await pool.getConnection();
  await conn.beginTransaction();
  clock = T0;
  const dealer = (code: string, chat: number | null) =>
    insert('INSERT INTO dealers (code, name, markup_percent, telegram_chat_id) VALUES (?, ?, ?, ?)', [code, `${code} name`, 5, chat]);
  dealerA = await dealer('ZZ_A', DEALER_A_CHAT);
  dealerB = await dealer('ZZ_B', DEALER_B_CHAT);
  dealerC = await dealer('ZZ_C', null);
  const product = (code: string, description: string) =>
    insert('INSERT INTO products (brand, code_norm, code_raw, description) VALUES (?, ?, ?, ?)', [
      'ZZTEST',
      code.replace('-', ''),
      code,
      description,
    ]);
  const offer = (dealerId: number, productId: number, price: number, qty: number) =>
    insert('INSERT INTO offers (dealer_id, product_id, qty, price_amd, synced_at) VALUES (?, ?, ?, ?, NOW())', [
      dealerId,
      productId,
      qty,
      price,
    ]);
  offerA1 = await offer(dealerA, await product('ZZT-001', 'Колодки'), 800, 3);
  offerA2 = await offer(dealerA, await product('ZZT-002', 'Втулка'), 500, 5);
  offerB1 = await offer(dealerB, await product('ZZT-003', 'Шаровая'), 1000, 4);
  offerC1 = await offer(dealerC, await product('ZZT-004', 'Патрубок'), 700, 2);
  // Only the test admins (rolled back with the test).
  await conn.query('DELETE FROM admins');
  await conn.query('INSERT INTO admins (telegram_chat_id, created_at) VALUES (?, ?), (?, ?)', [ADMIN, T0, ADMIN2, T0]);
  await conn.query('DELETE FROM vin_patterns WHERE pattern = ?', [PATTERN]);
  sent = [];
  edits = [];
  failEdits = new Set();
  errors = [];
  console.error = (...args: unknown[]) => void errors.push(args);
  build();
});

afterEach(async () => {
  console.error = realConsoleError;
  await conn.rollback();
  conn.release();
});

after(async () => {
  await pool.end();
});

type LineSpec = [offerId: number, qty: number, search?: Partial<LineSearch>];

/** A placed (awaiting_payment) order of the chat; returns its id. */
async function placed(lines: LineSpec[], chatId = CUSTOMER, phone = PHONE): Promise<number> {
  const draft = await createCheckoutDraft(conn, chatId, 'ru', { phone, address: 'Ереван, Абовяна 1' }, clock);
  const newLines = [];
  for (const [offerId, qty, search] of lines) {
    const offer = await getOfferForOrder(conn, offerId, MARKUP);
    assert.ok(offer, `offer ${offerId} cannot be ordered`);
    newLines.push({ offer, qty, search: { ...NO_SEARCH, ...search } });
  }
  assert.ok(await placeOrder(conn, draft.id, newLines, { name: 'Armen', username: 'armen_p' }, clock));
  return draft.id;
}

/** Placed, admins notified, paid by ADMIN. */
async function paid(lines: LineSpec[], chatId = CUSTOMER, phone = PHONE): Promise<number> {
  const id = await placed(lines, chatId, phone);
  await staff.notifyPlaced(id);
  await staff.pay(ADMIN, id, 'yes');
  return id;
}

const data = (m: Markup) => JSON.stringify(m ?? null);
const to = (chatId: number) => sent.filter((s) => s.chatId === chatId);
const editsTo = (chatId: number) => edits.filter((e) => e.chatId === chatId);
const lineIds = async (orderId: number) => (await getOrder(conn, orderId))!.lines.map((l) => l.id);
const status = async (orderId: number) => (await getOrder(conn, orderId))!.status;
const lineStatus = async (lineId: number) => (await getLine(conn, lineId))!.status;

async function stock(offerId: number): Promise<number> {
  const [rows] = await conn.query<RowDataPacket[]>('SELECT qty FROM offers WHERE id = ?', [offerId]);
  return rows[0]!.qty as number;
}

async function messageRows(orderId: number): Promise<RowDataPacket[]> {
  const [rows] = await conn.query<RowDataPacket[]>(
    'SELECT chat_id, message_id, role, dealer_id FROM order_messages WHERE order_id = ? ORDER BY id',
    [orderId],
  );
  return rows;
}

/** A confirmed VIN car of a chat. */
async function vinCar(chatId: number, source: 'vpic' | 'customer' | 'local', model = 'ZZ Runner'): Promise<number> {
  return insert(
    `INSERT INTO chat_vehicles (telegram_chat_id, vin, pattern, make, model, year, source, status, created_at, confirmed_at)
     VALUES (?, 'ZZZZZZZZ1ZZ000001', ?, 'ZZMAKE', ?, 2012, ?, 'confirmed', ?, ?)`,
    [chatId, PATTERN, model, source, clock, clock],
  );
}

// --- notifyPlaced -----------------------------------------------------------

test('notifyPlaced: each admin gets the order with Paid / Cancel, stored; dealers get nothing', async () => {
  const id = await placed([[offerA1, 1], [offerB1, 2]]);
  await staff.notifyPlaced(id);
  for (const admin of [ADMIN, ADMIN2]) {
    const msgs = to(admin);
    assert.equal(msgs.length, 1);
    assert.ok(msgs[0]!.text.includes(`Պատվեր №${id}`), msgs[0]!.text);
    assert.ok(data(msgs[0]!.markup).includes(`"op:${id}"`) && data(msgs[0]!.markup).includes(`"ox:${id}"`));
  }
  assert.equal(to(DEALER_A_CHAT).length + to(DEALER_B_CHAT).length, 0);
  const rows = await messageRows(id);
  const byChat = (a: unknown[], b: unknown[]) => Number(a[0]) - Number(b[0]);
  assert.deepEqual(
    rows.map((r) => [Number(r.chat_id), Number(r.message_id), r.role, r.dealer_id]).sort(byChat),
    [ADMIN, ADMIN2].map((admin) => [admin, to(admin)[0]!.messageId, 'admin', null]).sort(byChat),
  );
});

// --- pay --------------------------------------------------------------------

test('pay: only an admin; ask and back edit the pressed message only', async () => {
  const id = await placed([[offerA1, 1]]);
  await staff.notifyPlaced(id);
  assert.equal((await staff.pay(DEALER_A_CHAT, id, 'yes')).callbackText, STAFF_TEXTS.noAccess);
  assert.equal((await staff.pay(STRANGER, id, 'ask')).callbackText, STAFF_TEXTS.noAccess);

  const ask = await staff.pay(ADMIN, id, 'ask');
  assert.ok(ask.edit, 'ask returns an edit');
  assert.ok(ask.edit.text.includes(STAFF_TEXTS.askPay), ask.edit.text);
  assert.ok(data(ask.edit.markup).includes(`"opy:${id}"`) && data(ask.edit.markup).includes(`"opn:${id}"`));
  const back = await staff.pay(ADMIN, id, 'back');
  assert.ok(back.edit);
  assert.ok(!back.edit.text.includes(STAFF_TEXTS.askPay));
  assert.ok(data(back.edit.markup).includes(`"op:${id}"`) && data(back.edit.markup).includes(`"ox:${id}"`));
  assert.equal(await status(id), 'awaiting_payment');
  assert.equal(edits.length, 0);
  assert.equal(to(CUSTOMER).length, 0);
});

test('pay yes: paid, each dealer gets only its lines, customer told, admin messages redrawn', async () => {
  const id = await placed([[offerA1, 1], [offerB1, 2], [offerA2, 1]]);
  await staff.notifyPlaced(id);
  const adminMsgs = sent.slice();
  const res = await staff.pay(ADMIN, id, 'yes');
  assert.equal(res.edit, undefined);
  const o = (await getOrder(conn, id))!;
  assert.equal(o.status, 'paid');
  assert.equal(o.paidByChatId, ADMIN);
  assert.ok(o.lines.every((l) => l.status === 'sent'));

  const a = to(DEALER_A_CHAT);
  const b = to(DEALER_B_CHAT);
  assert.equal(a.length, 1);
  assert.equal(b.length, 1);
  assert.ok(a[0]!.text.includes('ZZT-001') && a[0]!.text.includes('ZZT-002') && !a[0]!.text.includes('ZZT-003'), a[0]!.text);
  assert.ok(b[0]!.text.includes('ZZT-003') && !b[0]!.text.includes('ZZT-001'), b[0]!.text);
  assert.ok(!a[0]!.text.includes(PHONE) && !a[0]!.text.includes('Абовяна'));
  assert.ok(data(a[0]!.markup).includes(`"da:${id}:${dealerA}"`));

  const dealerRows = (await messageRows(id)).filter((r) => r.role === 'dealer');
  assert.deepEqual(
    dealerRows.map((r) => [Number(r.chat_id), Number(r.message_id), r.dealer_id]),
    [
      [DEALER_A_CHAT, a[0]!.messageId, dealerA],
      [DEALER_B_CHAT, b[0]!.messageId, dealerB],
    ],
  );

  const customer = to(CUSTOMER);
  assert.equal(customer.length, 1);
  assert.ok(customer[0]!.text.startsWith(fill(ORDER_TEXTS.orderPaid.ru, { n: id })), customer[0]!.text);
  assert.ok(customer[0]!.text.includes(SUPPORT));

  for (const m of adminMsgs) {
    const e = edits.filter((x) => x.chatId === m.chatId && x.messageId === m.messageId);
    assert.equal(e.length, 1, `admin message ${m.messageId} redrawn once`);
    assert.ok(e[0]!.text.includes(STAFF_TEXTS.paidMark), e[0]!.text);
    assert.ok(e[0]!.text.includes('ծանուցված է'), e[0]!.text);
    assert.ok(!data(e[0]!.markup).includes(`"op:${id}"`));
    assert.ok(data(e[0]!.markup).includes('"la:'));
  }
});

test('pay yes twice, or by a second admin: already paid, no new dealer or customer messages', async () => {
  const id = await paid([[offerA1, 1]]);
  const count = sent.length;
  assert.equal((await staff.pay(ADMIN, id, 'yes')).callbackText, STAFF_TEXTS.alreadyPaid);
  assert.equal((await staff.pay(ADMIN2, id, 'yes')).callbackText, STAFF_TEXTS.alreadyPaid);
  assert.equal(sent.length, count);
  assert.equal(to(DEALER_A_CHAT).length, 1);
  assert.equal(to(CUSTOMER).length, 1);
});

test('a dealer without a chat: Jora sees "not connected" and answers for it', async () => {
  const id = await paid([[offerC1, 1]]);
  const adminEdit = editsTo(ADMIN).at(-1)!;
  assert.ok(adminEdit.text.includes('⚠️ միացված չէ բոտին'), adminEdit.text);
  const [lineId] = await lineIds(id);
  await staff.answerLine(ADMIN, lineId!, 'accepted');
  assert.equal(await lineStatus(lineId!), 'accepted');
  assert.equal(await status(id), 'confirmed');
});

// --- Rule C at payment ------------------------------------------------------

test('Rule C runs at payment: another paid order of another chat and phone teaches the pattern', async () => {
  const otherCar = await vinCar(OTHER, 'customer');
  await paid([[offerA2, 1, { chatVehicleId: otherCar }]], OTHER, '+37491999999');
  assert.equal(await getPattern(conn, PATTERN), null);

  const car = await vinCar(CUSTOMER, 'customer');
  const id = await placed([[offerA1, 1, { chatVehicleId: car }]]);
  await staff.notifyPlaced(id);
  assert.equal(await getPattern(conn, PATTERN), null, 'not learned at placing');
  await staff.pay(ADMIN, id, 'yes');
  const p = await getPattern(conn, PATTERN);
  assert.deepEqual([p?.source, p?.car.model], ['customers', 'ZZ Runner']);
});

test('Rule C: an order still awaiting payment does not count; its payment teaches the pattern', async () => {
  const otherCar = await vinCar(OTHER, 'customer');
  const other = await placed([[offerA2, 1, { chatVehicleId: otherCar }]], OTHER, '+37491999999');
  await staff.notifyPlaced(other);
  const car = await vinCar(CUSTOMER, 'customer');
  await paid([[offerA1, 1, { chatVehicleId: car }]]);
  assert.equal(await getPattern(conn, PATTERN), null);

  await staff.pay(ADMIN, other, 'yes');
  assert.equal((await getPattern(conn, PATTERN))?.source, 'customers');
});

test('Rule C: the same phone (digits only) in another chat is one customer', async () => {
  const car = await vinCar(CUSTOMER, 'customer');
  await paid([[offerA1, 1, { chatVehicleId: car }]]);
  const otherCar = await vinCar(OTHER, 'customer');
  await paid([[offerA2, 1, { chatVehicleId: otherCar }]], OTHER, PHONE.replace('+', ''));
  assert.equal(await getPattern(conn, PATTERN), null);
});

test('Rule C: another model of the same pattern does not teach it', async () => {
  const car = await vinCar(CUSTOMER, 'customer');
  await paid([[offerA1, 1, { chatVehicleId: car }]]);
  const otherCar = await vinCar(OTHER, 'customer', 'ZZOTHER');
  await paid([[offerA2, 1, { chatVehicleId: otherCar }]], OTHER, '+37491999999');
  assert.equal(await getPattern(conn, PATTERN), null);
});

// --- line answers -----------------------------------------------------------

test('answerLine: dealer B cannot answer a line of dealer A', async () => {
  const id = await paid([[offerA1, 1], [offerB1, 1]]);
  const [lineA] = await lineIds(id);
  assert.equal((await staff.answerLine(DEALER_B_CHAT, lineA!, 'accepted')).callbackText, STAFF_TEXTS.noAccess);
  assert.equal((await staff.answerLine(STRANGER, lineA!, 'accepted')).callbackText, STAFF_TEXTS.noAccess);
  assert.equal(await lineStatus(lineA!), 'sent');
});

test('answerLine accept: line accepted, stock lowered, messages redrawn, admins get a note', async () => {
  const id = await paid([[offerA1, 2], [offerB1, 1]]);
  const [lineA] = await lineIds(id);
  const dealerMsg = to(DEALER_A_CHAT)[0]!;
  edits = [];
  await staff.answerLine(DEALER_A_CHAT, lineA!, 'accepted');
  assert.equal(await lineStatus(lineA!), 'accepted');
  assert.equal(await stock(offerA1), 1);
  assert.equal(await status(id), 'paid');

  const dealerEdit = edits.find((e) => e.messageId === dealerMsg.messageId)!;
  assert.ok(dealerEdit, 'dealer message redrawn');
  assert.ok(dealerEdit.text.includes(STAFF_TEXTS.lineAcceptedMark), dealerEdit.text);
  assert.equal(dealerEdit.markup, undefined, 'no buttons once the dealer answered all its lines');
  assert.equal(editsTo(ADMIN).length, 1);
  assert.equal(editsTo(ADMIN2).length, 1);
  assert.equal(editsTo(DEALER_B_CHAT).length, 1);
  const note = fill(STAFF_TEXTS.lineAnswered, { n: id, p: 1, answer: STAFF_TEXTS.answerInStock });
  assert.ok(to(ADMIN).some((s) => s.text === note), JSON.stringify(to(ADMIN).map((s) => s.text)));
  assert.ok(to(ADMIN2).some((s) => s.text === note));
});

test('answerLine reject: stock 0, customer gets nothing, Jora gets "still in stock" / "cancel line"', async () => {
  const id = await paid([[offerA1, 1], [offerB1, 1]]);
  const [lineA] = await lineIds(id);
  const customerBefore = to(CUSTOMER).length;
  await staff.answerLine(DEALER_A_CHAT, lineA!, 'rejected');
  assert.equal(await lineStatus(lineA!), 'rejected');
  assert.equal(await stock(offerA1), 0);
  assert.equal(to(CUSTOMER).length, customerBefore);
  const adminEdit = editsTo(ADMIN).at(-1)!;
  assert.ok(data(adminEdit.markup).includes(`"lx:${lineA}"`), data(adminEdit.markup));
  assert.ok(data(adminEdit.markup).includes(STAFF_TEXTS.stillInStock));

  // The same line again: nothing changes.
  const count = sent.length;
  const editCount = edits.length;
  assert.equal((await staff.answerLine(DEALER_A_CHAT, lineA!, 'accepted')).callbackText, STAFF_TEXTS.lineAlreadyRejected);
  assert.equal((await staff.answerLine(DEALER_A_CHAT, lineA!, 'rejected')).callbackText, STAFF_TEXTS.lineAlreadyRejected);
  assert.equal(await lineStatus(lineA!), 'rejected');
  assert.equal(sent.length, count);
  assert.equal(edits.length, editCount);
});

test('an admin accepts a rejected line ("still in stock"): accepted, stock stays >= 0', async () => {
  const id = await paid([[offerA1, 2]]);
  const [lineA] = await lineIds(id);
  await staff.answerLine(DEALER_A_CHAT, lineA!, 'rejected');
  assert.equal((await staff.answerLine(DEALER_A_CHAT, lineA!, 'accepted')).callbackText, STAFF_TEXTS.lineAlreadyRejected);
  await staff.answerLine(ADMIN, lineA!, 'accepted');
  assert.equal(await lineStatus(lineA!), 'accepted');
  assert.equal(await stock(offerA1), 0);
  assert.equal(await status(id), 'confirmed');
});

test('acceptDealer accepts only that dealer\'s sent lines; the last answer confirms once', async () => {
  const id = await paid([[offerA1, 1], [offerB1, 1], [offerA2, 1]]);
  const [a1, b1, a2] = await lineIds(id);
  assert.equal((await staff.acceptDealer(DEALER_B_CHAT, id, dealerA)).callbackText, STAFF_TEXTS.noAccess);
  await staff.acceptDealer(DEALER_A_CHAT, id, dealerA);
  assert.deepEqual(
    [await lineStatus(a1!), await lineStatus(b1!), await lineStatus(a2!)],
    ['accepted', 'sent', 'accepted'],
  );
  assert.equal(await status(id), 'paid');
  assert.ok(to(ADMIN).some((s) => s.text === fill(STAFF_TEXTS.lineAnswered, { n: id, p: '1, 3', answer: STAFF_TEXTS.answerInStock })));

  // Dealer B and Jora answer the last line one after the other.
  await staff.answerLine(DEALER_B_CHAT, b1!, 'accepted');
  const second = await staff.acceptDealer(ADMIN, id, dealerB);
  assert.equal(second.callbackText, STAFF_TEXTS.allAnswered);
  assert.equal(await status(id), 'confirmed');
  const confirmed = to(CUSTOMER).filter((s) => s.text.startsWith(fill(ORDER_TEXTS.orderConfirmed.ru, { n: id, parts: '3 детали' })));
  assert.equal(confirmed.length, 1);
  assert.ok(confirmed[0]!.text.includes(SUPPORT));
});

// --- line cancel ------------------------------------------------------------

test('cancelLine: admin only, only a rejected line; all lines cancelled -> order cancelled', async () => {
  const id = await paid([[offerA1, 1]]);
  const [lineA] = await lineIds(id);
  const dealerMsg = to(DEALER_A_CHAT)[0]!;
  assert.equal((await staff.cancelLine(DEALER_A_CHAT, lineA!)).callbackText, STAFF_TEXTS.noAccess);
  assert.equal((await staff.cancelLine(ADMIN, lineA!)).callbackText, STAFF_TEXTS.cancelOnlyRejected);
  assert.equal(await lineStatus(lineA!), 'sent');

  await staff.answerLine(DEALER_A_CHAT, lineA!, 'rejected');
  edits = [];
  await staff.cancelLine(ADMIN, lineA!);
  assert.equal(await lineStatus(lineA!), 'cancelled');
  assert.equal(await status(id), 'cancelled');
  const dealerEdit = edits.find((e) => e.messageId === dealerMsg.messageId)!;
  assert.ok(dealerEdit.text.includes('🚫'), dealerEdit.text);
  const cancelled = to(CUSTOMER).filter((s) => s.text.startsWith(fill(ORDER_TEXTS.orderCancelled.ru, { n: id })));
  assert.equal(cancelled.length, 1);
  assert.equal((await staff.cancelLine(ADMIN, lineA!)).callbackText, STAFF_TEXTS.lineAlreadyCancelled);
});

test('cancelling the last rejected line of an order with an accepted line confirms it', async () => {
  const id = await paid([[offerA1, 1], [offerB1, 1]]);
  const [a1, b1] = await lineIds(id);
  await staff.answerLine(DEALER_A_CHAT, a1!, 'accepted');
  await staff.answerLine(DEALER_B_CHAT, b1!, 'rejected');
  await staff.cancelLine(ADMIN, b1!);
  assert.equal(await status(id), 'confirmed');
  // Only the accepted line counts: "1 деталь".
  const text = fill(ORDER_TEXTS.orderConfirmed.ru, { n: id, parts: '1 деталь' });
  assert.equal(to(CUSTOMER).filter((s) => s.text.startsWith(text)).length, 1);
  assert.ok(text.includes('1 деталь.'), text);
});

test('the confirmed notice counts pieces, not lines', async () => {
  const id = await paid([[offerA1, 2]]);
  const [a1] = await lineIds(id);
  await staff.answerLine(DEALER_A_CHAT, a1!, 'accepted');
  assert.ok(to(CUSTOMER).some((s) => s.text.startsWith(fill(ORDER_TEXTS.orderConfirmed.ru, { n: id, parts: '2 детали' }))));
});

// --- old buttons ------------------------------------------------------------

test('answerOld on a migrated one-line sent order: line accepted, pressed suffix returned', async () => {
  const id = await placed([[offerA1, 1]]);
  // As migration 012 leaves an old sent order: header cancelled, line sent, no order_messages.
  await conn.query("UPDATE orders SET status = 'cancelled' WHERE id = ?", [id]);
  await conn.query("UPDATE order_lines SET status = 'sent' WHERE order_id = ?", [id]);
  const [lineA] = await lineIds(id);
  assert.equal((await staff.answerOld(DEALER_B_CHAT, id, 'accepted')).callbackText, STAFF_TEXTS.noAccess);
  const res = await staff.answerOld(DEALER_A_CHAT, id, 'accepted');
  assert.equal(res.pressedSuffix, STAFF_TEXTS.acceptedSuffix);
  assert.equal(await lineStatus(lineA!), 'accepted');
  assert.equal(await stock(offerA1), 2);
  assert.equal(edits.length, 0);
  assert.equal(to(CUSTOMER).length, 0);
  const again = await staff.answerOld(ADMIN, id, 'rejected');
  assert.equal(again.pressedSuffix, undefined);
  assert.equal(again.callbackText, STAFF_TEXTS.alreadyAccepted);
});

test('answerOld reject by a dealer answers only its own sent lines', async () => {
  const id = await paid([[offerA1, 1], [offerB1, 1]]);
  const [a1, b1] = await lineIds(id);
  const res = await staff.answerOld(DEALER_A_CHAT, id, 'rejected');
  assert.equal(res.pressedSuffix, STAFF_TEXTS.rejectedSuffix);
  assert.deepEqual([await lineStatus(a1!), await lineStatus(b1!)], ['rejected', 'sent']);
});

// --- admin cancel -----------------------------------------------------------

test('adminCancel: before payment cancels and tells the customer; after payment refused', async () => {
  const id = await placed([[offerA1, 1]]);
  await staff.notifyPlaced(id);
  assert.equal((await staff.adminCancel(DEALER_A_CHAT, id)).callbackText, STAFF_TEXTS.noAccess);
  await staff.adminCancel(ADMIN, id);
  assert.equal(await status(id), 'cancelled');
  assert.deepEqual(
    to(CUSTOMER).map((s) => s.text),
    [fill(ORDER_TEXTS.orderCancelled.ru, { n: id })],
  );
  assert.ok(editsTo(ADMIN).at(-1)!.text.includes(STAFF_TEXTS.cancelledMark));
  assert.equal((await staff.adminCancel(ADMIN, id)).callbackText, STAFF_TEXTS.alreadyCancelled);
  assert.equal((await staff.pay(ADMIN, id, 'yes')).callbackText, STAFF_TEXTS.alreadyCancelled);

  const paidId = await paid([[offerA2, 1]]);
  assert.equal((await staff.adminCancel(ADMIN, paidId)).callbackText, STAFF_TEXTS.alreadyPaid);
  assert.equal(await status(paidId), 'paid');
});

// --- car confirm ------------------------------------------------------------

test('confirmCar saves the pattern as admin and removes the button', async () => {
  const car = await vinCar(CUSTOMER, 'customer');
  const id = await placed([[offerA1, 1, { chatVehicleId: car }]]);
  await staff.notifyPlaced(id);
  assert.ok(data(to(ADMIN)[0]!.markup).includes(`"vc:${id}:${car}"`), data(to(ADMIN)[0]!.markup));
  assert.equal((await staff.confirmCar(DEALER_A_CHAT, id, car)).callbackText, STAFF_TEXTS.noAccess);
  assert.equal((await staff.confirmCar(ADMIN, 999_999_999, car)).callbackText, STAFF_TEXTS.notActive);
  assert.equal((await staff.confirmCar(ADMIN, id, car)).callbackText, STAFF_TEXTS.carConfirmed);
  const p = await getPattern(conn, PATTERN);
  assert.deepEqual([p?.source, p?.car.make, p?.car.model, p?.car.year], ['admin', 'ZZMAKE', 'ZZ Runner', 2012]);
  assert.ok(!data(editsTo(ADMIN).at(-1)!.markup).includes('"vc:'));
});

test('confirmCar old form (order, null) uses the order\'s only VIN car; a foreign car is refused', async () => {
  const car = await vinCar(CUSTOMER, 'customer');
  const id = await placed([[offerA1, 1, { chatVehicleId: car }], [offerA2, 1, { chatVehicleId: car }]]);
  const foreign = await vinCar(OTHER, 'customer');
  assert.equal((await staff.confirmCar(ADMIN, id, foreign)).callbackText, STAFF_TEXTS.notActive);
  assert.equal(await getPattern(conn, PATTERN), null);
  assert.equal((await staff.confirmCar(ADMIN, id, null)).callbackText, STAFF_TEXTS.carConfirmed);
  assert.equal((await getPattern(conn, PATTERN))?.source, 'admin');
});

test('no car button when a vPIC pattern is known', async () => {
  const car = await vinCar(CUSTOMER, 'customer');
  await savePattern(conn, PATTERN, { make: 'ZZMAKE', model: 'X', year: 2012, engine: null, chassis: null, fuel: null, body: null }, 'vpic', clock);
  const id = await placed([[offerA1, 1, { chatVehicleId: car }]]);
  await staff.notifyPlaced(id);
  assert.ok(!data(to(ADMIN)[0]!.markup).includes('"vc:'));
});

// --- reminders --------------------------------------------------------------

test('sendReminders: 31 minutes after payment, one reminder per unanswered dealer, never twice', async () => {
  const id = await paid([[offerA1, 1], [offerB1, 1], [offerA2, 1]]);
  const [, b1] = await lineIds(id);
  await staff.answerLine(DEALER_B_CHAT, b1!, 'accepted');
  const reminders = () => to(ADMIN).filter((s) => s.text.startsWith('⏰') && s.text.includes(`№${id}`));

  clock = new Date(T0.getTime() + 29 * 60_000);
  await staff.sendReminders();
  assert.equal(reminders().length, 0);

  clock = new Date(T0.getTime() + 31 * 60_000);
  await staff.sendReminders();
  assert.deepEqual(
    reminders().map((s) => s.text),
    [fill(STAFF_TEXTS.reminder, { n: id, dealer: 'ZZ_A' })],
  );
  assert.equal(to(ADMIN2).filter((s) => s.text.startsWith('⏰') && s.text.includes(`№${id}`)).length, 1);
  await staff.sendReminders();
  assert.equal(reminders().length, 1);
});

test('sendReminders waits while no admin chat is connected', async () => {
  const id = await paid([[offerA1, 1]]);
  await conn.query('DELETE FROM admins');
  clock = new Date(T0.getTime() + 31 * 60_000);
  await staff.sendReminders();
  await conn.query('INSERT INTO admins (telegram_chat_id, created_at) VALUES (?, ?)', [ADMIN, T0]);
  await staff.sendReminders();
  assert.equal(to(ADMIN).filter((s) => s.text === fill(STAFF_TEXTS.reminder, { n: id, dealer: 'ZZ_A' })).length, 1);
});

// --- failures ---------------------------------------------------------------

test('a failing edit (message deleted) is logged and the rest still happens', async () => {
  const id = await placed([[offerA1, 1]]);
  await staff.notifyPlaced(id);
  failEdits.add(to(ADMIN)[0]!.messageId);
  await staff.pay(ADMIN, id, 'yes');
  assert.equal(await status(id), 'paid');
  assert.equal(to(DEALER_A_CHAT).length, 1);
  assert.equal(to(CUSTOMER).length, 1);
  assert.equal(editsTo(ADMIN2).length, 1);
  assert.ok(errors.length >= 1, 'the failed edit is logged');
});

test('a failing dealer send: Jora sees "could not send"', async () => {
  const id = await placed([[offerA1, 1]]);
  await staff.notifyPlaced(id);
  // The dealer chat is broken: this sender throws for it.
  let nextId = 9000;
  staff = createStaff({
    db: conn,
    tx: (fn) => fn(conn),
    sender: {
      send: async (chatId, text, markup) => {
        if (chatId === DEALER_A_CHAT) throw new Error('Forbidden: bot was blocked by the user');
        sent.push({ chatId, messageId: ++nextId, text, markup });
        return nextId;
      },
      edit: async (chatId, messageId, text, markup) => void edits.push({ chatId, messageId, text, markup }),
      sendCard: async () => {},
    },
    now: () => clock,
    defaultMarkupPercent: MARKUP,
    adminLinkSecret: null,
    supportPhone: null,
  });
  await staff.pay(ADMIN, id, 'yes');
  assert.ok(editsTo(ADMIN).at(-1)!.text.includes('⚠️ չհաջողվեց ուղարկել'), editsTo(ADMIN).at(-1)!.text);
  assert.equal((await messageRows(id)).filter((r) => r.role === 'dealer').length, 0);
  assert.equal(to(CUSTOMER).length, 1);
});

// --- linking ----------------------------------------------------------------

test('linkFromStart connects an admin with the secret and a dealer with its token', async () => {
  assert.equal(await staff.linkFromStart(-999130, 'admin_wrong'), null);
  assert.equal(await staff.linkFromStart(-999130, 'admin_zzSecret42'), STAFF_TEXTS.adminLinked);
  const [rows] = await conn.query<RowDataPacket[]>('SELECT 1 FROM admins WHERE telegram_chat_id = -999130');
  assert.equal(rows.length, 1);

  await conn.query("UPDATE dealers SET link_token = 'zzTok123' WHERE id = ?", [dealerC]);
  assert.equal(await staff.linkFromStart(-999131, 'dealer_zz-bad'), null);
  assert.equal(await staff.linkFromStart(-999131, 'dealer_zzTok123'), fill(STAFF_TEXTS.dealerLinked, { name: 'ZZ_C name' }));
  assert.equal(await staff.linkFromStart(-999132, 'dealer_zzTok123'), null);
  assert.equal(await staff.linkFromStart(-999131, 'hello'), null);
});
