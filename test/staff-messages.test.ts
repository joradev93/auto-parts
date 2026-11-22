import { test } from 'node:test';
import assert from 'node:assert/strict';
import { formatAmd } from '../src/bot/format.ts';
import { MAX_MESSAGE_LENGTH, STAFF_TEXTS, type AdminCar } from '../src/orders/messages.ts';
import type { FullOrder, LineStatus, OrderLine, OrderStatus } from '../src/orders/order-store.ts';
import { adminOrderMessages, dealerOrderMessage, type AdminView, type Delivery } from '../src/orders/staff-messages.ts';

const PLACED = new Date('2026-11-20T10:00:00Z');
const DEALER_A = 1;
const DEALER_B = 2;

const line = (id: number, position: number, dealerId: number, extra: Partial<OrderLine> = {}): OrderLine => ({
  id,
  orderId: 45,
  position,
  qty: 1,
  status: 'pending',
  offerId: 100 + id,
  dealerId,
  productId: 200 + id,
  brand: 'MEYLE',
  codeRaw: '3003435120',
  codeNorm: '3003435120',
  title: 'Датчик износа колодок задний',
  dealerPriceAmd: 11_000,
  markupPercent: 10,
  customerPriceAmd: 12_100,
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

/** Lines 1 and 3 of dealer A, line 2 of dealer B (an analog found for the customer's code). */
const threeLines = (status: LineStatus): OrderLine[] => [
  line(501, 1, DEALER_A, { status, qty: 2, dealerPriceAmd: 12_000, customerPriceAmd: 13_200 }),
  line(502, 2, DEALER_B, {
    status,
    brand: 'GMB',
    codeRaw: '01010675',
    codeNorm: '01010675',
    title: 'ОПОРА ШАРОВАЯ GMB',
    matchKind: 'analog',
    searchedCode: '4333009295',
    customerTitle: 'Опора шаровая',
    dealerPriceAmd: 15_000,
    customerPriceAmd: 16_500,
    carText: '2006 тив опель астра',
  }),
  line(503, 3, DEALER_A, {
    status,
    brand: 'FEBEST',
    codeRaw: 'TSB-ACV40F',
    codeNorm: 'TSBACV40F',
    title: 'Втулка стабилизатора',
    dealerPriceAmd: 2_500,
    customerPriceAmd: 2_750,
    chatVehicleId: 7,
  }),
];

const order = (status: OrderStatus, lines: OrderLine[], extra: Partial<FullOrder> = {}): FullOrder => ({
  id: 45,
  chatId: -100,
  lang: 'ru',
  status,
  phone: '+37491123456',
  address: 'Ереван, Комитас 5',
  customerName: 'Armen Petrosyan',
  customerUsername: 'armen_p',
  placedAt: PLACED,
  paidAt: status === 'awaiting_payment' ? null : PLACED,
  paidByChatId: null,
  cancelledAt: null,
  summaryShown: null,
  lines,
  ...extra,
});

const CAR: AdminCar = { label: 'Toyota Camry 2012, 2AR-FE', source: 'vpic', rejected: null };

const view = (extra: Partial<AdminView> = {}, delivery: Delivery | null = null): AdminView => ({
  dealers: new Map([
    [DEALER_A, { code: 'AUTOGO', delivery }],
    [DEALER_B, { code: 'PARTSAM', delivery }],
  ]),
  vin: 'JTNBE46K073012345',
  cars: new Map([[7, CAR]]),
  carsToConfirm: [],
  askPay: false,
  ...extra,
});

/** The lines with line `i` (0-based) in another status. */
const withStatus = (lines: OrderLine[], i: number, status: LineStatus): OrderLine[] =>
  lines.map((l, j) => (j === i ? { ...l, status } : l));

type Button = { text: string; callback_data?: string; style?: string };
/** The only part of an admin message that fits one Telegram message. */
const single = (parts: { text: string; markup: unknown }[]) => {
  assert.equal(parts.length, 1);
  return parts[0]!;
};
const rows = (markup: unknown): Button[][] => (markup as { inline_keyboard?: Button[][] } | undefined)?.inline_keyboard ?? [];
/** [text, callback_data, style] of every button, row by row. */
const buttons = (markup: unknown): [string, string, string | undefined][][] =>
  rows(markup).map((r) => r.map((b): [string, string, string | undefined] => [b.text, b.callback_data ?? '', b.style]));

// --- dealer message -----------------------------------------------------------

test('dealer message: only its own lines with its own price, buttons per sent line', () => {
  const m = dealerOrderMessage(order('paid', threeLines('sent')), DEALER_A);
  assert.match(m.text, /^🆕 Պատվեր №45 \(վճարված\)/);
  assert.match(m.text, /^1\. MEYLE 3003435120 — Датчик износа колодок задний$/m);
  assert.match(m.text, /^3\. FEBEST TSB-ACV40F — Втулка стабилизатора$/m);
  assert.ok(!/^2\./m.test(m.text), 'line 2 belongs to dealer B');
  assert.match(m.text, /Քանակ՝ 2 · Ձեր գինը՝ 12 000 ֏ × 2 = 24 000 ֏/);
  assert.match(m.text, /Քանակ՝ 1 · Ձեր գինը՝ 2 500 ֏$/m);
  assert.match(m.text, /Ընդամենը՝ 26 500 ֏/);
  assert.match(m.text, /Առկա՞ են։$/);
  assert.deepEqual(buttons(m.markup), [
    [[STAFF_TEXTS.allInStock, `da:45:${DEALER_A}`, 'success']],
    [
      ['1 ✅', 'la:501', 'success'],
      ['1 ❌', 'lr:501', 'danger'],
    ],
    [
      ['3 ✅', 'la:503', 'success'],
      ['3 ❌', 'lr:503', 'danger'],
    ],
  ]);
});

test('dealer message never shows customer data, customer prices or another dealer', () => {
  const o = order('paid', threeLines('sent'));
  const text = dealerOrderMessage(o, DEALER_A).text + dealerOrderMessage(o, DEALER_B).text;
  for (const secret of [
    '+37491123456',
    '91123456',
    'Комитас',
    'Armen',
    'armen_p',
    '@',
    formatAmd(13_200),
    formatAmd(26_400),
    formatAmd(2_750),
    formatAmd(16_500),
    'հավելագին',
    '10%',
    'JTNBE46K073012345',
    'VIN',
    'Toyota Camry',
    '4333009295', // what the customer searched
    'опель', // the customer's own words about the car
    'Հաճախորդ',
  ]) {
    assert.ok(!text.includes(secret), secret);
  }
  const a = dealerOrderMessage(o, DEALER_A).text;
  assert.ok(!a.includes('01010675') && !a.includes('ОПОРА'), 'dealer A sees no line of dealer B');
  const b = dealerOrderMessage(o, DEALER_B).text;
  assert.ok(!b.includes('3003435120') && !b.includes('TSB-ACV40F'), 'dealer B sees no line of dealer A');
  assert.match(b, /^2\. GMB 01010675 — ОПОРА ШАРОВАЯ GMB$/m, 'the dealer sees its real article');
});

test('dealer message after answers: answered lines show a mark instead of buttons', () => {
  let lines = withStatus(threeLines('sent'), 0, 'accepted');
  const m = dealerOrderMessage(order('paid', lines), DEALER_A);
  assert.match(m.text, /1\. MEYLE[^\n]*\n[^\n]*\n {3}✅/);
  assert.deepEqual(buttons(m.markup), [
    [[STAFF_TEXTS.allInStock, `da:45:${DEALER_A}`, 'success']],
    [
      ['3 ✅', 'la:503', 'success'],
      ['3 ❌', 'lr:503', 'danger'],
    ],
  ]);

  lines = withStatus(lines, 2, 'rejected');
  const done = dealerOrderMessage(order('paid', lines), DEALER_A);
  assert.equal(done.markup, undefined);
  assert.ok(done.text.includes(STAFF_TEXTS.lineRejectedMark));
  assert.ok(!done.text.includes('Առկա՞ են։'));
});

test('dealer message: 20 lines with 512-char titles fit one message', () => {
  const lines = Array.from({ length: 20 }, (_, i) => line(600 + i, i + 1, DEALER_A, { status: 'sent', title: 'Ж'.repeat(512) }));
  const m = dealerOrderMessage(order('paid', lines), DEALER_A);
  assert.ok(m.text.length <= MAX_MESSAGE_LENGTH, String(m.text.length));
  for (let i = 1; i <= 20; i++) assert.match(m.text, new RegExp(`^${i}\\. MEYLE 3003435120`, 'm'));
  assert.ok(rows(m.markup).flat().length <= 100);
});

// --- admin message ------------------------------------------------------------

test('admin message before payment: everything Jora needs, grouped by dealer', () => {
  const { text, markup } = single(adminOrderMessages(order('awaiting_payment', threeLines('pending')), view()));
  assert.match(text, /^🆕 Պատվեր №45 · ⏳ Սպասում է վճարման/);
  assert.match(text, /Հաճախորդ՝ Armen Petrosyan @armen_p/);
  assert.match(text, /Հեռախոս՝ \+37491123456/);
  assert.match(text, /Հասցե՝ Ереван, Комитас 5/);
  assert.match(text, /VIN: JTNBE46K073012345/);
  // Dealer groups in order of first position: AUTOGO (1, 3), then PARTSAM (2).
  const a = text.indexOf('Վաճառող AUTOGO');
  const b = text.indexOf('Վաճառող PARTSAM');
  assert.ok(a > 0 && b > a, 'AUTOGO group comes first');
  assert.ok(text.indexOf('1. MEYLE') > a && text.indexOf('3. FEBEST') > a && text.indexOf('3. FEBEST') < b);
  assert.ok(text.indexOf('2. GMB 01010675 — ОПОРА ШАРОВАЯ GMB') > b, 'the real article of dealer B');
  // Per line: what the customer searched, the car, both prices.
  assert.match(text, /Հաճախորդը փնտրել է՝ 4333009295 \(անալոգ\)/);
  assert.match(text, /🚗 Հաճախորդը գրել է՝ «2006 тив опель астра»/);
  assert.match(text, /🚗 Ըստ VIN-ի՝ Toyota Camry 2012, 2AR-FE \(NHTSA\)/);
  assert.match(text, /Վաճառողի գինը՝ 12 000 ֏ × 2 = 24 000 ֏/);
  assert.match(text, /Գինը հաճախորդի համար՝ 13 200 ֏ × 2 = 26 400 ֏ \(հավելագին 10%\)/);
  assert.match(text, /Վաճառողի գինը՝ 15 000 ֏\n/);
  // Totals: 24 000 + 15 000 + 2 500; 26 400 + 16 500 + 2 750.
  assert.match(text, /Ընդամենը վաճառողներին՝ 41 500 ֏/);
  assert.match(text, /Ընդամենը հաճախորդից՝ 45 650 ֏/);
  assert.ok(!text.includes('ծանուցված է'), 'no delivery state before payment');
  assert.deepEqual(buttons(markup), [
    [
      [STAFF_TEXTS.paidButton, 'op:45', 'success'],
      [STAFF_TEXTS.cancelOrderButton, 'ox:45', 'danger'],
    ],
  ]);
});

test('admin message: vehicle lines and the car the customer said was wrong, as today', () => {
  const lines = [
    line(511, 1, DEALER_A, { matchKind: 'vehicle', searchedCode: 'TOYOTA CAMRY 2012 · pads', chatVehicleId: 7 }),
    line(512, 2, DEALER_A, { matchKind: 'vehicle', searchedCode: 'OPEL ASTRA 2006 · hose', chatVehicleId: null }),
    line(513, 3, DEALER_A, { matchKind: 'analog_unverified', searchedCode: 'XYZ123' }),
  ];
  const cars = new Map([[7, { ...CAR, source: 'customer' as const, rejected: 'Toyota Corolla 2012 (vpic)' }]]);
  const { text } = single(adminOrderMessages(order('awaiting_payment', lines), view({ cars })));
  assert.match(text, /🚗 Ընտրված է ըստ VIN-ի՝ Toyota Camry 2012, 2AR-FE \(հաճախորդի խոսքով\)/);
  assert.match(text, /⚠️ Հաճախորդն ասել է, որ վերծանումը սխալ է՝ Toyota Corolla 2012 \(vpic\)/);
  assert.match(text, /⚠️ Ընտրված է ըստ մեքենայի՝ OPEL ASTRA 2006 · hose — ճշտեք VIN-ը/);
  assert.match(text, /⚠️ Հաճախորդը փնտրել է՝ XYZ123 \(չստուգված անալոգ — ստուգեք\)/);
  assert.ok(!text.includes('🚗 Ըստ VIN-ի'), 'a vehicle line names the car once');
});

test('admin message: a car to confirm gets its own button', () => {
  const one = single(adminOrderMessages(order('awaiting_payment', threeLines('pending')), view({ carsToConfirm: [7] })));
  assert.deepEqual(buttons(one.markup).slice(1), [[[STAFF_TEXTS.carConfirmButton, 'vc:45:7', 'success']]]);

  // Two cars: the button says which car.
  const cars = new Map([
    [7, CAR],
    [8, { label: 'BMW X5 2004', source: 'local' as const, rejected: null }],
  ]);
  const two = single(adminOrderMessages(order('awaiting_payment', threeLines('pending')), view({ cars, carsToConfirm: [7, 8] })));
  assert.deepEqual(buttons(two.markup).slice(1), [
    [[`${STAFF_TEXTS.carConfirmButton}: Toyota Camry 2012, 2AR-FE`, 'vc:45:7', 'success']],
    [[`${STAFF_TEXTS.carConfirmButton}: BMW X5 2004`, 'vc:45:8', 'success']],
  ]);
});

const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;

test('a cut never splits an emoji (button car label, article title)', () => {
  // The 30th character slot holds the first half of the emoji.
  const emojiCar = { label: `${'A'.repeat(29)}😀😀`, source: 'customer' as const, rejected: null };
  const cars = new Map([
    [7, CAR],
    [8, emojiCar],
  ]);
  const m = single(adminOrderMessages(order('awaiting_payment', threeLines('pending')), view({ cars, carsToConfirm: [7, 8] })));
  const label = buttons(m.markup).flat().find((b) => b[1] === 'vc:45:8')![0];
  assert.ok(!LONE_SURROGATE.test(label), label);
  assert.ok(label.endsWith(`${'A'.repeat(29)}…`), label);

  // Many long titles push the budget down to 50 / 100 / 200 where the emoji sits at the cut.
  for (const at of [49, 99, 199]) {
    const title = `${'Ж'.repeat(at)}😀${'Ж'.repeat(300)}`;
    const lines = Array.from({ length: 20 }, (_, i) => line(700 + i, i + 1, DEALER_A, { status: 'sent', title }));
    const text = dealerOrderMessage(order('paid', lines), DEALER_A).text;
    assert.ok(!LONE_SURROGATE.test(text), `at ${at}`);
  }
});

test('admin message asking to confirm the payment', () => {
  const m = single(adminOrderMessages(order('awaiting_payment', threeLines('pending')), view({ askPay: true, carsToConfirm: [7] })));
  assert.ok(m.text.endsWith(STAFF_TEXTS.askPay), m.text);
  assert.deepEqual(buttons(m.markup), [
    [
      [STAFF_TEXTS.askPayYes, 'opy:45', 'success'],
      [STAFF_TEXTS.back, 'opn:45', undefined],
    ],
  ]);
});

test('admin message after payment: line states, answer buttons, delivery to dealers', () => {
  const lines = withStatus(withStatus(threeLines('sent'), 1, 'rejected'), 2, 'accepted');
  const v = view({}, 'notified');
  v.dealers.set(DEALER_B, { code: 'PARTSAM', delivery: 'not_connected' });
  const m = single(adminOrderMessages(order('paid', lines), v));
  assert.match(m.text, /^🆕 Պատվեր №45 · 💰 Վճարված է/);
  assert.match(m.text, /Վաճառող AUTOGO — ծանուցված է/);
  assert.match(m.text, /Վաճառող PARTSAM — ⚠️ միացված չէ բոտին/);
  assert.match(m.text, /1\. MEYLE[\s\S]*?⏳ Սպասում է վաճառողի պատասխանին/);
  assert.match(m.text, /3\. FEBEST[\s\S]*?✅ Առկա է/);
  assert.match(m.text, /2\. GMB[\s\S]*?❌ Առկա չէ/);
  assert.deepEqual(buttons(m.markup), [
    [
      ['1 ✅', 'la:501', 'success'],
      ['1 ❌', 'lr:501', 'danger'],
    ],
    [
      [`2 ${STAFF_TEXTS.stillInStock}`, 'la:502', 'success'],
      [`2 ${STAFF_TEXTS.cancelLine}`, 'lx:502', 'danger'],
    ],
  ]);
});

test('admin message: a cancelled line leaves the totals; a done order has no buttons', () => {
  const lines = withStatus(threeLines('accepted'), 1, 'cancelled');
  const m = single(adminOrderMessages(order('confirmed', lines), view({}, 'failed')));
  assert.match(m.text, /^🆕 Պատվեր №45 · ✅ Հաստատված է/);
  assert.match(m.text, /Վաճառող PARTSAM — ⚠️ չհաջողվեց ուղարկել/);
  assert.match(m.text, /2\. GMB[\s\S]*?🚫 Չեղարկված է/);
  assert.match(m.text, /Ընդամենը վաճառողներին՝ 26 500 ֏/);
  assert.match(m.text, /Ընդամենը հաճախորդից՝ 29 150 ֏/);
  assert.equal(m.markup, undefined);
});

test('admin message: a cancelled order shows its lines and totals as they were', () => {
  const m = single(adminOrderMessages(order('cancelled', threeLines('cancelled'), { customerUsername: null, customerName: null }), view()));
  assert.match(m.text, /^🆕 Պատվեր №45 · ❌ Չեղարկված է/);
  assert.match(m.text, /Հաճախորդ՝ —\n/);
  assert.match(m.text, /Ընդամենը վաճառողներին՝ 41 500 ֏/);
  assert.equal(m.markup, undefined);
});

test('admin message: 20 lines with 300-char titles split into parts that fit', () => {
  const lines = Array.from({ length: 20 }, (_, i) =>
    line(700 + i, i + 1, i % 2 === 0 ? DEALER_A : DEALER_B, {
      status: 'sent',
      title: 'Ж'.repeat(300),
      matchKind: 'vehicle',
      searchedCode: 'S'.repeat(64),
      carText: 'C'.repeat(255),
      chatVehicleId: 100 + i,
    }),
  );
  const cars = new Map(lines.map((l) => [l.chatVehicleId!, { label: 'L'.repeat(120), source: 'customer' as const, rejected: 'R'.repeat(120) }]));
  const parts = adminOrderMessages(
    order('paid', lines, { address: 'A'.repeat(300), customerName: 'N'.repeat(255) }),
    view({ cars, carsToConfirm: [...cars.keys()] }, 'notified'),
  );
  assert.ok(parts.length > 1, 'needs more than one message');
  for (const p of parts) assert.ok(p.text.length <= MAX_MESSAGE_LENGTH, String(p.text.length));
  for (const p of parts.slice(0, -1)) assert.equal(p.markup, undefined, 'keyboard only on the last part');
  const last = parts.at(-1)!;
  const all = rows(last.markup).flat();
  assert.equal(all.length, 20 * 2 + 20, 'two answer buttons per line and one per car');
  assert.ok(all.length <= 100);
  for (const b of all) assert.ok(Buffer.byteLength(b.callback_data ?? '') <= 64);
  assert.match(parts[1]!.text, /^Պատվեր №45 \(շարունակություն\)/);
  const joined = parts.map((p) => p.text).join('\n');
  for (let i = 1; i <= 20; i++) assert.match(joined, new RegExp(`^${i}\\. MEYLE 3003435120`, 'm'));
  assert.match(last.text, /Ընդամենը հաճախորդից՝/);
});

test('callback data fits Telegram for the biggest ids', () => {
  const max = 4294967295;
  const lines = threeLines('sent').map((l) => ({ ...l, id: max, dealerId: max, chatVehicleId: max }));
  const o = order('paid', lines, { id: max });
  const cars = new Map([[max, CAR]]);
  const dealers = new Map([[max, { code: 'X', delivery: 'notified' as const }]]);
  const data = [
    ...rows(dealerOrderMessage(o, max).markup),
    ...rows(adminOrderMessages(o, { dealers, vin: null, cars, carsToConfirm: [max], askPay: false }).at(-1)!.markup),
    ...rows(adminOrderMessages({ ...o, status: 'awaiting_payment' }, { dealers, vin: null, cars, carsToConfirm: [max], askPay: false })[0]!.markup),
    ...rows(adminOrderMessages({ ...o, status: 'awaiting_payment' }, { dealers, vin: null, cars, carsToConfirm: [], askPay: true })[0]!.markup),
  ]
    .flat()
    .map((b) => b.callback_data ?? '');
  assert.ok(data.length > 0);
  for (const d of data) assert.ok(Buffer.byteLength(d) <= 64, d);
});

test('staff texts are Armenian', () => {
  assert.equal(STAFF_TEXTS.paidButton, '💰 Վճարված է');
  assert.equal(STAFF_TEXTS.cancelOrderButton, '❌ Չեղարկել');
  assert.equal(STAFF_TEXTS.askPay, 'Ուղարկե՞լ պատվերը վաճառողներին։');
  assert.equal(STAFF_TEXTS.askPayYes, 'Այո, ուղարկել');
  assert.equal(STAFF_TEXTS.back, 'Հետ');
  assert.equal(STAFF_TEXTS.allInStock, '✅ Ամբողջն առկա է');
  assert.equal(STAFF_TEXTS.stillInStock, '✅ Այնուամենայնիվ առկա է');
  assert.equal(STAFF_TEXTS.cancelLine, '🚫 Չեղարկել ապրանքը');
  assert.equal(STAFF_TEXTS.paidMark, '💰 Վճարված է');
  assert.equal(STAFF_TEXTS.lineAnswered, 'Պատվեր №{n}, ապրանք {p}․ վաճառողը պատասխանեց «{answer}»։');
  assert.ok(STAFF_TEXTS.lineCancelledNote.includes('{n}') && STAFF_TEXTS.lineCancelledNote.includes('{p}'));
  assert.equal(STAFF_TEXTS.customerCancelled, 'Պատվեր №{n}․ հաճախորդը չեղարկեց պատվերը։');
  assert.equal(STAFF_TEXTS.reminder, '⏰ Պատվեր №{n}․ {dealer}-ը 30 րոպեում չի պատասխանել։');
  // No Russian left in any staff text.
  for (const [key, text] of Object.entries(STAFF_TEXTS)) assert.doesNotMatch(text, /[А-Яа-яЁё]/, key);
});
