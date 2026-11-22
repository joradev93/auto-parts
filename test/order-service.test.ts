// The composed order service: smoke tests only. Behavior is covered in the
// checkout, staff, history and cart-service tests.
import { after, afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import type { PoolConnection, ResultSetHeader } from 'mysql2/promise';
import { insertCartItem, type LineSearch } from '../src/cart/cart-store.ts';
import { createCartService } from '../src/cart/service.ts';
import { pool } from '../src/db.ts';
import { ORDER_TEXTS, type Markup } from '../src/orders/messages.ts';
import { getCustomer, saveCustomer } from '../src/orders/order-store.ts';
import { createOrderService, type ChatInfo, type OrderService } from '../src/orders/service.ts';

const CUSTOMER = -999301;
const ADMIN = -999310;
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
let offerA: number;
let sent: Sent[];
let service: OrderService;

async function insert(sql: string, params: unknown[]): Promise<number> {
  const [res] = await conn.query<ResultSetHeader>(sql, params);
  return res.insertId;
}

beforeEach(async () => {
  conn = await pool.getConnection();
  await conn.beginTransaction();
  const dealer = await insert('INSERT INTO dealers (code, name, markup_percent) VALUES (?, ?, ?)', ['ZZ_A', 'ZZ_A', 5]);
  const product = await insert('INSERT INTO products (brand, code_norm, code_raw, description) VALUES (?, ?, ?, ?)', [
    'ZZTEST',
    'ZZT001',
    'ZZT-001',
    'Колодки',
  ]);
  offerA = await insert('INSERT INTO offers (dealer_id, product_id, qty, price_amd, synced_at) VALUES (?, ?, ?, ?, NOW())', [
    dealer,
    product,
    5,
    800,
  ]);
  await conn.query('DELETE FROM admins');
  await conn.query('INSERT INTO admins (telegram_chat_id, created_at) VALUES (?, ?)', [ADMIN, T0]);
  sent = [];
  const sender = {
    send: async (chatId: number, text: string, markup?: Markup) => {
      sent.push({ chatId, text, markup });
      return 100 + sent.length;
    },
    edit: async () => {},
    sendCard: async () => {},
  };
  const cart = createCartService({ db: conn, sender, now: () => T0, defaultMarkupPercent: MARKUP });
  service = createOrderService(
    {
      db: conn,
      tx: (fn) => fn(conn),
      sender,
      now: () => T0,
      defaultMarkupPercent: MARKUP,
      adminLinkSecret: null,
      supportPhone: null,
    },
    cart,
  );
});

afterEach(async () => {
  await conn.rollback();
  conn.release();
});

after(async () => {
  await pool.end();
});

test('the service exposes the methods of checkout, staff and history', () => {
  for (const name of ['start', 'handleMessage', 'handleButton', 'cancelDrafts', 'pay', 'redraw', 'linkFromStart', 'list', 'show', 'cancel']) {
    assert.equal(typeof (service as unknown as Record<string, unknown>)[name], 'function', name);
  }
});

test('list works through the composed service', async () => {
  await service.list(chat, 'ru');
  assert.equal(sent[0]!.text, ORDER_TEXTS.historyEmpty.ru);
});

test('a placed order reaches the admin and can be paid and listed', async () => {
  await insertCartItem(conn, CUSTOMER, offerA, NO_SEARCH, T0);
  await saveCustomer(conn, CUSTOMER, '+37491123456', 'Ереван, Абовяна 1', T0);
  assert.ok(await getCustomer(conn, CUSTOMER));
  await service.start(chat, 'ru');
  const draftMsg = sent.at(-1)!;
  const m = /"callback_data":"o:(\d+):ok:([0-9a-f]+)"/.exec(JSON.stringify(draftMsg.markup ?? null));
  assert.ok(m, `no Confirm button: ${JSON.stringify(draftMsg.markup ?? null)}`);
  await service.handleButton(chat, Number(m[1]), 'ok', m[2]);
  const adminMsg = sent.find((s) => s.chatId === ADMIN);
  assert.ok(adminMsg, 'admin got the order');
  assert.ok(adminMsg.text.includes(`№${m[1]}`));
  const reply = await service.pay(ADMIN, Number(m[1]), 'yes');
  assert.ok(reply.callbackText !== undefined);
  sent = [];
  await service.list(chat, 'ru');
  assert.ok(sent[0]!.text.includes(`№${m[1]}`));
});
