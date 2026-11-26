import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TEXTS } from '../src/bot/texts.ts';
import type { CartItem } from '../src/cart/cart-store.ts';
import { cartMessage, type CartLineView } from '../src/cart/messages.ts';
import {
  CAR_SOURCE,
  ORDER_TEXTS,
  STAFF_TEXTS,
  carLine,
  cardMarkup,
  customerData,
  customerPartLines,
  cutText,
  fill,
  addedCardMarkup,
  isCancelText,
  promptMessage,
  rejectedLine,
  searchedLine,
  shownLines,
  summaryKey,
  withSupport,
  type PartView,
} from '../src/orders/messages.ts';
import type { OrderHeader } from '../src/orders/order-store.ts';

const NOW = new Date('2026-11-20T10:00:00Z');

const HEADER: OrderHeader = {
  id: 57,
  chatId: -100,
  lang: 'ru',
  status: 'confirm',
  phone: '+37491123456',
  address: 'Ереван, Комитас 5, кв 12',
  customerName: 'Armen Petrosyan',
  customerUsername: 'armen_p',
  placedAt: null,
  paidAt: null,
  paidByChatId: null,
  cancelledAt: null,
  summaryShown: null,
};

const EXACT: PartView = {
  brand: 'MEYLE',
  codeRaw: '3003435120',
  title: 'Датчик износа колодок задний',
  matchKind: 'exact',
  searchLogId: 1, // a confirmed exact match: the customer searched this code
  searchedCode: '3003435120',
  customerTitle: null,
};

const ANALOG: PartView = {
  brand: 'GMB',
  codeRaw: '01010675',
  title: 'ОПОРА ШАРОВАЯ 01010675',
  matchKind: 'analog',
  searchLogId: 9,
  searchedCode: '4333009295',
  customerTitle: 'Опора шаровая',
};

const item = (id: number, offerId: number, qty: number, extra: Partial<CartItem> = {}): CartItem => ({
  id,
  chatId: -100,
  offerId,
  qty,
  searchLogId: 1,
  searchedCode: null,
  matchKind: 'exact',
  customerTitle: null,
  chatVehicleId: null,
  carText: null,
  addedAt: NOW,
  updatedAt: NOW,
  ...extra,
});

const LINES: CartLineView[] = [
  { item: item(11, 7, 2, { chatVehicleId: 5 }), part: EXACT, carLabel: 'BMW X5 2004', unitPriceAmd: 5250 },
  { item: item(12, 8, 1, { carText: '2006 тив опель астра' }), part: ANALOG, carLabel: null, unitPriceAmd: 15000 },
];

type Button = { text: string; callback_data?: string; style?: string };
const buttonData = (markup: unknown): string[] =>
  ((markup as { inline_keyboard: Button[][] }).inline_keyboard ?? []).flat().map((b) => b.callback_data ?? '');
/** [callback_data or text, style] of every button, row by row. */
const styles = (markup: unknown): [string, string | undefined][] =>
  ((markup as { inline_keyboard?: Button[][] }).inline_keyboard ?? (markup as { keyboard: Button[][] }).keyboard)
    .flat()
    .map((b): [string, string | undefined] => [b.callback_data ?? b.text, b.style]);

test('every order text exists in all three languages', () => {
  for (const [key, byLang] of Object.entries(ORDER_TEXTS)) {
    for (const lang of ['hy', 'ru', 'en'] as const) {
      assert.ok((byLang as Record<string, string>)[lang]?.trim(), `${key}.${lang} is empty`);
    }
  }
});

test('the quantity step and the single-order texts are gone', () => {
  for (const key of ['askQty', 'qtyOtherButton', 'askQtyNumber', 'qtyTooMany', 'editQtyButton', 'received', 'accepted', 'rejected']) {
    assert.ok(!(key in ORDER_TEXTS), key);
  }
  assert.ok(!('orderButton' in TEXTS));
});

// --- customer part lines (leak rules) --------------------------------------------

test('customer part lines: confirmed exact shows the article and our name, else the dealer description', () => {
  assert.deepEqual(customerPartLines(EXACT), ['MEYLE 3003435120', 'Датчик износа колодок задний']);
  assert.deepEqual(customerPartLines({ ...EXACT, customerTitle: 'Արգելակային տվիչ' }), ['MEYLE 3003435120', 'Արգելակային տվիչ']);
});

test('customer part lines: an analog shows the customer code and our brand only', () => {
  const lines = customerPartLines(ANALOG);
  assert.deepEqual(lines, ['4333009295', 'GMB', 'Опора шаровая']);
  assert.ok(!lines.join('\n').includes('01010675'));
  assert.deepEqual(customerPartLines({ ...ANALOG, matchKind: 'analog_unverified', customerTitle: null }), ['4333009295', 'GMB']);
});

test('customer part lines: unconfirmed exact and vehicle lines show the brand and our name only', () => {
  assert.deepEqual(customerPartLines({ ...EXACT, searchLogId: null, searchedCode: null, customerTitle: 'Датчик износа' }), ['MEYLE', 'Датчик износа']);
  const vehicle: PartView = { ...EXACT, matchKind: 'vehicle', searchedCode: 'TOYOTA 4RUNNER 2010 · ball joint', customerTitle: 'Опора' };
  assert.deepEqual(customerPartLines(vehicle), ['MEYLE', 'Опора']);
});

test('customer part lines: a name over 100 characters is cut', () => {
  const [, name] = customerPartLines({ ...EXACT, customerTitle: 'x'.repeat(300) });
  assert.equal(name, `${'x'.repeat(100)}…`);
  assert.equal(customerPartLines({ ...EXACT, customerTitle: 'y'.repeat(100) })[1], 'y'.repeat(100));
});

test('car line: the VIN car, else the customer words in quotes, else none', () => {
  assert.equal(carLine('BMW X5 2004', null), '🚗 BMW X5 2004');
  assert.equal(carLine('BMW X5 2004', 'опель'), '🚗 BMW X5 2004');
  assert.equal(carLine(null, '2006 тив опель астра'), '🚗 «2006 тив опель астра»');
  assert.equal(carLine(null, null), null);
});

// --- card button ---------------------------------------------------------------

test('card button: "add to cart", green, carries the offer, language and search', () => {
  const kb = cardMarkup(7, 'ru', 55);
  assert.deepEqual(styles(kb), [['ca:7:ru:55', 'success']]);
  assert.equal((kb.inline_keyboard[0]?.[0] as Button).text, '🛒 В корзину');
  assert.deepEqual(buttonData(cardMarkup(7, 'hy', null)), ['ca:7:hy']);
});

test('card buttons after adding: "add to cart" stays (adds one more), "in cart · open" below it', () => {
  const kb = addedCardMarkup(7, 'ru', 55);
  assert.deepEqual(styles(kb), [['ca:7:ru:55', 'success'], ['co:ru', undefined]]);
  assert.equal(kb.inline_keyboard.length, 2);
  assert.equal((kb.inline_keyboard[0]?.[0] as Button).text, '🛒 В корзину');
  assert.equal((kb.inline_keyboard[1]?.[0] as Button).text, '✅ В корзине · Открыть');
  assert.deepEqual(buttonData(addedCardMarkup(7, 'hy', null)), ['ca:7:hy', 'co:hy']);
});

// --- checkout summary ----------------------------------------------------------

test('summary lists every line with its car, the total, phone, address and the payment note', () => {
  const { text } = promptMessage('summary', HEADER, LINES);
  assert.equal(
    text,
    [
      'Заказ:',
      '1. MEYLE 3003435120 — Датчик износа колодок задний',
      '   🚗 BMW X5 2004',
      '   2 × 5 250 ֏ = 10 500 ֏',
      '2. 4333009295 · GMB — Опора шаровая',
      '   🚗 «2006 тив опель астра»',
      '   1 × 15 000 ֏ = 15 000 ֏',
      'Итого: 25 500 ֏',
      'Телефон: +37491123456',
      'Адрес: Ереван, Комитас 5, кв 12',
      'Оплата и доставка: с вами свяжутся.',
    ].join('\n'),
  );
  assert.ok(!text.includes('01010675'), 'analog article must not reach the customer');
});

test('summary buttons: confirm green with the summary key, edit blue, cancel red', () => {
  const key = summaryKey(HEADER, shownLines(LINES));
  assert.deepEqual(styles(promptMessage('summary', HEADER, LINES).markup), [
    [`o:57:ok:${key}`, 'success'],
    ['o:57:ed', 'primary'],
    ['o:57:x', 'danger'],
  ]);
});

test('summary is in the order language', () => {
  const { text } = promptMessage('summary', { ...HEADER, lang: 'hy' }, LINES);
  assert.ok(text.includes(ORDER_TEXTS.paymentNote.hy) && text.includes(TEXTS.cartTotal.hy.replace('{total}', '25 500 ֏')), text);
});

test('shown lines: what the summary showed, available lines only', () => {
  const gone: CartLineView = { ...LINES[1]!, unitPriceAmd: null };
  assert.deepEqual(shownLines([LINES[0]!, gone]), [{ cartItemId: 11, offerId: 7, qty: 2, customerPriceAmd: 5250 }]);
});

test('summary key changes with a line quantity, a unit price, the phone or the address', () => {
  const shown = shownLines(LINES);
  const key = summaryKey(HEADER, shown);
  assert.match(key, /^[0-9a-f]{8}$/);
  assert.equal(summaryKey({ ...HEADER, status: 'awaiting_payment' } as OrderHeader, shown), key);
  const changed = (i: number, change: object) => shown.map((l, j) => (j === i ? { ...l, ...change } : l));
  for (const [what, k] of [
    ['qty', summaryKey(HEADER, changed(1, { qty: 2 }))],
    ['price', summaryKey(HEADER, changed(0, { customerPriceAmd: 5300 }))],
    ['line removed', summaryKey(HEADER, shown.slice(0, 1))],
    ['phone', summaryKey({ ...HEADER, phone: '+37491000000' }, shown)],
    ['address', summaryKey({ ...HEADER, address: 'Гюмри' }, shown)],
  ] as const) {
    assert.notEqual(k, key, what);
  }
});

test('edit menu offers phone and address only, plus back', () => {
  assert.deepEqual(buttonData(promptMessage('editMenu', HEADER, LINES).markup), ['o:57:ep', 'o:57:ea', 'o:57:bk']);
  for (const [, style] of styles(promptMessage('editMenu', HEADER, LINES).markup)) assert.equal(style, undefined);
});

test('address prompts carry a red cancel button', () => {
  for (const p of ['askAddress', 'badAddress'] as const) {
    const msg = promptMessage(p, HEADER, []);
    assert.equal(msg.text, ORDER_TEXTS[p].ru);
    assert.deepEqual(styles(msg.markup), [['o:57:x', 'danger']]);
  }
});

test('contact prompt uses a reply keyboard with request_contact', () => {
  for (const p of ['askContact', 'badPhone'] as const) {
    const json = JSON.parse(JSON.stringify(promptMessage(p, HEADER, []).markup));
    assert.equal(json.keyboard[0][0].request_contact, true);
    assert.equal(json.keyboard[0][0].text, ORDER_TEXTS.sendPhoneButton.ru);
    assert.equal(json.keyboard[1][0].text, ORDER_TEXTS.cancelButton.ru);
    assert.equal(json.resize_keyboard, true);
  }
});

test('cancel label is recognised in every language, with or without the emoji', () => {
  for (const lang of ['hy', 'ru', 'en'] as const) assert.ok(isCancelText(ORDER_TEXTS.cancelButton[lang]));
  assert.ok(isCancelText(' отмена '));
  assert.ok(!isCancelText('Ереван, Комитас 5'));
});

// --- support line --------------------------------------------------------------

test('support line is appended only when the support phone is set', () => {
  const placed = fill(ORDER_TEXTS.orderPlaced.ru, { n: 45, total: '39 000 ֏' });
  assert.equal(placed, 'Заказ №45 оформлен. Итого 39 000 ֏. Мы свяжемся с вами для оплаты.');
  assert.equal(
    withSupport(placed, 'ru', '+374 10 123456'),
    `${placed}\n\nВопросы, изменения или отмена оплаченного заказа — звоните: +374 10 123456`,
  );
  assert.equal(withSupport(placed, 'ru', null), placed);
  assert.equal(withSupport(placed, 'ru', ''), placed);
  assert.ok(withSupport('x', 'hy', '+374 10 123456').endsWith(fill(ORDER_TEXTS.supportLine.hy, { phone: '+374 10 123456' })));
});

test('a summary prefix is rendered inside the 4096 budget', () => {
  const worst: PartView = { ...EXACT, brand: 'B'.repeat(64), title: 'Д'.repeat(512), customerTitle: 'Ա'.repeat(512), searchedCode: 'C'.repeat(64) };
  const lines: CartLineView[] = Array.from({ length: 20 }, (_, i) => ({
    item: item(100 + i, 7, 99, { carText: 'Ք'.repeat(255) }),
    part: worst,
    carLabel: null,
    unitPriceAmd: 99_999_999,
  }));
  for (const lang of ['hy', 'ru', 'en'] as const) {
    const prefix = ORDER_TEXTS.priceOrStockChanged[lang];
    const { text } = promptMessage('summary', { ...HEADER, lang }, lines, prefix);
    assert.ok(text.startsWith(`${prefix}\n\n`), text.slice(0, 80));
    assert.ok(text.length <= 4096, `${lang}: ${text.length}`);
  }
  assert.ok(!promptMessage('summary', HEADER, LINES).text.startsWith(ORDER_TEXTS.priceOrStockChanged.ru));
});

test('cutText never splits a surrogate pair', () => {
  assert.equal(cutText('abc', 5), 'abc');
  assert.equal(cutText('abcdef', 3), 'abc…');
  // Cut between the two halves of an emoji: the half is dropped.
  assert.equal(cutText('ab😀cd', 3), 'ab…');
  assert.equal(cutText('ab😀cd', 4), 'ab😀…');
  const { text } = cartMessage([{ ...LINES[0]!, part: { ...EXACT, customerTitle: `${'a'.repeat(99)}😀😀` } }], 'ru');
  assert.ok(text.includes(`${'a'.repeat(99)}…`), text);
  assert.ok(!/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/.test(text), text);
});

// --- callback data -------------------------------------------------------------

test('callback data fits Telegram', () => {
  const max = 4294967295;
  const big: CartLineView[] = LINES.map((l) => ({ ...l, item: { ...l.item, id: max, offerId: max } }));
  const all = [
    ...buttonData(cardMarkup(max, 'hy', max)),
    ...buttonData(addedCardMarkup(max, 'hy', max)),
    customerData(max, 'bk'),
    ...buttonData(promptMessage('summary', { ...HEADER, id: max }, big).markup),
    ...buttonData(promptMessage('editMenu', { ...HEADER, id: max }, big).markup),
  ];
  for (const d of all) assert.ok(Buffer.byteLength(d) <= 64, d);
  assert.equal(customerData(57, 'ep'), 'o:57:ep');
});

// --- helpers kept for the staff messages (Task 7) ------------------------------

test('staff helpers: the "customer searched" lines', () => {
  assert.deepEqual(searchedLine(ANALOG, null), ['Հաճախորդը փնտրել է՝ 4333009295 (անալոգ)']);
  assert.deepEqual(searchedLine({ ...ANALOG, matchKind: 'analog_unverified' }, null), [
    '⚠️ Հաճախորդը փնտրել է՝ 4333009295 (չստուգված անալոգ — ստուգեք)',
  ]);
  assert.deepEqual(searchedLine(EXACT, null), []);
  const car = { label: 'Toyota Camry 2012, 2AR-FE', source: 'customer' as const, rejected: 'Toyota Camry 2012 (vpic)' };
  assert.deepEqual(searchedLine({ matchKind: 'vehicle', searchedCode: 'X' }, car), [
    '🚗 Ընտրված է ըստ VIN-ի՝ Toyota Camry 2012, 2AR-FE (հաճախորդի խոսքով)',
    '⚠️ Հաճախորդն ասել է, որ վերծանումը սխալ է՝ Toyota Camry 2012 (vpic)',
  ]);
  assert.deepEqual(searchedLine({ matchKind: 'vehicle', searchedCode: 'TOYOTA 4RUNNER 2010 · ball joint' }, null), [
    '⚠️ Ընտրված է ըստ մեքենայի՝ TOYOTA 4RUNNER 2010 · ball joint — ճշտեք VIN-ը',
  ]);
  assert.deepEqual(rejectedLine({ ...car, rejected: null }), []);
  assert.equal(CAR_SOURCE.vpic, 'NHTSA');
  assert.equal(STAFF_TEXTS.carConfirmButton, '✅ Մեքենան ճիշտ է');
});
