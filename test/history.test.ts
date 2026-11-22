// The customer's order history against the local MySQL from .env (rolled-back
// transaction per test) with a fake Telegram sender.
import { after, afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import type { PoolConnection, ResultSetHeader } from 'mysql2/promise';
import type { LineSearch } from '../src/cart/cart-store.ts';
import { pool } from '../src/db.ts';
import { createHistory, type History } from '../src/orders/history.ts';
import { fill, ORDER_TEXTS, STAFF_TEXTS, type Markup } from '../src/orders/messages.ts';
import { createCheckoutDraft, getOfferForOrder, getOrder, placeOrder } from '../src/orders/order-store.ts';
import { createStaff, type Staff } from '../src/orders/staff.ts';
import type { ChatInfo } from '../src/orders/types.ts';

const CUSTOMER = -999201;
const OTHER = -999202;
const ADMIN = -999210;
const ADMIN2 = -999211;
const T0 = new Date('2026-11-20T10:00:00Z');
const MARKUP = 15;
const chat: ChatInfo = { chatId: CUSTOMER, lang: 'ru', name: 'Armen', username: 'armen_p' };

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
  text: string;
  markup: Markup;
}

let conn: PoolConnection;
let offerA1: number;
let sent: Sent[];
let edits: Sent[];
let staff: Staff;
let history: History;
let nextId: number;
const realConsoleError = console.error;

async function insert(sql: string, params: unknown[]): Promise<number> {
  const [res] = await conn.query<ResultSetHeader>(sql, params);
  return res.insertId;
}

beforeEach(async () => {
  conn = await pool.getConnection();
  await conn.beginTransaction();
  const dealer = await insert('INSERT INTO dealers (code, name, markup_percent) VALUES (?, ?, ?)', ['ZZ_A', 'ZZ_A', 5]);
  const productId = await insert('INSERT INTO products (brand, code_norm, code_raw, description) VALUES (?, ?, ?, ?)', [
    'ZZTEST',
    'ZZT001',
    'ZZT-001',
    'Колодки',
  ]);
  offerA1 = await insert('INSERT INTO offers (dealer_id, product_id, qty, price_amd, synced_at) VALUES (?, ?, ?, ?, NOW())', [
    dealer,
    productId,
    50,
    800,
  ]);
  await conn.query('DELETE FROM admins');
  await conn.query('INSERT INTO admins (telegram_chat_id, created_at) VALUES (?, ?), (?, ?)', [ADMIN, T0, ADMIN2, T0]);
  sent = [];
  edits = [];
  nextId = 7000;
  console.error = () => {};
  const sender = {
    send: async (chatId: number, text: string, markup?: Markup) => {
      sent.push({ chatId, text, markup });
      return ++nextId;
    },
    edit: async (chatId: number, _id: number, text: string, markup?: Markup) => {
      edits.push({ chatId, text, markup });
    },
    sendCard: async () => {},
  };
  const deps = {
    db: conn,
    tx: <T>(fn: (db: typeof conn) => Promise<T>) => fn(conn),
    sender,
    now: () => T0,
    defaultMarkupPercent: MARKUP,
    adminLinkSecret: null,
    supportPhone: null,
  };
  staff = createStaff(deps);
  history = createHistory(deps, staff);
});

afterEach(async () => {
  console.error = realConsoleError;
  await conn.rollback();
  conn.release();
});

after(async () => {
  await pool.end();
});

async function placed(chatId = CUSTOMER): Promise<number> {
  const draft = await createCheckoutDraft(conn, chatId, 'ru', { phone: '+37491123456', address: 'Ереван' }, T0);
  const offer = await getOfferForOrder(conn, offerA1, MARKUP);
  assert.ok(offer);
  assert.ok(await placeOrder(conn, draft.id, [{ offer, qty: 1, search: NO_SEARCH }], { name: 'Armen', username: null }, T0));
  return draft.id;
}

const data = (m: Markup) => JSON.stringify(m ?? null);

test('list: a new chat gets historyEmpty', async () => {
  await history.list(chat, 'ru');
  assert.equal(sent.length, 1);
  assert.equal(sent[0]!.text, ORDER_TEXTS.historyEmpty.ru);
});

test('list: the last 10 placed orders, drafts hidden, other chats hidden', async () => {
  const ids: number[] = [];
  for (let i = 0; i < 11; i++) ids.push(await placed());
  const otherId = await placed(OTHER);
  await history.list(chat, 'ru');
  const text = sent[0]!.text;
  const shown = ids.filter((id) => text.includes(`№${id} `));
  assert.equal(shown.length, 10);
  assert.ok(!text.includes(`№${ids[0]} `), 'the oldest of 11 is cut');
  assert.ok(!text.includes(`№${otherId} `));
  assert.ok(data(sent[0]!.markup).includes(`"oh:${ids[10]}:ru"`));
});

test('show: own order gives text and buttons; another chat order gives null', async () => {
  const id = await placed();
  const own = await history.show(chat, 'ru', id);
  assert.ok(own);
  assert.ok(own.text.includes(`№${id}`), own.text);
  assert.ok(data(own.markup).includes(`"oc:${id}"`));
  const otherId = await placed(OTHER);
  assert.equal(await history.show(chat, 'ru', otherId), null);
  assert.equal(await history.show(chat, 'ru', 999999999), null);
});

test('cancel: own unpaid order is cancelled, admins told, admin messages redrawn', async () => {
  const id = await placed();
  await staff.notifyPlaced(id);
  sent = [];
  const toast = await history.cancel(chat, id);
  assert.equal(toast, undefined);
  assert.equal((await getOrder(conn, id))!.status, 'cancelled');
  for (const admin of [ADMIN, ADMIN2]) {
    assert.ok(sent.some((s) => s.chatId === admin && s.text === fill(STAFF_TEXTS.customerCancelled, { n: id })));
  }
  assert.ok(edits.length >= 2, 'admin messages redrawn');
  assert.ok(edits.every((e) => !data(e.markup).includes('Оплачено')));
});

test('cancel: a failing redraw does not skip the admin note or turn the committed cancel into an error', async () => {
  const id = await placed();
  await staff.notifyPlaced(id);
  const logged: unknown[][] = [];
  console.error = (...args: unknown[]) => void logged.push(args);
  const deps = {
    db: conn,
    tx: <T>(fn: (db: typeof conn) => Promise<T>) => fn(conn),
    sender: { send: async (chatId: number, text: string, markup?: Markup) => (sent.push({ chatId, text, markup }), 1), edit: async () => {}, sendCard: async () => {} },
    now: () => T0,
    defaultMarkupPercent: MARKUP,
    adminLinkSecret: null,
    supportPhone: null,
  };
  const broken = createHistory(deps, { ...staff, redraw: async () => { throw new Error('db down'); } });
  sent = [];
  assert.equal(await broken.cancel(chat, id), undefined);
  assert.equal((await getOrder(conn, id))!.status, 'cancelled');
  for (const admin of [ADMIN, ADMIN2]) {
    assert.ok(sent.some((s) => s.chatId === admin && s.text === fill(STAFF_TEXTS.customerCancelled, { n: id })));
  }
  assert.ok(logged.length >= 1);
});

test('cancel: a paid order gets the stale toast and stays unchanged', async () => {
  const id = await placed();
  await staff.notifyPlaced(id);
  await staff.pay(ADMIN, id, 'yes');
  sent = [];
  edits = [];
  assert.equal(await history.cancel(chat, id), ORDER_TEXTS.stale.ru);
  assert.equal((await getOrder(conn, id))!.status, 'paid');
  assert.equal(sent.length, 0);
  assert.equal(edits.length, 0);
});

test("cancel: another chat's order gets the stale toast", async () => {
  const id = await placed(OTHER);
  assert.equal(await history.cancel(chat, id), ORDER_TEXTS.stale.ru);
  assert.equal((await getOrder(conn, id))!.status, 'awaiting_payment');
});
