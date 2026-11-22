import { test } from 'node:test';
import assert from 'node:assert/strict';
import { formatAmd } from '../src/bot/format.ts';
import { TEXTS } from '../src/bot/texts.ts';
import type { CartItem } from '../src/cart/cart-store.ts';
import { cartMessage, cartTotal, mainButton, mainKeyboard, type CartLineView } from '../src/cart/messages.ts';
import type { PartView } from '../src/orders/messages.ts';

const NOW = new Date('2026-11-20T10:00:00Z');

const item = (id: number, offerId: number, qty: number, extra: Partial<CartItem> = {}): CartItem => ({
  id,
  chatId: -100,
  offerId,
  qty,
  searchLogId: 1,
  searchedCode: '3003435120',
  matchKind: 'exact',
  customerTitle: null,
  chatVehicleId: null,
  carText: null,
  addedAt: NOW,
  updatedAt: NOW,
  ...extra,
});

const EXACT: PartView = {
  brand: 'MEYLE',
  codeRaw: '3003435120',
  title: 'Датчик износа колодок задний',
  matchKind: 'exact',
  searchLogId: 1,
  searchedCode: '3003435120',
  customerTitle: 'колодки задние',
};

const ANALOG: PartView = {
  brand: 'TOYOTA',
  codeRaw: 'ZZ48818',
  title: 'ВТУЛКА СТАБИЛИЗАТОРА ZZ48818',
  matchKind: 'analog',
  searchLogId: 2,
  searchedCode: '4881821050',
  customerTitle: 'втулка стабилизатора',
};

const LINE1: CartLineView = { item: item(11, 7, 2, { chatVehicleId: 5 }), part: EXACT, carLabel: 'BMW X5 2004', unitPriceAmd: 12000 };
const LINE2: CartLineView = {
  item: item(12, 8, 1, { matchKind: 'analog', carText: '2006 тив опель астра' }),
  part: ANALOG,
  carLabel: null,
  unitPriceAmd: 15000,
};

type Button = { text: string; callback_data: string; style?: string };
const rows = (markup: unknown): Button[][] => (markup as { inline_keyboard: Button[][] }).inline_keyboard;
const buttons = (markup: unknown): Button[] => rows(markup).flat();

test('cart with two lines: numbered parts, car, line totals and the total', () => {
  const { text } = cartMessage([LINE1, LINE2], 'ru');
  assert.equal(
    text,
    [
      '🛒 Корзина',
      '1. MEYLE 3003435120 — колодки задние',
      '   🚗 BMW X5 2004',
      '   2 × 12 000 ֏ = 24 000 ֏',
      '2. 4881821050 · TOYOTA — втулка стабилизатора',
      '   🚗 «2006 тив опель астра»',
      '   1 × 15 000 ֏ = 15 000 ֏',
      'Итого: 39 000 ֏',
    ].join('\n'),
  );
  assert.equal(cartTotal([LINE1, LINE2]), 39000);
});

test('cart keyboard: ➖ · number and quantity · ➕ · 🗑 per line, then a green checkout button', () => {
  const kb = rows(cartMessage([LINE1, LINE2], 'ru').markup);
  const q1 = LINE1.item.qty;
  const q2 = LINE2.item.qty;
  assert.deepEqual(
    kb.map((r) => r.map((b) => [b.text, b.callback_data])),
    [
      [['➖', 'c:ru:11:m'], [`1️⃣ · ${q1} шт`, 'c:n'], ['➕', 'c:ru:11:p'], ['🗑', 'c:ru:11:x']],
      [['➖', 'c:ru:12:m'], [`2️⃣ · ${q2} шт`, 'c:n'], ['➕', 'c:ru:12:p'], ['🗑', 'c:ru:12:x']],
      [[TEXTS.checkoutButton.ru, 'c:ru:go']],
    ],
  );
  assert.equal(TEXTS.checkoutButton.ru, '✅ Оформить');
  assert.equal(kb[2]?.[0]?.style, 'success');
});

test('a line that is not available: shown as such, only 🗑, not in the total', () => {
  const gone = { ...LINE2, unitPriceAmd: null };
  const { text, markup } = cartMessage([LINE1, gone], 'ru');
  assert.ok(text.includes('2. 4881821050 · TOYOTA — втулка стабилизатора\n   🚗 «2006 тив опель астра»\n   нет в наличии'), text);
  assert.ok(text.endsWith('Итого: 24 000 ֏'), text);
  assert.ok(!text.includes('15 000'), text);
  assert.deepEqual(rows(markup)[1]?.map((b) => [b.text, b.callback_data]), [
    ['2️⃣ · нет в наличии', 'c:n'],
    ['🗑', 'c:ru:12:x'],
  ]);
  assert.equal(cartTotal([LINE1, gone]), 24000);
});

test('no checkout button when nothing in the cart is available', () => {
  const { markup } = cartMessage([{ ...LINE1, unitPriceAmd: null }], 'ru');
  assert.deepEqual(rows(markup).map((r) => r.map((b) => b.callback_data)), [['c:n', 'c:ru:11:x']]);
});

test('empty cart: the empty text and no keyboard', () => {
  const msg = cartMessage([], 'ru');
  assert.equal(msg.text, TEXTS.cartEmpty.ru);
  assert.equal(msg.text, 'Корзина пуста. Напишите код детали или что нужно.');
  assert.equal(msg.markup, undefined);
});

test('cart is in the requested language', () => {
  const { text, markup } = cartMessage([LINE1], 'hy');
  assert.ok(text.startsWith(TEXTS.cartTitle.hy), text);
  assert.deepEqual(buttons(markup).map((b) => b.callback_data), ['c:hy:11:m', 'c:n', 'c:hy:11:p', 'c:hy:11:x', 'c:hy:go']);
  assert.equal(buttons(markup)[1]?.text, `1️⃣ · ${LINE1.item.qty} հատ`);
});

test('no car line when neither a VIN car nor the customer words are known', () => {
  const { text } = cartMessage([{ ...LINE1, carLabel: null }], 'ru');
  assert.ok(!text.includes('🚗'), text);
});

test('analog line shows the searched code and our brand, never the dealer article or description', () => {
  const part: PartView = {
    brand: 'GMB',
    codeRaw: '01010675',
    title: 'ОПОРА ШАРОВАЯ 01010675',
    matchKind: 'analog',
    searchLogId: 9,
    searchedCode: '4333009295',
    customerTitle: 'Опора шаровая',
  };
  const { text } = cartMessage([{ ...LINE2, part }], 'ru');
  assert.ok(text.includes('1. 4333009295 · GMB — Опора шаровая'), text);
  assert.ok(!text.includes('01010675'), text);
  // Without our name the dealer description is still never used.
  const bare = cartMessage([{ ...LINE2, part: { ...part, customerTitle: null } }], 'ru').text;
  assert.ok(bare.includes('1. 4333009295 · GMB\n'), bare);
  assert.ok(!bare.includes('01010675') && !bare.includes('ОПОРА'), bare);
});

test('a long part name is cut to 100 characters', () => {
  const long = 'Ա'.repeat(300);
  const { text } = cartMessage([{ ...LINE1, part: { ...EXACT, customerTitle: long } }], 'hy');
  assert.ok(text.includes(`${'Ա'.repeat(100)}…`), text);
  assert.ok(!text.includes('Ա'.repeat(101)), text);
});

test('20 lines with very long names and car words fit one Telegram message', () => {
  const worst: PartView = {
    brand: 'B'.repeat(64),
    codeRaw: 'ZZ1',
    title: 'Д'.repeat(512),
    matchKind: 'analog',
    searchLogId: 4294967295,
    searchedCode: 'C'.repeat(64),
    customerTitle: 'Ա'.repeat(512),
  };
  for (const part of [{ ...EXACT, customerTitle: 'Ա'.repeat(300) }, worst]) {
    const lines: CartLineView[] = Array.from({ length: 20 }, (_, i) => ({
      item: item(4294967295 - i, 7, 99, { carText: 'Ք'.repeat(255) }),
      part,
      carLabel: null,
      unitPriceAmd: 99_999_999,
    }));
    for (const lang of ['hy', 'ru', 'en'] as const) {
      const { text, markup } = cartMessage(lines, lang);
      assert.ok(text.length <= 4096, `${lang}: ${text.length}`);
      assert.ok(text.endsWith(TEXTS.cartTotal[lang].replace('{total}', formatAmd(20 * 99 * 99_999_999))), text.slice(-80));
      const all = buttons(markup);
      assert.ok(all.length <= 100, String(all.length));
      for (const b of all) assert.ok(Buffer.byteLength(b.callback_data) <= 64, b.callback_data);
    }
  }
});

// --- reply keyboard ----------------------------------------------------------

test('mainKeyboard: cart with the line count (none when empty) and my orders, persistent and resized', () => {
  const rows = (lang: 'hy' | 'ru' | 'en', n: number) => mainKeyboard(lang, n).keyboard.map((r) => r.map((b) => (typeof b === 'string' ? b : b.text)));
  assert.deepEqual(rows('ru', 3), [['🛒 Корзина (3)', '📦 Мои заказы']]);
  assert.deepEqual(rows('ru', 0), [['🛒 Корзина', '📦 Мои заказы']]);
  assert.deepEqual(rows('en', 1), [['🛒 Cart (1)', '📦 My orders']]);
  const kb = mainKeyboard('hy', 2);
  assert.equal(kb.is_persistent, true);
  assert.equal(kb.resize_keyboard, true);
});

test('mainButton knows every label in every language, with or without a count', () => {
  for (const lang of ['hy', 'ru', 'en'] as const) {
    for (const n of [0, 1, 20]) {
      const [cart, orders] = mainKeyboard(lang, n).keyboard[0]!.map((b) => (typeof b === 'string' ? b : b.text));
      assert.deepEqual(mainButton(cart!), { button: 'cart', lang });
      assert.deepEqual(mainButton(orders!), { button: 'orders', lang });
    }
  }
  for (const text of ['корзина', '🛒 Корзина (x)', '🛒 Корзина (3', '🛒 Корзина 3', '🛒 В корзину', 'Мои заказы', '📦 Мои заказы please']) {
    assert.equal(mainButton(text), null, text);
  }
});

test('line numbers above 9 are keycap digits; 20 lines stay within 100 buttons', () => {
  const many = Array.from({ length: 20 }, (_, i) => ({ ...LINE1, item: { ...LINE1.item, id: 100 + i } }));
  const kb = rows(cartMessage(many, 'en').markup);
  assert.equal(kb[11]?.[1]?.text, `1️⃣2️⃣ · ${LINE1.item.qty} pcs`);
  assert.ok(kb.flat().length <= 100, `${kb.flat().length} buttons`);
});
