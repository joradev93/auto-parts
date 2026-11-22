import { test } from 'node:test';
import assert from 'node:assert/strict';
import { customerOrderState, historyMessage, orderDetailMessage } from '../src/orders/history-messages.ts';
import { ORDER_TEXTS, fill } from '../src/orders/messages.ts';
import type { FullOrder, LineStatus, OrderLine, OrderStatus } from '../src/orders/order-store.ts';

const PLACED = new Date('2026-11-20T10:00:00Z');
const SUPPORT = '+374 10 123456';

const line = (id: number, position: number, qty: number, price: number, extra: Partial<OrderLine> = {}): OrderLine => ({
  id,
  orderId: 45,
  position,
  qty,
  status: 'sent',
  offerId: 100 + id,
  dealerId: 1,
  productId: 200 + id,
  brand: 'MEYLE',
  codeRaw: '3003435120',
  codeNorm: '3003435120',
  title: 'Датчик износа колодок задний',
  dealerPriceAmd: price - 1000,
  markupPercent: 10,
  customerPriceAmd: price,
  searchLogId: 1,
  searchedCode: '3003435120',
  matchKind: 'exact',
  customerTitle: 'колодки задние',
  chatVehicleId: null,
  carText: null,
  answeredAt: null,
  answeredByChatId: null,
  remindedAt: null,
  ...extra,
});

const ANALOG_LINE = {
  brand: 'GMB',
  codeRaw: '01010675',
  title: 'ОПОРА ШАРОВАЯ 01010675',
  matchKind: 'analog' as const,
  searchedCode: '4333009295',
  customerTitle: 'Опора шаровая',
};

const order = (id: number, status: OrderStatus, lines: OrderLine[], extra: Partial<FullOrder> = {}): FullOrder => ({
  id,
  chatId: -100,
  lang: 'ru',
  status,
  phone: '+37491123456',
  address: 'Ереван, Комитас 5',
  customerName: 'Armen',
  customerUsername: 'armen_p',
  placedAt: PLACED,
  paidAt: status === 'paid' || status === 'confirmed' ? PLACED : null,
  paidByChatId: null,
  cancelledAt: null,
  summaryShown: null,
  lines: lines.map((l) => ({ ...l, orderId: id })),
  ...extra,
});

const O45 = order(45, 'paid', [
  line(1, 1, 2, 12000, { chatVehicleId: 5 }),
  line(2, 2, 1, 15000, { ...ANALOG_LINE, carText: '2006 тив опель астра' }),
]);
const O41 = order(41, 'confirmed', [line(3, 1, 1, 8500, { status: 'accepted' })], { placedAt: new Date('2026-11-18T09:00:00Z') });

type Button = { text: string; callback_data: string; style?: string };
const buttons = (markup: unknown): [string, string][] =>
  (markup as { inline_keyboard: Button[][] }).inline_keyboard.flat().map((b) => [b.text, b.callback_data]);

test('history lists each order: number, date, part count, total and state, with a button each', () => {
  const { text, markup } = historyMessage([O45, O41], 'ru');
  assert.equal(
    text,
    ['📦 Мои заказы', '№45 · 20.11 · 3 детали · 39 000 ֏ · у продавцов', '№41 · 18.11 · 1 деталь · 8 500 ֏ · подтверждён'].join('\n'),
  );
  assert.deepEqual(buttons(markup), [
    ['№45', 'oh:45:ru'],
    ['№41', 'oh:41:ru'],
  ]);
});

test('history: no orders yet → the empty text and no keyboard', () => {
  const msg = historyMessage([], 'ru');
  assert.equal(msg.text, ORDER_TEXTS.historyEmpty.ru);
  assert.equal(msg.markup, undefined);
});

test('history: dates are Yerevan dates; plural forms; cancelled lines do not count', () => {
  const late = order(46, 'awaiting_payment', [line(1, 1, 5, 1000)], { placedAt: new Date('2026-11-20T22:30:00Z') });
  const partly = order(47, 'paid', [line(1, 1, 2, 1000), line(2, 2, 7, 1000, { status: 'cancelled' })]);
  const { text } = historyMessage([late, partly], 'ru');
  assert.ok(text.includes('№46 · 21.11 · 5 деталей · 5 000 ֏ · ждёт оплаты'), text);
  assert.ok(text.includes('№47 · 20.11 · 2 детали · 2 000 ֏ · у продавцов'), text);
  const en = historyMessage([late], 'en').text;
  assert.ok(en.includes('5 parts'), en);
});

test('history: a fully cancelled order still shows what it was', () => {
  const cancelled = order(48, 'cancelled', [line(1, 1, 1, 3000, { status: 'cancelled' })]);
  assert.ok(historyMessage([cancelled], 'ru').text.includes('№48 · 20.11 · 1 деталь · 3 000 ֏ · отменён'));
});

test('history is in the requested language', () => {
  const { text, markup } = historyMessage([O45], 'hy');
  assert.ok(text.startsWith(ORDER_TEXTS.historyTitle.hy) && text.includes(ORDER_TEXTS.stateAtDealers.hy), text);
  assert.deepEqual(buttons(markup), [['№45', 'oh:45:hy']]);
});

test('customer state of an order', () => {
  const state = (status: OrderStatus) => customerOrderState(order(1, status, []));
  assert.equal(state('awaiting_payment'), 'awaitingPayment');
  assert.equal(state('paid'), 'atDealers');
  assert.equal(state('confirmed'), 'confirmed');
  assert.equal(state('cancelled'), 'cancelled');
  assert.equal(state('expired'), 'cancelled');
});

test('detail of an unpaid order: lines with cars and states, total, repeat and cancel', () => {
  const unpaid = order(45, 'awaiting_payment', O45.lines.map((l) => ({ ...l, status: 'pending' as LineStatus })));
  const { text, markup } = orderDetailMessage(unpaid, 'ru', new Map([[5, 'BMW X5 2004']]), SUPPORT);
  assert.equal(
    text,
    [
      '📦 Заказ №45 · 20.11 · ждёт оплаты',
      '1. MEYLE 3003435120 — колодки задние',
      '   🚗 BMW X5 2004',
      '   2 × 12 000 ֏ = 24 000 ֏ · ждёт',
      '2. 4333009295 · GMB — Опора шаровая',
      '   🚗 «2006 тив опель астра»',
      '   1 × 15 000 ֏ = 15 000 ֏ · ждёт',
      'Итого: 39 000 ֏',
    ].join('\n'),
  );
  assert.ok(!text.includes('01010675'), 'analog article must not reach the customer');
  assert.deepEqual(buttons(markup), [
    ['🔁 Повторить', 'or:45:ru'],
    ['❌ Отменить', 'oc:45'],
  ]);
});

test('detail of a paid order: repeat only, with the support line', () => {
  const { text, markup } = orderDetailMessage(O45, 'ru', new Map(), SUPPORT);
  assert.ok(text.endsWith(`\n\n${fill(ORDER_TEXTS.supportLine.ru, { phone: SUPPORT })}`), text);
  assert.deepEqual(buttons(markup), [['🔁 Повторить', 'or:45:ru']]);
  assert.ok(!orderDetailMessage(O45, 'ru', new Map(), null).text.includes('звоните'));
});

test('detail line states; a rejected line is "checking", never "out of stock"', () => {
  const o = order(45, 'paid', [
    line(1, 1, 1, 1000, { status: 'sent' }),
    line(2, 2, 1, 1000, { status: 'accepted' }),
    line(3, 3, 1, 1000, { status: 'rejected' }),
    line(4, 4, 1, 1000, { status: 'cancelled' }),
  ]);
  const { text } = orderDetailMessage(o, 'ru', new Map(), null);
  for (const word of ['1 000 ֏ · у продавца', '1 000 ֏ · подтверждено', '1 000 ֏ · уточняем', '1 000 ֏ · отменено']) {
    assert.ok(text.includes(word), `missing "${word}" in:\n${text}`);
  }
  assert.ok(!text.includes('нет в наличии'), text);
  assert.ok(text.includes('Итого: 3 000 ֏'), text);
});

test('detail is in the requested language; the car without a label falls back to the customer words', () => {
  const { text } = orderDetailMessage(O45, 'hy', new Map(), null);
  assert.ok(text.includes(ORDER_TEXTS.lineAtDealer.hy) && text.includes('🚗 «2006 тив опель астра»'), text);
  assert.ok(!text.includes('🚗 BMW'), text);
});

test('detail of 20 lines with long names fits one message; callback data fits', () => {
  const lines = Array.from({ length: 20 }, (_, i) =>
    line(i + 1, i + 1, 99, 99_999_999, { customerTitle: 'Ա'.repeat(512), carText: 'Ք'.repeat(255), brand: 'B'.repeat(64) }),
  );
  const big = order(4294967295, 'paid', lines);
  const { text, markup } = orderDetailMessage(big, 'hy', new Map(), SUPPORT);
  assert.ok(text.length <= 4096, String(text.length));
  assert.ok(text.endsWith(fill(ORDER_TEXTS.supportLine.hy, { phone: SUPPORT })), text.slice(-100));
  const unpaid = orderDetailMessage({ ...big, status: 'awaiting_payment', paidAt: null }, 'hy', new Map(), null);
  const history = historyMessage(Array.from({ length: 10 }, () => big), 'hy');
  for (const [, data] of [...buttons(markup), ...buttons(unpaid.markup), ...buttons(history.markup)]) {
    assert.ok(Buffer.byteLength(data) <= 64, data);
  }
  assert.ok(history.text.length <= 4096);
});
