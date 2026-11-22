// Checkout against the local MySQL from .env (rolled-back transaction per
// test) with a fake Telegram sender and a stub staff notifier.
import { after, afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import type { PoolConnection, ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { formatAmd } from '../src/bot/format.ts';
import { TEXTS } from '../src/bot/texts.ts';
import { insertCartItem, listCart, setCartQty, type LineSearch } from '../src/cart/cart-store.ts';
import { mainKeyboard } from '../src/cart/messages.ts';
import { createCartService, type CartService } from '../src/cart/service.ts';
import { pool } from '../src/db.ts';
import { createCheckout, MAX_PLACED_ORDERS_PER_DAY, type Checkout } from '../src/orders/checkout.ts';
import { fill, ORDER_TEXTS, shownLines, summaryKey, type Markup } from '../src/orders/messages.ts';
import { getActiveDraft, getCustomer, getOrder, saveCustomer } from '../src/orders/order-store.ts';
import type { ChatInfo } from '../src/orders/types.ts';

const CUSTOMER = -999001;
const T0 = new Date('2026-11-20T10:00:00Z');
const MARKUP = 15;
const SUPPORT = '+374 10 123456';
const SAVED = { phone: '+37491123456', address: 'Ереван, Абовяна 1' };

const chat: ChatInfo = { chatId: CUSTOMER, lang: 'ru', name: 'Armen', username: 'armen_p' };

interface Sent {
  chatId: number;
  text: string;
  markup: Markup;
}

let conn: PoolConnection;
let dealerA: number;
let offerA: number; // ZZT-001, stock 3, 800 + 5% = 840
let offerB: number; // ZZT-002, stock 5, 1000 + 5% = 1050
let sent: Sent[];
let placed: number[];
let cart: CartService;
let checkout: Checkout;
let supportPhone: string | null;

async function insert(sql: string, params: unknown[]): Promise<number> {
  const [res] = await conn.query<ResultSetHeader>(sql, params);
  return res.insertId;
}

async function product(code: string, description: string): Promise<number> {
  return insert('INSERT INTO products (brand, code_norm, code_raw, description) VALUES (?, ?, ?, ?)', [
    'ZZTEST',
    code.replace('-', ''),
    code,
    description,
  ]);
}

const offer = (product: number, price: number, qty: number) =>
  insert('INSERT INTO offers (dealer_id, product_id, qty, price_amd, synced_at) VALUES (?, ?, ?, ?, NOW())', [
    dealerA,
    product,
    qty,
    price,
  ]);

const NO_SEARCH: LineSearch = {
  searchLogId: null,
  searchedCode: null,
  matchKind: 'exact',
  customerTitle: null,
  chatVehicleId: null,
  carText: null,
};

/** A cart line of the customer with the given quantity; returns its id. */
async function addLine(offerId: number, qty: number, search: Partial<LineSearch> = {}): Promise<number> {
  const id = await insertCartItem(conn, CUSTOMER, offerId, { ...NO_SEARCH, ...search }, T0);
  if (qty !== 1) await setCartQty(conn, CUSTOMER, id, qty, T0);
  return id;
}

function build(): void {
  const sender = {
    send: async (chatId: number, text: string, markup?: Markup) => {
      sent.push({ chatId, text, markup });
      return 100 + sent.length;
    },
    edit: async () => {},
    sendCard: async () => {},
  };
  cart = createCartService({ db: conn, sender, now: () => T0, defaultMarkupPercent: MARKUP });
  checkout = createCheckout(
    {
      db: conn,
      tx: (fn) => fn(conn),
      sender,
      now: () => T0,
      defaultMarkupPercent: MARKUP,
      adminLinkSecret: null,
      supportPhone,
    },
    cart,
    { notifyPlaced: async (id) => void placed.push(id) },
  );
}

beforeEach(async () => {
  conn = await pool.getConnection();
  await conn.beginTransaction();
  dealerA = await insert('INSERT INTO dealers (code, name, markup_percent) VALUES (?, ?, ?)', ['ZZ_A', 'ZZ_A', 5]);
  offerA = await offer(await product('ZZT-001', 'Колодки'), 800, 3);
  offerB = await offer(await product('ZZT-002', 'Втулка'), 1000, 5);
  sent = [];
  placed = [];
  supportPhone = SUPPORT;
  build();
});

afterEach(async () => {
  await conn.rollback();
  conn.release();
});

after(async () => {
  await pool.end();
});

const last = () => sent.at(-1)!;
const data = (m: Markup) => JSON.stringify(m ?? null);
const draft = () => getActiveDraft(conn, CUSTOMER, T0);
const cartItems = () => listCart(conn, CUSTOMER, T0);

/** The Confirm key on the last sent summary. */
function confirmKey(): string {
  const m = /"callback_data":"o:\d+:ok:([0-9a-f]+)"/.exec(data(last().markup));
  assert.ok(m, `no Confirm button in ${data(last().markup)}`);
  return m[1]!;
}

async function orderLines(orderId: number): Promise<RowDataPacket[]> {
  const [rows] = await conn.query<RowDataPacket[]>('SELECT * FROM order_lines WHERE order_id = ? ORDER BY position', [orderId]);
  return rows;
}

/** A known customer with two lines in the cart at the summary. */
async function atSummary(): Promise<{ orderId: number; key: string; lineA: number; lineB: number }> {
  await saveCustomer(conn, CUSTOMER, SAVED.phone, SAVED.address, T0);
  const lineA = await addLine(offerA, 2);
  const lineB = await addLine(offerB, 1);
  assert.equal(await checkout.start(chat, 'ru'), undefined);
  const d = await draft();
  assert.ok(d);
  return { orderId: d.id, key: confirmKey(), lineA, lineB };
}

/** Placed order headers of the customer (lines do not matter for the daily limit). */
async function placedOrders(n: number, at: Date): Promise<void> {
  for (let i = 0; i < n; i++) {
    await insert(
      `INSERT INTO orders (telegram_chat_id, lang, status, phone, address, last_activity_at, created_at, placed_at)
       VALUES (?, 'ru', 'awaiting_payment', ?, ?, ?, ?, ?)`,
      [CUSTOMER, SAVED.phone, SAVED.address, at, at, at],
    );
  }
}

test('placed orders older than 24 h do not count for the daily limit', async () => {
  await addLine(offerA, 1);
  await placedOrders(MAX_PLACED_ORDERS_PER_DAY, new Date(T0.getTime() - 25 * 60 * 60_000));
  assert.equal(await checkout.start(chat, 'ru'), undefined);
  assert.ok(await draft());
});

// --- start ---------------------------------------------------------------------

test('start with an empty cart: cartEmpty toast, no draft, no message', async () => {
  assert.equal(await checkout.start(chat, 'ru'), TEXTS.cartEmpty.ru);
  assert.equal(await draft(), null);
  assert.equal(sent.length, 0);
});

test('start with only unavailable lines: noMoreStock toast, no draft', async () => {
  await addLine(offerA, 1);
  await conn.query('UPDATE offers SET qty = 0 WHERE id = ?', [offerA]);
  assert.equal(await checkout.start(chat, 'ru'), TEXTS.noMoreStock.ru);
  assert.equal(await draft(), null);
  assert.equal(sent.length, 0);
});

test(`start after ${MAX_PLACED_ORDERS_PER_DAY} placed orders in 24 h: dailyLimit, no draft`, async () => {
  await addLine(offerA, 1);
  await placedOrders(MAX_PLACED_ORDERS_PER_DAY, new Date(T0.getTime() - 23 * 60 * 60_000));
  assert.equal(await checkout.start(chat, 'ru'), ORDER_TEXTS.dailyLimit.ru);
  assert.equal(await draft(), null);
  assert.equal(sent.length, 0);
});

test('known customer: start shows the summary at once and stores what it shows', async () => {
  await saveCustomer(conn, CUSTOMER, SAVED.phone, SAVED.address, T0);
  const lineA = await addLine(offerA, 2);
  const lineB = await addLine(offerB, 1);
  assert.equal(await checkout.start(chat, 'ru'), undefined);
  const d = await draft();
  assert.equal(d?.status, 'confirm');
  assert.deepEqual(d?.summaryShown, [
    { cartItemId: lineA, offerId: offerA, qty: 2, customerPriceAmd: 840 },
    { cartItemId: lineB, offerId: offerB, qty: 1, customerPriceAmd: 1050 },
  ]);
  assert.equal(sent.length, 1);
  const text = last().text;
  assert.ok(text.startsWith(ORDER_TEXTS.summaryTitle.ru), text);
  assert.ok(text.includes(`2 × ${formatAmd(840)} = ${formatAmd(1680)}`), text);
  assert.ok(text.includes(SAVED.phone) && text.includes(SAVED.address), text);
  assert.ok(text.includes(ORDER_TEXTS.paymentNote.ru), text);
  assert.equal(confirmKey(), summaryKey(d!, d!.summaryShown!));
  assert.ok(data(last().markup).includes(`o:${d!.id}:ed`) && data(last().markup).includes(`o:${d!.id}:x`));
});

test('start cancels an older draft of the chat', async () => {
  await saveCustomer(conn, CUSTOMER, SAVED.phone, SAVED.address, T0);
  await addLine(offerA, 1);
  await checkout.start(chat, 'ru');
  const first = (await draft())!.id;
  await checkout.start(chat, 'ru');
  const second = (await draft())!.id;
  assert.notEqual(first, second);
  assert.equal((await getOrder(conn, first))?.status, 'cancelled');
});

test('new customer: contact, then address, then summary; customers row only at placing', async () => {
  await addLine(offerA, 1);
  assert.equal(await checkout.start(chat, 'ru'), undefined);
  assert.equal(last().text, ORDER_TEXTS.askContact.ru);
  assert.ok(data(last().markup).includes('request_contact'));
  assert.equal((await draft())?.status, 'contact');

  assert.equal(await checkout.handleMessage(chat, { kind: 'contact', phone: '+37491000111' }), true);
  assert.equal(sent.at(-2)!.text, fill(ORDER_TEXTS.phoneSaved.ru, { phone: '+37491000111' }));
  assert.deepEqual(sent.at(-2)!.markup, mainKeyboard('ru', 1));
  assert.equal(last().text, ORDER_TEXTS.askAddress.ru);

  assert.equal(await checkout.handleMessage(chat, { kind: 'text', text: 'Гюмри, Ленина 5' }), true);
  const d = await draft();
  assert.equal(d?.status, 'confirm');
  assert.equal(d?.phone, '+37491000111');
  assert.equal(d?.address, 'Гюмри, Ленина 5');
  assert.ok(last().text.startsWith(ORDER_TEXTS.summaryTitle.ru));
  assert.deepEqual(d?.summaryShown?.map((l) => l.offerId), [offerA]);
  assert.equal(await getCustomer(conn, CUSTOMER), null);

  assert.equal(await checkout.handleButton(chat, d!.id, 'ok', confirmKey()), undefined);
  assert.deepEqual(await getCustomer(conn, CUSTOMER), { phone: '+37491000111', address: 'Гюмри, Ленина 5' });
});

// --- confirm -------------------------------------------------------------------

test('Confirm with the right key places the order at the shown prices', async () => {
  const logId = await insert(
    "INSERT INTO search_log (telegram_chat_id, source, query, code_norm, brand, results_count) VALUES (?, 'direct', ?, ?, NULL, 1)",
    [CUSTOMER, 'zz 330', 'ZZ330'],
  );
  await saveCustomer(conn, CUSTOMER, SAVED.phone, SAVED.address, T0);
  await addLine(offerA, 2, { searchLogId: logId, searchedCode: 'zz 330', matchKind: 'analog', customerTitle: 'Колодки задние', carText: 'опель астра' });
  await addLine(offerB, 1);
  await checkout.start(chat, 'ru');
  const orderId = (await draft())!.id;

  assert.equal(await checkout.handleButton(chat, orderId, 'ok', confirmKey()), undefined);

  const order = await getOrder(conn, orderId);
  assert.equal(order?.status, 'awaiting_payment');
  assert.deepEqual(order?.placedAt, T0);
  assert.equal(order?.customerName, 'Armen');
  assert.equal(order?.customerUsername, 'armen_p');
  const lines = await orderLines(orderId);
  assert.equal(lines.length, 2);
  assert.deepEqual(
    lines.map((l) => [l.position, l.offer_id, l.qty, l.customer_price_amd, l.dealer_price_amd, l.status]),
    [
      [1, offerA, 2, 840, 800, 'pending'],
      [2, offerB, 1, 1050, 1000, 'pending'],
    ],
  );
  // The cart item's search data goes into the order line unchanged.
  assert.deepEqual(
    [lines[0]!.search_log_id, lines[0]!.searched_code, lines[0]!.match_kind, lines[0]!.customer_title, lines[0]!.car_text],
    [logId, 'zz 330', 'analog', 'Колодки задние', 'опель астра'],
  );
  assert.deepEqual(await cartItems(), []);
  assert.equal(await draft(), null);

  const total = formatAmd(2 * 840 + 1050);
  assert.equal(last().text, `${fill(ORDER_TEXTS.orderPlaced.ru, { n: orderId, total })}\n\n${fill(ORDER_TEXTS.supportLine.ru, { phone: SUPPORT })}`);
  assert.deepEqual(last().markup, mainKeyboard('ru', 0), 'the cart button shows no count');
  assert.deepEqual(placed, [orderId]);
});

test('Confirm without a support phone: no support line', async () => {
  supportPhone = null;
  build();
  const { orderId, key } = await atSummary();
  await checkout.handleButton(chat, orderId, 'ok', key);
  assert.equal(last().text, fill(ORDER_TEXTS.orderPlaced.ru, { n: orderId, total: formatAmd(2 * 840 + 1050) }));
});

test('Confirm twice: the second press is stale and places nothing more', async () => {
  const { orderId, key } = await atSummary();
  await checkout.handleButton(chat, orderId, 'ok', key);
  assert.equal(await checkout.handleButton(chat, orderId, 'ok', key), ORDER_TEXTS.stale.ru);
  assert.equal((await orderLines(orderId)).length, 2);
  assert.deepEqual(placed, [orderId]);
});

test('Confirm on an older summary message: oldSummary, nothing placed', async () => {
  const { orderId } = await atSummary();
  const count = sent.length;
  assert.equal(await checkout.handleButton(chat, orderId, 'ok', 'deadbeef'), ORDER_TEXTS.oldSummary.ru);
  assert.equal((await getOrder(conn, orderId))?.status, 'confirm');
  assert.equal(sent.length, count);
  assert.deepEqual(placed, []);
});

test('Confirm after a cart change: oldSummary, nothing placed, a new summary is sent', async () => {
  const { orderId, key, lineA } = await atSummary();
  await cart.press(chat, 'ru', lineA, 'm'); // 2 -> 1
  assert.equal(await checkout.handleButton(chat, orderId, 'ok', key), ORDER_TEXTS.oldSummary.ru);
  assert.equal((await getOrder(conn, orderId))?.status, 'confirm');
  assert.equal((await orderLines(orderId)).length, 0);
  assert.deepEqual(placed, []);
  // The new summary shows the cart as it is now and can be confirmed.
  assert.ok(last().text.startsWith(ORDER_TEXTS.summaryTitle.ru));
  assert.ok(last().text.includes(`1 × ${formatAmd(840)}`), last().text);
  assert.notEqual(confirmKey(), key);
  await checkout.handleButton(chat, orderId, 'ok', confirmKey());
  assert.equal((await getOrder(conn, orderId))?.status, 'awaiting_payment');
});

test('Confirm after a line was added to the cart: oldSummary, nothing placed', async () => {
  const { orderId, key } = await atSummary();
  const offerC = await offer(await product('ZZT-003', 'Фильтр'), 500, 5);
  await addLine(offerC, 1);
  assert.equal(await checkout.handleButton(chat, orderId, 'ok', key), ORDER_TEXTS.oldSummary.ru);
  assert.equal((await orderLines(orderId)).length, 0);
  assert.deepEqual(placed, []);
});

test('price changed after the summary: new summary with priceOrStockChanged, nothing placed', async () => {
  const { orderId, key, lineA, lineB } = await atSummary();
  await conn.query('UPDATE offers SET price_amd = 900 WHERE id = ?', [offerA]); // 900 + 5% = 950
  assert.equal(await checkout.handleButton(chat, orderId, 'ok', key), undefined);
  assert.equal((await orderLines(orderId)).length, 0);
  assert.deepEqual(placed, []);
  assert.ok(last().text.startsWith(`${ORDER_TEXTS.priceOrStockChanged.ru}\n\n${ORDER_TEXTS.summaryTitle.ru}`), last().text);
  assert.ok(last().text.includes(`2 × ${formatAmd(950)}`), last().text);
  assert.deepEqual((await draft())?.summaryShown, [
    { cartItemId: lineA, offerId: offerA, qty: 2, customerPriceAmd: 950 },
    { cartItemId: lineB, offerId: offerB, qty: 1, customerPriceAmd: 1050 },
  ]);
  // The new summary places at the new price.
  await checkout.handleButton(chat, orderId, 'ok', confirmKey());
  assert.deepEqual((await orderLines(orderId)).map((l) => l.customer_price_amd), [950, 1050]);
});

test('stock fell below the line qty: cart qty lowered, new summary, nothing placed', async () => {
  const { orderId, key, lineA } = await atSummary();
  await conn.query('UPDATE offers SET qty = 1 WHERE id = ?', [offerA]);
  assert.equal(await checkout.handleButton(chat, orderId, 'ok', key), undefined);
  assert.equal((await orderLines(orderId)).length, 0);
  assert.equal((await cartItems()).find((i) => i.id === lineA)?.qty, 1);
  assert.ok(last().text.startsWith(ORDER_TEXTS.priceOrStockChanged.ru));
  assert.ok(last().text.includes(`1 × ${formatAmd(840)}`), last().text);
});

test('one offer in two lines: their sum is checked against the stock', async () => {
  await saveCustomer(conn, CUSTOMER, SAVED.phone, SAVED.address, T0);
  const first = await addLine(offerA, 2, { carText: 'машина один' });
  const second = await addLine(offerA, 1, { carText: 'машина два' });
  await checkout.start(chat, 'ru');
  const orderId = (await draft())!.id;
  const key = confirmKey();
  await conn.query('UPDATE offers SET qty = 2 WHERE id = ?', [offerA]); // 3 in the cart
  assert.equal(await checkout.handleButton(chat, orderId, 'ok', key), undefined);
  assert.equal((await orderLines(orderId)).length, 0);
  // The first line keeps its 2; the second has nothing left and is removed.
  assert.deepEqual((await cartItems()).map((i) => [i.id, i.qty]), [[first, 2]]);
  assert.ok(!(await cartItems()).some((i) => i.id === second));
  assert.ok(last().text.startsWith(ORDER_TEXTS.priceOrStockChanged.ru));
});

test('offer gone: the line stays in the cart as unavailable and is left out of the order', async () => {
  const { orderId, key, lineA, lineB } = await atSummary();
  await conn.query('UPDATE offers SET qty = 0 WHERE id = ?', [offerA]);
  assert.equal(await checkout.handleButton(chat, orderId, 'ok', key), undefined);
  assert.equal((await orderLines(orderId)).length, 0);
  assert.deepEqual((await cartItems()).map((i) => i.id), [lineA, lineB]);
  assert.ok(last().text.startsWith(ORDER_TEXTS.priceOrStockChanged.ru));
  assert.ok(last().text.includes(TEXTS.notAvailable.ru), last().text);
  assert.deepEqual((await draft())?.summaryShown?.map((l) => l.cartItemId), [lineB]);

  await checkout.handleButton(chat, orderId, 'ok', confirmKey());
  const lines = await orderLines(orderId);
  assert.deepEqual(lines.map((l) => [l.position, l.offer_id]), [[1, offerB]]);
  assert.equal(last().text.split('\n')[0], fill(ORDER_TEXTS.orderPlaced.ru, { n: orderId, total: formatAmd(1050) }));
  assert.deepEqual(await cartItems(), []);
});

test('every offer gone: draft cancelled, the cart is shown with unavailable lines', async () => {
  const { orderId, key } = await atSummary();
  await conn.query('UPDATE offers SET qty = 0 WHERE id IN (?, ?)', [offerA, offerB]);
  assert.equal(await checkout.handleButton(chat, orderId, 'ok', key), undefined);
  assert.equal(await draft(), null);
  assert.equal((await getOrder(conn, orderId))?.status, 'cancelled');
  assert.ok(last().text.startsWith(ORDER_TEXTS.priceOrStockChanged.ru));
  assert.ok(last().text.includes(TEXTS.cartTitle.ru), last().text);
  assert.ok(!data(last().markup).includes(':go'), 'no checkout button without available lines');
  assert.equal((await cartItems()).length, 2);
  assert.deepEqual(placed, []);
});

test('Confirm when the daily limit was reached meanwhile: dailyLimit, nothing placed', async () => {
  const { orderId, key } = await atSummary();
  await placedOrders(MAX_PLACED_ORDERS_PER_DAY, T0);
  assert.equal(await checkout.handleButton(chat, orderId, 'ok', key), ORDER_TEXTS.dailyLimit.ru);
  assert.equal((await orderLines(orderId)).length, 0);
  assert.deepEqual(placed, []);
});

// --- other buttons and messages ---------------------------------------------------

test('old single-order draft buttons q1 / eq are stale', async () => {
  const { orderId } = await atSummary();
  const count = sent.length;
  assert.equal(await checkout.handleButton(chat, orderId, 'q1', undefined), ORDER_TEXTS.stale.ru);
  assert.equal(await checkout.handleButton(chat, orderId, 'eq', undefined), ORDER_TEXTS.stale.ru);
  assert.equal(sent.length, count);
  assert.equal((await draft())?.status, 'confirm');
});

test('a button of another order is stale', async () => {
  const { orderId } = await atSummary();
  assert.equal(await checkout.handleButton(chat, orderId + 1000, 'ok', 'x'), ORDER_TEXTS.stale.ru);
});

test('Edit -> phone asks the phone again and leads back to the summary', async () => {
  const { orderId } = await atSummary();
  assert.equal(await checkout.handleButton(chat, orderId, 'ed'), undefined);
  assert.equal(last().text, ORDER_TEXTS.editMenu.ru);
  assert.equal(await checkout.handleButton(chat, orderId, 'ep'), undefined);
  assert.equal(last().text, ORDER_TEXTS.askContact.ru);
  await checkout.handleMessage(chat, { kind: 'text', text: '091 22 33 44' });
  const d = await draft();
  assert.equal(d?.phone, '091223344');
  assert.ok(last().text.startsWith(ORDER_TEXTS.summaryTitle.ru));
  assert.equal(confirmKey(), summaryKey(d!, d!.summaryShown!));
});

test('text during a draft goes to the draft; a wrong phone repeats the question', async () => {
  await addLine(offerA, 1);
  await checkout.start(chat, 'ru');
  assert.equal(await checkout.handleMessage(chat, { kind: 'text', text: 'колодки' }), true);
  assert.equal(last().text, ORDER_TEXTS.badPhone.ru);
  assert.equal((await draft())?.status, 'contact');
});

test('at the summary a part code, a VIN or a photo is not for checkout; Confirm still works', async () => {
  const { orderId, key } = await atSummary();
  const before = sent.length;
  assert.equal(await checkout.handleMessage(chat, { kind: 'text', text: 'ZZT-001' }), false);
  assert.equal(await checkout.handleMessage(chat, { kind: 'text', text: 'WBAFR7C57CC811956' }), false);
  assert.equal(await checkout.handleMessage(chat, { kind: 'nonText' }), false);
  assert.equal(sent.length, before);
  assert.equal((await draft())?.id, orderId);
  // The draft is still valid: Confirm places the order.
  assert.equal(await checkout.handleButton(chat, orderId, 'ok', key), undefined);
  assert.equal(placed.length, 1);
});

test('at the summary "❌ Отмена" text still cancels the draft', async () => {
  const { orderId } = await atSummary();
  assert.equal(await checkout.handleMessage(chat, { kind: 'text', text: '❌ Отмена' }), true);
  assert.equal((await getOrder(conn, orderId))?.status, 'cancelled');
});

test('without a draft a text is not for checkout; a leftover contact or cancel is stale', async () => {
  assert.equal(await checkout.handleMessage(chat, { kind: 'text', text: 'колодки' }), false);
  assert.equal(sent.length, 0);
  assert.equal(await checkout.handleMessage(chat, { kind: 'contact', phone: '+37491000111' }), true);
  assert.equal(last().text, ORDER_TEXTS.stale.ru);
  assert.deepEqual(last().markup, mainKeyboard('ru', 0));
});

test('"❌ Отмена" text cancels the draft and keeps the cart', async () => {
  await addLine(offerA, 1);
  await checkout.start(chat, 'ru');
  const orderId = (await draft())!.id;
  assert.equal(await checkout.handleMessage(chat, { kind: 'text', text: '❌ Отмена' }), true);
  assert.equal(last().text, ORDER_TEXTS.cancelled.ru);
  assert.deepEqual(last().markup, mainKeyboard('ru', 1));
  assert.equal((await getOrder(conn, orderId))?.status, 'cancelled');
  assert.equal((await cartItems()).length, 1);
});

test('the cancel button cancels the draft and keeps the cart', async () => {
  const { orderId } = await atSummary();
  assert.equal(await checkout.handleButton(chat, orderId, 'x'), undefined);
  assert.equal(last().text, ORDER_TEXTS.cancelled.ru);
  assert.equal(await draft(), null);
  assert.equal((await cartItems()).length, 2);
});

test('cancelDrafts (/start) cancels the draft and keeps the cart', async () => {
  const { orderId } = await atSummary();
  await checkout.cancelDrafts(CUSTOMER);
  assert.equal((await getOrder(conn, orderId))?.status, 'cancelled');
  assert.equal((await cartItems()).length, 2);
});

test('the summary key matches shownLines of the cart', async () => {
  const { key } = await atSummary();
  const d = (await draft())!;
  assert.equal(key, summaryKey(d, shownLines(await cart.lines(CUSTOMER, 'ru'))));
});
