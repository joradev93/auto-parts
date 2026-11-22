// Cart service against the local MySQL from .env (rolled-back transaction per
// test) with a fake Telegram sender.
import { after, afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import type { PoolConnection, ResultSetHeader } from 'mysql2/promise';
import { formatCard } from '../src/bot/format.ts';
import { TEXTS } from '../src/bot/texts.ts';
import { clearCart, insertCartItem, listCart, setCartQty, type CartItem, type LineSearch } from '../src/cart/cart-store.ts';
import { lineSearch } from '../src/cart/line-search.ts';
import { cartMessage, mainKeyboard } from '../src/cart/messages.ts';
import { createCartService, type CartService } from '../src/cart/service.ts';
import { pool } from '../src/db.ts';
import { MAX_QTY } from '../src/orders/flow.ts';
import { cardMarkup, fill, ORDER_TEXTS, type Markup } from '../src/orders/messages.ts';
import { createCheckoutDraft, getOfferForOrder, placeOrder, type NewLine } from '../src/orders/order-store.ts';
import type { ChatInfo } from '../src/orders/types.ts';
import { carLabel } from '../src/vin/car-note.ts';
import { getChatVehicleById } from '../src/vin/vin-store.ts';

const CUSTOMER = -999001;
const STRANGER = -999004;
const T0 = new Date('2026-11-20T10:00:00Z');
const MARKUP = 15;

const chat: ChatInfo = { chatId: CUSTOMER, lang: 'ru', name: 'Armen', username: 'armen_p' };
const stranger: ChatInfo = { chatId: STRANGER, lang: 'ru', name: null, username: null };

interface Sent {
  chatId: number;
  text: string;
  markup: Markup;
}

let conn: PoolConnection;
let dealerA: number;
let dealerB: number;
let productA: number;
let offerA: number; // ZZT-001 at dealer A, stock 3, 800 + 5% = 840
let offerB: number; // ZZT-001 at dealer B, stock 1
let offerC: number; // analog ZZT-003 (OEM ZZ330-09295) at dealer A, stock 5
let offerC2: number; // the same analog at dealer B, stock 5
let sent: Sent[];
let nextMessageId: number;
let svc: CartService;

async function insert(sql: string, params: unknown[]): Promise<number> {
  const [res] = await conn.query<ResultSetHeader>(sql, params);
  return res.insertId;
}

const offer = (dealer: number, product: number, price: number, qty: number) =>
  insert('INSERT INTO offers (dealer_id, product_id, qty, price_amd, synced_at) VALUES (?, ?, ?, ?, NOW())', [dealer, product, qty, price]);

/** An offer of its own product ZZX<n> at dealer A (stock 5), to fill the cart. */
async function fillerOffer(n: number): Promise<number> {
  const p = await insert('INSERT INTO products (brand, code_norm, code_raw) VALUES (?, ?, ?)', ['ZZTEST', `ZZX${n}`, `ZZX-${n}`]);
  return offer(dealerA, p, 500, 5);
}

beforeEach(async () => {
  conn = await pool.getConnection();
  await conn.beginTransaction();
  dealerA = await insert('INSERT INTO dealers (code, name, markup_percent) VALUES (?, ?, ?)', ['ZZ_A', 'ZZ_A', 5]);
  dealerB = await insert('INSERT INTO dealers (code, name, markup_percent) VALUES (?, ?, ?)', ['ZZ_B', 'ZZ_B', null]);
  productA = await insert('INSERT INTO products (brand, code_norm, code_raw, description) VALUES (?, ?, ?, ?)', [
    'ZZTEST',
    'ZZT001',
    'ZZT-001',
    'Колодки',
  ]);
  offerA = await offer(dealerA, productA, 800, 3);
  offerB = await offer(dealerB, productA, 900, 1);
  // Analog product: its dealer description holds its own code.
  const productC = await insert('INSERT INTO products (brand, code_norm, code_raw, description) VALUES (?, ?, ?, ?)', [
    'ZZTEST',
    'ZZT003',
    'ZZT-003',
    'Опора, ZZT-003',
  ]);
  offerC = await offer(dealerA, productC, 1000, 5);
  offerC2 = await offer(dealerB, productC, 1200, 5);
  await conn.query(
    `INSERT INTO product_info (product_id, status, name_ru, is_car_maker, researched_at, file_sha256, loaded_at)
     VALUES (?, 'done', 'Опора шаровая', 0, NOW(), ?, NOW())`,
    [productC, 'a'.repeat(64)],
  );
  await conn.query(
    "INSERT INTO product_cross_refs (product_id, type, brand, code, code_norm, verified) VALUES (?, 'oem', 'TOYOTA', 'ZZ330-09295', 'ZZ33009295', 1)",
    [productC],
  );

  sent = [];
  nextMessageId = 100;
  svc = createCartService({
    db: conn,
    sender: {
      send: async (chatId, text, markup) => {
        sent.push({ chatId, text, markup });
        return nextMessageId++;
      },
      edit: async (chatId, _messageId, text, markup) => {
        sent.push({ chatId, text, markup });
      },
      sendCard: async (chatId, r, lang, searchLogId) => {
        sent.push({ chatId, text: formatCard(r, lang), markup: cardMarkup(r.offerId, lang, searchLogId) });
      },
    },
    now: () => T0,
    defaultMarkupPercent: MARKUP,
  });
});

afterEach(async () => {
  await conn.rollback();
  conn.release();
});

after(async () => {
  await pool.end();
});

const data = (m: Markup) => JSON.stringify(m ?? null);
const cart = () => listCart(conn, CUSTOMER, T0);

const codeLog = (chatId: number, query: string) =>
  insert(
    "INSERT INTO search_log (telegram_chat_id, source, query, code_norm, brand, results_count) VALUES (?, 'direct', ?, ?, NULL, 1)",
    [chatId, query, query.replace(/[^0-9A-Z]/gi, '').toUpperCase()],
  );

const vehicleLog = (chatId: number, query: string, chatVehicleId: number | null = null) =>
  insert(
    "INSERT INTO search_log (telegram_chat_id, source, query, code_norm, results_count, chat_vehicle_id) VALUES (?, 'vehicle', ?, '', 1, ?)",
    [chatId, query, chatVehicleId],
  );

/** A VIN car of the chat, made at T0. */
const vinCar = (chatId: number, status: 'confirmed' | 'asked' = 'confirmed', model = 'ZZ Runner') =>
  insert(
    `INSERT INTO chat_vehicles (telegram_chat_id, vin, pattern, make, model, year, source, status, created_at, confirmed_at)
     VALUES (?, 'ZZZZZZZZ1ZZ000001', 'ZZZZZZZZZZ', 'ZZMAKE', ?, 2012, 'vpic', ?, ?, ?)`,
    [chatId, model, status, T0, T0],
  );

const noSearch = (over: Partial<LineSearch> = {}): LineSearch => ({
  searchLogId: null,
  searchedCode: null,
  matchKind: 'exact',
  customerTitle: null,
  chatVehicleId: null,
  carText: null,
  ...over,
});

const qtys = (items: CartItem[]) => items.map((i) => [i.offerId, i.qty, i.chatVehicleId]);

// --- add ------------------------------------------------------------------------

test('add puts an in-stock offer in the cart; again for the same car adds 1; another VIN car is a second line', async () => {
  assert.deepEqual(await svc.add(chat, offerA, 'ru', null), { added: true });
  assert.deepEqual(await svc.add(chat, offerA, 'hy', null), { added: true });
  assert.deepEqual(qtys(await cart()), [[offerA, 2, null]]);
  const car = await vinCar(CUSTOMER);
  assert.equal((await svc.add(chat, offerA, 'ru', null)).added, true);
  assert.deepEqual(qtys(await cart()), [
    [offerA, 2, null],
    [offerA, 1, car],
  ]);
  // Each add sends the line count with the reply keyboard (no toast).
  assert.deepEqual(sent, [
    { chatId: CUSTOMER, text: fill(TEXTS.addedToCart.ru, { n: 1 }), markup: mainKeyboard('ru', 1) },
    { chatId: CUSTOMER, text: fill(TEXTS.addedToCart.hy, { n: 1 }), markup: mainKeyboard('hy', 1) },
    { chatId: CUSTOMER, text: fill(TEXTS.addedToCart.ru, { n: 2 }), markup: mainKeyboard('ru', 2) },
  ]);
});

test('add: if the count message fails, the line is still added and the count comes as a toast', async () => {
  svc = createCartService({
    db: conn,
    sender: {
      send: async () => {
        throw new Error('blocked');
      },
      edit: async () => undefined,
      sendCard: async () => undefined,
    },
    now: () => T0,
    defaultMarkupPercent: MARKUP,
  });
  assert.deepEqual(await svc.add(chat, offerA, 'ru', null), { added: true, toast: fill(TEXTS.addedToCart.ru, { n: 1 }) });
  assert.equal((await cart()).length, 1);
});

test('add never goes above the stock, counted over all lines of the offer', async () => {
  await svc.add(chat, offerA, 'ru', null);
  await svc.add(chat, offerA, 'ru', null);
  await vinCar(CUSTOMER);
  await svc.add(chat, offerA, 'ru', null); // 2 + 1 = stock 3
  assert.deepEqual(await svc.add(chat, offerA, 'ru', null), { added: false, toast: TEXTS.noMoreStock.ru });
  assert.deepEqual(
    (await cart()).map((i) => i.qty),
    [2, 1],
  );
});

test('add stops a line at the maximum quantity', async () => {
  await conn.query('UPDATE offers SET qty = 500 WHERE id = ?', [offerA]);
  await svc.add(chat, offerA, 'ru', null);
  const [item] = await cart();
  await setCartQty(conn, CUSTOMER, item!.id, MAX_QTY, T0);
  assert.deepEqual(await svc.add(chat, offerA, 'ru', null), { added: false, toast: TEXTS.noMoreStock.ru });
  assert.equal((await cart())[0]!.qty, MAX_QTY);
});

test('a 21st line is refused with "cart full"; an offer already in the cart can still grow', async () => {
  for (let i = 0; i < 20; i++) {
    const o = i === 0 ? offerC : await fillerOffer(i);
    await insertCartItem(conn, CUSTOMER, o, noSearch(), T0);
  }
  assert.deepEqual(await svc.add(chat, offerA, 'ru', null), { added: false, toast: TEXTS.cartFull.ru });
  assert.equal((await cart()).length, 20);
  assert.deepEqual(await svc.add(chat, offerC, 'ru', null), { added: true });
  assert.equal((await cart())[0]!.qty, 2);
});

test('a sold-out analog card gets "sold out" and the other analogs of the customer code', async () => {
  const logId = await codeLog(CUSTOMER, 'ZZ330-09295');
  await conn.query('UPDATE offers SET qty = 0 WHERE id = ?', [offerC]);
  const res = await svc.add(chat, offerC, 'ru', logId);
  assert.equal(res.added, false);
  assert.equal(sent[0]!.text, ORDER_TEXTS.soldOut.ru);
  assert.equal(sent.length, 2);
  assert.match(data(sent[1]!.markup), new RegExp(`ca:${offerC2}:ru:${logId}`));
  assert.ok(sent[1]!.text.startsWith('ZZ330-09295'), sent[1]!.text);
  assert.doesNotMatch(sent[1]!.text, /ZZT-?003/);
  assert.deepEqual(await cart(), []);
});

test('a sold-out card without a search gets exact matches of the dealer article only', async () => {
  // Product ZZT003 also lists ZZT001 (offer A's own code) as a cross-ref.
  await conn.query(
    "INSERT INTO product_cross_refs (product_id, type, brand, code, code_norm, verified) SELECT product_id, 'analog', 'ZZTEST', 'ZZT-001', 'ZZT001', 1 FROM offers WHERE id = ?",
    [offerC],
  );
  await conn.query('UPDATE offers SET qty = 0 WHERE id = ?', [offerA]);
  assert.equal((await svc.add(chat, offerA, 'ru', null)).added, false);
  assert.equal(sent[0]!.text, ORDER_TEXTS.soldOut.ru);
  const cards = sent.filter((s) => data(s.markup).includes('ca:'));
  assert.deepEqual(
    cards.map((c) => data(c.markup).match(/ca:(\d+)/)![1]),
    [String(offerB)],
  );
});

test('a sold-out card found by car asks for the VIN or the code; with nothing else, "no alternatives"', async () => {
  await conn.query('UPDATE offers SET qty = 0 WHERE id IN (?)', [[offerC, offerA, offerB]]);
  await svc.add(chat, offerC, 'ru', await vehicleLog(CUSTOMER, 'TOYOTA 4RUNNER 2010 · ball joint'));
  assert.deepEqual(
    sent.map((s) => s.text),
    [ORDER_TEXTS.soldOut.ru, ORDER_TEXTS.vehicleNoAlternatives.ru],
  );
  sent = [];
  await svc.add(chat, offerA, 'en', null);
  assert.deepEqual(
    sent.map((s) => s.text),
    [ORDER_TEXTS.soldOut.en, ORDER_TEXTS.noAlternatives.en],
  );
});

test('an offer of an inactive dealer cannot be added', async () => {
  await conn.query('UPDATE dealers SET is_active = 0 WHERE id = ?', [dealerB]);
  assert.equal((await svc.add(chat, offerB, 'ru', null)).added, false);
  assert.deepEqual(await cart(), []);
});

// --- lineSearch -----------------------------------------------------------------

const search = (offerId: number, logId: number | null, lang: 'hy' | 'ru' | 'en' = 'ru') =>
  lineSearch(conn, CUSTOMER, lang, offerId, logId, T0, MARKUP);

test('lineSearch: an analog card from the customer search keeps the code the customer typed', async () => {
  const logId = await codeLog(CUSTOMER, 'zz330-09295');
  assert.deepEqual(await search(offerC, logId), {
    searchLogId: logId,
    searchedCode: 'zz330-09295',
    matchKind: 'analog',
    customerTitle: 'Опора шаровая',
    chatVehicleId: null,
    carText: null,
  });
});

test('lineSearch: an exact card from the customer search; the confirmed VIN car is the line car', async () => {
  const car = await vinCar(CUSTOMER);
  const logId = await codeLog(CUSTOMER, 'ZZT-001');
  const s = await search(offerA, logId);
  assert.equal(s.matchKind, 'exact');
  assert.equal(s.searchLogId, logId);
  assert.equal(s.searchedCode, 'ZZT-001');
  assert.equal(s.chatVehicleId, car);
  assert.equal(s.carText, null);
});

test('lineSearch: a VIN car not confirmed yet is not the line car', async () => {
  await vinCar(CUSTOMER, 'asked');
  assert.equal((await search(offerA, null)).chatVehicleId, null);
});

test('lineSearch: a vehicle search without a VIN car keeps the search text as the car', async () => {
  await vinCar(CUSTOMER); // the chat's car does not count for a search by another car
  const logId = await vehicleLog(CUSTOMER, 'TOYOTA 4RUNNER 2010 · ball joint');
  assert.deepEqual(await search(offerC, logId), {
    searchLogId: logId,
    searchedCode: 'TOYOTA 4RUNNER 2010 · ball joint',
    matchKind: 'vehicle',
    customerTitle: 'Опора шаровая',
    chatVehicleId: null,
    carText: 'TOYOTA 4RUNNER 2010 · ball joint',
  });
});

test('lineSearch: a vehicle search for the VIN car takes that car and no car text', async () => {
  const car = await vinCar(CUSTOMER);
  const logId = await vehicleLog(CUSTOMER, 'ZZMAKE ZZ RUNNER 2012 · ball joint', car);
  const s = await search(offerC, logId);
  assert.equal(s.matchKind, 'vehicle');
  assert.equal(s.chatVehicleId, car);
  assert.equal(s.carText, null);
});

test('lineSearch: a search log of another chat is treated as no search (exact, our name only)', async () => {
  const logId = await codeLog(STRANGER, 'ZZ330-09295');
  assert.deepEqual(await search(offerC, logId), noSearch({ customerTitle: 'Опора шаровая' }));
  assert.deepEqual(await search(offerC, 999_999_999), noSearch({ customerTitle: 'Опора шаровая' }));
  // Not found by the logged search (another code): exact, our name only.
  assert.deepEqual(await search(offerC, await codeLog(CUSTOMER, 'ZZT-001')), noSearch({ customerTitle: 'Опора шаровая' }));
});

// --- show / lines ---------------------------------------------------------------

test('show sends the cart; an analog line shows the customer code and our brand, never the dealer article', async () => {
  await svc.add(chat, offerC, 'ru', await codeLog(CUSTOMER, 'ZZ330-09295'));
  await svc.add(chat, offerC2, 'ru', null); // no search: brand and our name only
  sent.length = 0; // the two add messages
  await svc.show(chat, 'ru');
  assert.equal(sent.length, 1);
  const { text, markup } = sent[0]!;
  assert.ok(text.includes('1. ZZ330-09295 · ZZTEST — Опора шаровая'), text);
  assert.ok(text.includes('2. ZZTEST — Опора шаровая'), text);
  assert.doesNotMatch(text, /ZZT-?003/);
  assert.deepEqual({ text, markup }, cartMessage(await svc.lines(CUSTOMER, 'ru'), 'ru'));
});

test('show of an empty cart sends "cart empty" with the reply keyboard', async () => {
  await svc.show(chat, 'en');
  assert.deepEqual(sent, [{ chatId: CUSTOMER, text: TEXTS.cartEmpty.en, markup: mainKeyboard('en', 0) }]);
});

test('keyboard counts the lines of the cart, not the pieces', async () => {
  assert.deepEqual(await svc.keyboard(CUSTOMER, 'ru'), mainKeyboard('ru', 0));
  await svc.add(chat, offerA, 'ru', null);
  await svc.add(chat, offerA, 'ru', null);
  await svc.add(chat, offerC, 'ru', null);
  assert.deepEqual(await svc.keyboard(CUSTOMER, 'ru'), mainKeyboard('ru', 2));
});

test('lines: current prices; out of stock or an inactive dealer has no price; the VIN car label', async () => {
  const car = await vinCar(CUSTOMER);
  await svc.add(chat, offerA, 'ru', await codeLog(CUSTOMER, 'ZZT-001'));
  await svc.add(chat, offerB, 'ru', null);
  await svc.add(chat, offerC, 'ru', null);
  await conn.query('UPDATE offers SET qty = 0 WHERE id = ?', [offerB]);
  await conn.query('UPDATE dealers SET is_active = 0 WHERE id = ?', [dealerA]);
  let lines = await svc.lines(CUSTOMER, 'ru');
  assert.deepEqual(
    lines.map((l) => l.unitPriceAmd),
    [null, null, null],
  );
  await conn.query('UPDATE dealers SET is_active = 1 WHERE id = ?', [dealerA]);
  lines = await svc.lines(CUSTOMER, 'ru');
  assert.deepEqual(
    lines.map((l) => [l.item.offerId, l.unitPriceAmd]),
    [
      [offerA, 840],
      [offerB, null],
      [offerC, 1050],
    ],
  );
  const v = await getChatVehicleById(conn, car);
  assert.equal(lines[0]!.carLabel, carLabel(v!));
  // The part view comes from the line's own search plus the offer, also for a line without a price.
  assert.deepEqual(lines[0]!.part, {
    brand: 'ZZTEST',
    codeRaw: 'ZZT-001',
    title: 'Колодки',
    matchKind: 'exact',
    searchLogId: lines[0]!.item.searchLogId,
    searchedCode: 'ZZT-001',
    customerTitle: 'Колодки',
  });
  assert.equal(lines[1]!.part.brand, 'ZZTEST');
  assert.equal(lines[1]!.part.searchLogId, null);
});

test('lines: a vehicle line without a VIN car has no label and keeps the customer words', async () => {
  await svc.add(chat, offerC, 'ru', await vehicleLog(CUSTOMER, '2006 тив опель астра'));
  const [line] = await svc.lines(CUSTOMER, 'ru');
  assert.equal(line!.carLabel, null);
  assert.equal(line!.item.carText, '2006 тив опель астра');
  assert.ok(cartMessage([line!], 'ru').text.includes('🚗 «2006 тив опель астра»'));
});

// --- press ----------------------------------------------------------------------

async function itemIds(): Promise<number[]> {
  return (await cart()).map((i) => i.id);
}

test('press + goes up to the stock, then "no more in stock"', async () => {
  await svc.add(chat, offerA, 'ru', null);
  const [id] = await itemIds();
  assert.equal((await svc.press(chat, 'ru', id!, 'p')).toast, undefined);
  const r = await svc.press(chat, 'ru', id!, 'p');
  assert.equal((await cart())[0]!.qty, 3);
  assert.deepEqual(r, { ...cartMessage(await svc.lines(CUSTOMER, 'ru'), 'ru') });
  const over = await svc.press(chat, 'ru', id!, 'p');
  assert.equal(over.toast, TEXTS.noMoreStock.ru);
  assert.equal((await cart())[0]!.qty, 3);
  assert.equal(over.text, cartMessage(await svc.lines(CUSTOMER, 'ru'), 'ru').text);
});

test('press + counts the same offer in another line (another car)', async () => {
  await svc.add(chat, offerA, 'ru', null);
  await svc.add(chat, offerA, 'ru', null);
  await vinCar(CUSTOMER);
  await svc.add(chat, offerA, 'ru', null);
  const [first] = await itemIds();
  assert.equal((await svc.press(chat, 'ru', first!, 'p')).toast, TEXTS.noMoreStock.ru);
  assert.deepEqual(
    (await cart()).map((i) => i.qty),
    [2, 1],
  );
});

test('press + stops at the maximum quantity', async () => {
  await conn.query('UPDATE offers SET qty = 500 WHERE id = ?', [offerA]);
  await svc.add(chat, offerA, 'ru', null);
  const [id] = await itemIds();
  await setCartQty(conn, CUSTOMER, id!, MAX_QTY, T0);
  assert.equal((await svc.press(chat, 'ru', id!, 'p')).toast, TEXTS.noMoreStock.ru);
  assert.equal((await cart())[0]!.qty, MAX_QTY);
});

test('press + on a line that is no longer available changes nothing', async () => {
  await svc.add(chat, offerA, 'ru', null);
  const [id] = await itemIds();
  await conn.query('UPDATE offers SET qty = 0 WHERE id = ?', [offerA]);
  assert.equal((await svc.press(chat, 'ru', id!, 'p')).toast, TEXTS.noMoreStock.ru);
  assert.equal((await cart())[0]!.qty, 1);
});

test('press − lowers the quantity; − on quantity 1 removes the line', async () => {
  await svc.add(chat, offerA, 'ru', null);
  await svc.add(chat, offerA, 'ru', null);
  await svc.add(chat, offerC, 'ru', null);
  const [a] = await itemIds();
  await svc.press(chat, 'ru', a!, 'm');
  assert.deepEqual(
    (await cart()).map((i) => [i.offerId, i.qty]),
    [
      [offerA, 1],
      [offerC, 1],
    ],
  );
  const r = await svc.press(chat, 'ru', a!, 'm');
  assert.deepEqual(
    (await cart()).map((i) => i.offerId),
    [offerC],
  );
  assert.equal(r.toast, undefined);
  assert.equal(r.text, cartMessage(await svc.lines(CUSTOMER, 'ru'), 'ru').text);
  // Only the removal sends the new count; − that keeps the line does not.
  assert.deepEqual(sent.slice(3), [{ chatId: CUSTOMER, text: fill(TEXTS.removedFromCart.ru, { n: 1 }), markup: mainKeyboard('ru', 1) }]);
});

test('press ✖ removes the line; the last one leaves "cart empty"', async () => {
  await svc.add(chat, offerA, 'ru', null);
  const [id] = await itemIds();
  assert.deepEqual(await svc.press(chat, 'ru', id!, 'x'), { text: TEXTS.cartEmpty.ru, markup: undefined });
  assert.deepEqual(await cart(), []);
  assert.deepEqual(sent.at(-1), { chatId: CUSTOMER, text: fill(TEXTS.removedFromCart.ru, { n: 0 }), markup: mainKeyboard('ru', 0) });
});

test('press with an item no longer in the cart, or of another chat, changes nothing and redraws', async () => {
  await svc.add(chat, offerA, 'ru', null);
  await svc.add(stranger, offerC, 'ru', null);
  const [own] = await itemIds();
  const [theirs] = (await listCart(conn, STRANGER, T0)).map((i) => i.id);
  for (const op of ['p', 'm', 'x'] as const) {
    const r = await svc.press(chat, 'ru', theirs!, op);
    assert.deepEqual(r, cartMessage(await svc.lines(CUSTOMER, 'ru'), 'ru'));
    assert.equal(r.toast, undefined);
  }
  assert.deepEqual(
    (await listCart(conn, STRANGER, T0)).map((i) => i.qty),
    [1],
  );
  await svc.press(chat, 'ru', own!, 'x');
  const r = await svc.press(chat, 'ru', own!, 'p');
  assert.deepEqual(r, { text: TEXTS.cartEmpty.ru, markup: undefined });
});

test('press after the cart was cleared turns the pressed message into "cart empty"', async () => {
  await svc.add(chat, offerA, 'hy', null);
  const [id] = await itemIds();
  await clearCart(conn, CUSTOMER);
  assert.deepEqual(await svc.press(chat, 'hy', id!, 'p'), { text: TEXTS.cartEmpty.hy, markup: undefined });
  assert.deepEqual(await cart(), []);
});

// --- repeat ---------------------------------------------------------------------

/** A placed order of the chat with the given lines (offers read before any stock change). */
async function placedOrder(chatId: number, lines: { offerId: number; qty: number; search: LineSearch }[]): Promise<number> {
  const draft = await createCheckoutDraft(conn, chatId, 'ru', { phone: '+37491123456', address: 'Ереван' }, T0);
  assert.equal(draft.status, 'confirm');
  const newLines: NewLine[] = [];
  for (const l of lines) {
    const snap = await getOfferForOrder(conn, l.offerId, MARKUP);
    assert.ok(snap);
    newLines.push({ offer: snap, qty: l.qty, search: l.search });
  }
  assert.equal(await placeOrder(conn, draft.id, newLines, { name: null, username: null }, T0), true);
  return draft.id;
}

test('repeat adds the orderable lines back with their search and car, and says how many are gone', async () => {
  const car = await vinCar(CUSTOMER);
  const logId = await codeLog(CUSTOMER, 'ZZ330-09295');
  const analog = noSearch({ searchLogId: logId, searchedCode: 'ZZ330-09295', matchKind: 'analog', customerTitle: 'Опора шаровая' });
  const vehicle = noSearch({ matchKind: 'vehicle', searchedCode: 'opel astra', customerTitle: 'Колодки', carText: 'opel astra' });
  const orderId = await placedOrder(CUSTOMER, [
    { offerId: offerA, qty: 2, search: noSearch({ chatVehicleId: car }) },
    { offerId: offerC, qty: 1, search: analog },
    { offerId: offerB, qty: 1, search: vehicle },
  ]);
  await conn.query('UPDATE offers SET qty = 0 WHERE id = ?', [offerB]);

  const reply = await svc.repeat(chat, 'ru', orderId);
  assert.equal(reply, fill(ORDER_TEXTS.repeatResult.ru, { added: 2, gone: 1 }));
  const items = await cart();
  assert.deepEqual(
    items.map((i) => [i.offerId, i.qty]),
    [
      [offerA, 2],
      [offerC, 1],
    ],
  );
  const pick = (i: CartItem): LineSearch => ({
    searchLogId: i.searchLogId,
    searchedCode: i.searchedCode,
    matchKind: i.matchKind,
    customerTitle: i.customerTitle,
    chatVehicleId: i.chatVehicleId,
    carText: i.carText,
  });
  assert.deepEqual(pick(items[0]!), noSearch({ chatVehicleId: car }));
  assert.deepEqual(pick(items[1]!), analog);
});

test('repeat merges into the same line, never above the stock', async () => {
  const orderId = await placedOrder(CUSTOMER, [{ offerId: offerA, qty: 2, search: noSearch() }]);
  await svc.add(chat, offerA, 'ru', null);
  await svc.add(chat, offerA, 'ru', null);
  // 2 in the cart, stock 3: one more fits.
  assert.equal(await svc.repeat(chat, 'en', orderId), fill(ORDER_TEXTS.repeatAdded.en, { added: 1 }));
  assert.deepEqual(qtys(await cart()), [[offerA, 3, null]]);
  // Nothing fits now because the customer holds all the stock: skipped silently, not "gone".
  assert.equal(await svc.repeat(chat, 'ru', orderId), fill(ORDER_TEXTS.repeatAdded.ru, { added: 0 }));
  assert.deepEqual(qtys(await cart()), [[offerA, 3, null]]);
});

test('repeat with every line available uses the short text', async () => {
  const orderId = await placedOrder(CUSTOMER, [{ offerId: offerC, qty: 3, search: noSearch() }]);
  assert.equal(await svc.repeat(chat, 'hy', orderId), fill(ORDER_TEXTS.repeatAdded.hy, { added: 1 }));
  assert.deepEqual(qtys(await cart()), [[offerC, 3, null]]);
});

test('repeat into a full cart adds nothing new and says the cart is full', async () => {
  for (let i = 0; i < 20; i++) await insertCartItem(conn, CUSTOMER, await fillerOffer(i), noSearch(), T0);
  const orderId = await placedOrder(CUSTOMER, [{ offerId: offerC, qty: 1, search: noSearch() }]);
  const reply = await svc.repeat(chat, 'ru', orderId);
  assert.equal(reply, `${fill(ORDER_TEXTS.repeatAdded.ru, { added: 0 })}\n${TEXTS.cartFull.ru}`);
  assert.equal((await cart()).length, 20);
});

test('repeat of another chat order, or of an unknown order, adds nothing', async () => {
  const orderId = await placedOrder(STRANGER, [{ offerId: offerA, qty: 1, search: noSearch() }]);
  assert.equal(await svc.repeat(chat, 'ru', orderId), ORDER_TEXTS.stale.ru);
  assert.equal(await svc.repeat(chat, 'ru', 999_999_999), ORDER_TEXTS.stale.ru);
  assert.deepEqual(await cart(), []);
  assert.deepEqual(await listCart(conn, STRANGER, T0), []);
});
