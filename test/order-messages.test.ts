import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  ORDER_TEXTS,
  adminOrderText,
  cardMarkup,
  customerData,
  dealerAnswerMarkup,
  dealerOrderText,
  isCancelText,
  promptMessage,
  staffMarkup,
  summaryKey,
  summaryText,
} from '../src/orders/messages.ts';
import type { Order } from '../src/orders/order-store.ts';

const ORDER: Order = {
  id: 57,
  chatId: 100,
  lang: 'ru',
  status: 'confirm',
  offerId: 7,
  dealerId: 1,
  productId: 3,
  brand: 'MEYLE',
  codeRaw: '3003435120',
  codeNorm: '3003435120',
  title: 'Датчик износа колодок задний',
  qty: 2,
  dealerPriceAmd: 5000,
  markupPercent: 5,
  customerPriceAmd: 5250,
  phone: '+37491123456',
  address: 'Ереван, Комитас 5, кв 12',
  customerName: 'Armen Petrosyan',
  customerUsername: 'armen_p',
  sentAt: null,
  answeredByChatId: null,
  searchLogId: 1, // a confirmed exact match: the customer searched this code
  searchedCode: '3003435120',
  matchKind: 'exact',
  customerTitle: null,
  chatVehicleId: null,
};

const buttonData = (markup: unknown): string[] =>
  ((markup as { inline_keyboard: { callback_data: string }[][] }).inline_keyboard ?? []).flat().map((b) => b.callback_data);

test('every order text exists in all three languages', () => {
  for (const [key, byLang] of Object.entries(ORDER_TEXTS)) {
    for (const lang of ['hy', 'ru', 'en'] as const) {
      assert.ok((byLang as Record<string, string>)[lang]?.trim(), `${key}.${lang} is empty`);
    }
  }
});

test('summary shows part, total, phone, address and the payment note', () => {
  const text = summaryText(ORDER);
  for (const part of [
    'MEYLE 3003435120',
    'Датчик износа колодок задний',
    '2 × 5 250 ֏ = 10 500 ֏',
    '+37491123456',
    'Ереван, Комитас 5, кв 12',
    'Оплата и доставка: с вами свяжутся.',
  ]) {
    assert.ok(text.includes(part), `missing "${part}" in:\n${text}`);
  }
  assert.ok(!text.includes('5 000'), 'dealer price must not reach the customer');
});

test('summary is in the order language', () => {
  assert.ok(summaryText({ ...ORDER, lang: 'hy' }).includes(ORDER_TEXTS.paymentNote.hy));
});

test('dealer message has his price and no customer data', () => {
  const text = dealerOrderText(ORDER);
  for (const part of ['Заказ №57', 'MEYLE 3003435120', 'Датчик износа колодок задний', 'Количество: 2', 'Ваша цена: 5 000 ֏ × 2 = 10 000 ֏']) {
    assert.ok(text.includes(part), `missing "${part}" in:\n${text}`);
  }
  for (const secret of ['+37491123456', 'Комитас', 'Armen', 'armen_p', '5 250', '10 500']) {
    assert.ok(!text.includes(secret), `dealer must not see "${secret}"`);
  }
});

test('admin message has everything', () => {
  const text = adminOrderText(ORDER, 'ZZ_A', 'notified');
  for (const part of [
    'Заказ №57 — ZZ_A',
    'Количество: 2',
    'Цена дилера: 5 000 ֏ × 2 = 10 000 ֏',
    'Цена клиенту: 5 250 ֏ × 2 = 10 500 ֏ (наценка 5%)',
    'Клиент: Armen Petrosyan @armen_p',
    'Телефон: +37491123456',
    'Адрес: Ереван, Комитас 5, кв 12',
    'Дилер: уведомлён',
  ]) {
    assert.ok(text.includes(part), `missing "${part}" in:\n${text}`);
  }
  assert.ok(adminOrderText(ORDER, 'ZZ_A', 'not_connected').includes('Дилер: ⚠️ не подключён к боту'));
  assert.ok(adminOrderText(ORDER, 'ZZ_A', 'failed').includes('Дилер: ⚠️ не удалось отправить'));
  assert.ok(adminOrderText({ ...ORDER, markupPercent: 12.5 }, 'ZZ_A', 'notified').includes('(наценка 12.5%)'));
  assert.ok(adminOrderText({ ...ORDER, customerUsername: null }, 'ZZ_A', 'notified').includes('Клиент: Armen Petrosyan\n'));
});

test('callback data fits Telegram', () => {
  const all = [
    ...buttonData(cardMarkup(4294967295, 'hy', 4294967295)),
    customerData(4294967295, 'bk'),
    ...buttonData(promptMessage('summary', { ...ORDER, id: 4294967295 }).markup),
    ...buttonData(dealerAnswerMarkup(4294967295)),
  ];
  for (const d of all) assert.ok(Buffer.byteLength(d) <= 64, d);
  assert.deepEqual(buttonData(cardMarkup(7, 'hy', null)), ['order:7:hy']);
  assert.deepEqual(buttonData(cardMarkup(7, 'hy', 55)), ['order:7:hy:55']);
  assert.deepEqual(buttonData(dealerAnswerMarkup(57)), ['da:57', 'dr:57']);
  assert.equal(customerData(57, 'q2'), 'o:57:q2');
});

test('quantity, summary and edit prompts carry the order buttons', () => {
  assert.deepEqual(buttonData(promptMessage('askQty', ORDER).markup), ['o:57:q1', 'o:57:q2', 'o:57:q4', 'o:57:qo', 'o:57:x']);
  assert.deepEqual(buttonData(promptMessage('qtyTooMany', ORDER).markup), ['o:57:q1', 'o:57:q2', 'o:57:q4', 'o:57:qo', 'o:57:x']);
  assert.deepEqual(buttonData(promptMessage('summary', ORDER).markup), [`o:57:ok:${summaryKey(ORDER)}`, 'o:57:ed', 'o:57:x']);
  assert.deepEqual(buttonData(promptMessage('editMenu', ORDER).markup), ['o:57:eq', 'o:57:ep', 'o:57:ea', 'o:57:bk']);
  assert.deepEqual(buttonData(promptMessage('askAddress', ORDER).markup), ['o:57:x']);
  assert.equal(promptMessage('summary', ORDER).text, summaryText(ORDER));
  assert.equal(promptMessage('askQty', ORDER).text, ORDER_TEXTS.askQty.ru);
});

test('contact prompt uses a reply keyboard with request_contact', () => {
  for (const p of ['askContact', 'badPhone'] as const) {
    const json = JSON.parse(JSON.stringify(promptMessage(p, ORDER).markup));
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

test('summary key changes with what the summary shows', () => {
  const key = summaryKey(ORDER);
  assert.match(key, /^[0-9a-f]{8}$/);
  assert.equal(summaryKey({ ...ORDER, status: 'sent' }), key);
  for (const change of [{ qty: 4 }, { phone: '+37491000000' }, { address: 'Гюмри' }, { customerPriceAmd: 5300 }]) {
    assert.notEqual(summaryKey({ ...ORDER, ...change }), key, JSON.stringify(change));
  }
});

const ANALOG: Order = {
  ...ORDER,
  brand: 'GMB',
  codeRaw: '01010675',
  title: 'ОПОРА ШАРОВАЯ 01010675',
  searchLogId: 9,
  searchedCode: '4333009295',
  matchKind: 'analog',
  customerTitle: 'Опора шаровая',
};

test('summary for an analog shows the customer code and our brand only', () => {
  const text = summaryText(ANALOG);
  assert.ok(text.includes('4333009295\nGMB\nОпора шаровая'), text);
  assert.ok(!text.includes('01010675'), text);
});

test('admin line for analog and unverified analog; dealer text unchanged', () => {
  assert.ok(adminOrderText(ANALOG, 'ZZ_A', 'notified').includes('Клиент искал: 4333009295 (аналог)'));
  assert.ok(
    adminOrderText({ ...ANALOG, matchKind: 'analog_unverified' }, 'ZZ_A', 'notified').includes(
      '⚠️ Клиент искал: 4333009295 (непроверенный аналог — проверьте)',
    ),
  );
  assert.ok(!adminOrderText(ORDER, 'ZZ_A', 'notified').includes('Клиент искал'));
  assert.ok(dealerOrderText(ANALOG).includes('GMB 01010675'));
  assert.ok(!dealerOrderText(ANALOG).includes('4333009295'));
});

test('summary of an unconfirmed order shows the brand and name, not the dealer article', () => {
  const text = summaryText({ ...ORDER, searchLogId: null, searchedCode: null, customerTitle: 'Датчик износа' });
  assert.ok(text.includes('MEYLE\nДатчик износа'), text);
  assert.ok(!text.includes('3003435120') && !text.includes('Датчик износа колодок задний'), text);
});

test('admin lines for a vehicle order and the VIN', () => {
  const vehicle: Order = { ...ORDER, matchKind: 'vehicle', searchedCode: 'TOYOTA 4RUNNER 2010 · ball joint', customerTitle: 'Опора' };
  const text = adminOrderText(vehicle, 'ZZ_A', 'notified', 'JTEBU5JR0A5000002');
  assert.ok(text.includes('⚠️ Подобрано по машине: TOYOTA 4RUNNER 2010 · ball joint — уточните VIN'), text);
  assert.ok(text.includes('VIN: JTEBU5JR0A5000002'), text);
  assert.ok(!adminOrderText(ORDER, 'ZZ_A', 'notified', null).includes('VIN:'));
  const summary = summaryText(vehicle);
  assert.ok(summary.includes('MEYLE\nОпора') && !summary.includes('3003435120') && !summary.includes('4RUNNER'), summary);
});

test('admin lines for an order with the car from the VIN', () => {
  const vehicle: Order = { ...ORDER, matchKind: 'vehicle', searchedCode: 'TOYOTA CAMRY 2012 · brake pads', customerTitle: 'Колодки' };
  const car = { label: 'Toyota Camry 2012, 2AR-FE', source: 'vpic' as const, rejected: null };
  const text = adminOrderText(vehicle, 'ZZ_A', 'notified', '4T1BF1FK0CU123456', car);
  assert.ok(text.includes('🚗 Подобрано по VIN: Toyota Camry 2012, 2AR-FE (NHTSA)'), text);
  assert.ok(!text.includes('уточните VIN'), text);
  assert.ok(text.includes('VIN: 4T1BF1FK0CU123456'), text);
  const src = (source: 'admin' | 'customers' | 'customer') => adminOrderText(vehicle, 'ZZ_A', 'notified', null, { ...car, source });
  assert.ok(src('admin').includes('(подтверждено)'));
  assert.ok(src('customers').includes('(2 клиента)'));
  assert.ok(src('customer').includes('(со слов клиента)'));
  const rejected = adminOrderText(vehicle, 'ZZ_A', 'notified', null, { ...car, source: 'customer', rejected: 'Toyota Camry 2012 (vpic)' });
  assert.ok(rejected.includes('⚠️ Клиент сказал, что расшифровка неверна: Toyota Camry 2012 (vpic)'), rejected);
  const exact = adminOrderText(ORDER, 'ZZ_A', 'notified', '4T1BF1FK0CU123456', car);
  assert.ok(exact.includes('VIN: 4T1BF1FK0CU123456\n🚗 По VIN: Toyota Camry 2012, 2AR-FE (NHTSA)'), exact);
  assert.ok(!exact.includes('Подобрано'), exact);
});

// --- button colors (Bot API 9.4 `style`) ---------------------------------------

/** [callback_data or text, style] of every button, row by row. */
const styles = (markup: unknown): [string, string | undefined][] =>
  (
    (markup as { inline_keyboard?: { text: string; callback_data?: string; style?: string }[][] }).inline_keyboard ??
    (markup as { keyboard: { text: string; style?: string }[][] }).keyboard
  )
    .flat()
    .map((b: { text: string; callback_data?: string; style?: string }): [string, string | undefined] => [b.callback_data ?? b.text, b.style]);

test('card order button is green', () => {
  assert.deepEqual(styles(cardMarkup(7, 'ru', 55)), [['order:7:ru:55', 'success']]);
});

test('dealer answer: accept green, out of stock red', () => {
  assert.deepEqual(styles(dealerAnswerMarkup(57)), [
    ['da:57', 'success'],
    ['dr:57', 'danger'],
  ]);
});

test('admin "car is right" button is green', () => {
  assert.deepEqual(styles(staffMarkup({ id: 57, status: 'accepted' }, true, true)), [['vc:57', 'success']]);
});

test('summary: confirm green, edit blue, cancel red', () => {
  const [confirm, edit, cancel] = styles(promptMessage('summary', ORDER).markup);
  assert.equal(confirm?.[1], 'success');
  assert.deepEqual(edit, [customerData(57, 'ed'), 'primary']);
  assert.deepEqual(cancel, [customerData(57, 'x'), 'danger']);
});

test('quantity buttons stay default; cancel is red', () => {
  assert.deepEqual(styles(promptMessage('askQty', ORDER).markup), [
    [customerData(57, 'q1'), undefined],
    [customerData(57, 'q2'), undefined],
    [customerData(57, 'q4'), undefined],
    [customerData(57, 'qo'), undefined],
    [customerData(57, 'x'), 'danger'],
  ]);
  assert.deepEqual(styles(promptMessage('askAddress', ORDER).markup), [[customerData(57, 'x'), 'danger']]);
});

test('edit menu and the reply keyboard stay default', () => {
  for (const [, style] of styles(promptMessage('editMenu', ORDER).markup)) assert.equal(style, undefined);
  for (const [, style] of styles(promptMessage('askContact', ORDER).markup)) assert.equal(style, undefined);
});

test('summary of a confirmed exact order shows our name in the customer language; staff see the dealer description', () => {
  const o = { ...ORDER, lang: 'hy' as const, customerTitle: 'Արգելակային կոճղակների մաշվածության տվիչ' };
  const summary = summaryText(o);
  assert.ok(summary.includes('MEYLE 3003435120\nԱրգելակային կոճղակների մաշվածության տվիչ'), summary);
  assert.doesNotMatch(summary, /Датчик износа/);
  assert.ok(adminOrderText(o, 'ZZ_A', 'notified').includes('Датчик износа колодок задний'));
  assert.ok(dealerOrderText(o).includes('Датчик износа колодок задний'));
});
