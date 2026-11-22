import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Context } from 'grammy';
import { clientLang } from '../src/bot/texts.ts';

const ctxWith = (language_code?: string) => ({ from: { language_code } }) as unknown as Context;

test('clientLang keeps Russian clients in Russian', () => {
  assert.equal(clientLang(ctxWith('ru')), 'ru');
  assert.equal(clientLang(ctxWith('ru-RU')), 'ru');
});

test('clientLang answers in Armenian for every other or missing language', () => {
  assert.equal(clientLang(ctxWith('hy')), 'hy');
  assert.equal(clientLang(ctxWith('en')), 'hy');
  assert.equal(clientLang(ctxWith('en-US')), 'hy');
  assert.equal(clientLang(ctxWith('de')), 'hy');
  assert.equal(clientLang(ctxWith(undefined)), 'hy');
  assert.equal(clientLang({} as Context), 'hy');
});

test('every text exists in all three languages', async () => {
  const { TEXTS } = await import('../src/bot/texts.ts');
  for (const [key, byLang] of Object.entries(TEXTS)) {
    for (const lang of ['hy', 'ru', 'en'] as const) {
      assert.ok((byLang as Record<string, string>)[lang]?.trim(), `${key}.${lang} is empty`);
    }
  }
});

test('new AI texts exist and Armenian uses Armenian letters', async () => {
  const { TEXTS } = await import('../src/bot/texts.ts');
  const t = TEXTS as Record<string, Record<string, string>>;
  for (const key of ['textOnly', 'aiUnavailable', 'aiLimit', 'vehicleAlertVin', 'vinConfirm', 'vinYes', 'vinNo', 'vinAskModel', 'vinAskModelYear', 'vinAskCar', 'vinWrongAskCar', 'vinBadCheck']) {
    assert.match(t[key]?.hy ?? '', /[Ա-֏]/, `${key}.hy`);
  }
});

test('the VIN "no" button is short', async () => {
  const { TEXTS } = await import('../src/bot/texts.ts');
  assert.deepEqual(TEXTS.vinNo, { hy: '✏️ Ոչ', ru: '✏️ Нет', en: '✏️ No' });
});

test('textLang: the language of a short customer text', async () => {
  const { textLang } = await import('../src/bot/texts.ts');
  assert.equal(textLang('нужен наконечник рулевой тяги'), 'ru');
  assert.equal(textLang('Ունե՞ք արգելակային կոճղակներ'), 'hy');
  assert.equal(textLang('need a stabilizer link'), 'en');
  assert.equal(textLang('Do you have brake pads for it?'), 'en');
  assert.equal(textLang('sharavoy unes?'), 'hy'); // Armenian in Latin letters
  assert.equal(textLang('nakonechnik'), 'hy');
  assert.equal(textLang(''), null);
  assert.equal(textLang('  4 '), null);
});

test('cart, menu and order texts exist in all three languages; Armenian uses Armenian letters', async () => {
  const { TEXTS } = await import('../src/bot/texts.ts');
  const { ORDER_TEXTS } = await import('../src/orders/messages.ts');
  const t = TEXTS as Record<string, Record<string, string>>;
  const o = ORDER_TEXTS as Record<string, Record<string, string>>;
  const textKeys = [
    'cartButton', 'inCartButton', 'addedToCart', 'removedFromCart', 'ordersButton', 'noMoreStock', 'cartFull', 'cartTitle', 'cartEmpty', 'cartTotal',
    'notAvailable', 'pieces', 'checkoutButton', 'menuCart', 'menuOrders', 'menuSupport', 'supportReply',
  ];
  const orderKeys = [
    'orderPlaced', 'orderPaid', 'orderConfirmed', 'orderCancelled', 'priceOrStockChanged', 'supportLine',
    'historyTitle', 'historyEmpty', 'orderTitle', 'stateAwaitingPayment', 'stateAtDealers', 'stateConfirmed', 'stateCancelled',
    'lineWaiting', 'lineAtDealer', 'lineAccepted', 'lineChecking', 'lineCancelled', 'partsOne', 'partsFew', 'partsMany',
    'repeatButton', 'cancelOrderButton', 'repeatResult', 'repeatAdded', 'dailyLimit',
  ];
  for (const [table, keys] of [[t, textKeys], [o, orderKeys]] as const) {
    for (const key of keys) {
      for (const lang of ['hy', 'ru', 'en']) assert.ok(table[key]?.[lang]?.trim(), `${key}.${lang} is empty`);
      assert.match(table[key]?.hy ?? '', /[Ա-֏]/, `${key}.hy`);
    }
  }
  // Placeholders survive in every language.
  for (const [key, ph] of [['cartTotal', '{total}'], ['supportReply', '{phone}']] as const) {
    for (const lang of ['hy', 'ru', 'en']) assert.ok(t[key]?.[lang]?.includes(ph), `${key}.${lang}`);
  }
  for (const [key, phs] of [
    ['orderPlaced', ['{n}', '{total}']], ['orderPaid', ['{n}']], ['orderConfirmed', ['{n}', '{parts}']], ['orderCancelled', ['{n}']],
    ['supportLine', ['{phone}']], ['orderTitle', ['{n}']], ['repeatResult', ['{added}', '{gone}']], ['repeatAdded', ['{added}']],
    ['partsOne', ['{n}']], ['partsFew', ['{n}']], ['partsMany', ['{n}']],
  ] as const) {
    for (const lang of ['hy', 'ru', 'en']) for (const ph of phs) assert.ok(o[key]?.[lang]?.includes(ph), `${key}.${lang} ${ph}`);
  }
  assert.equal(o.supportLine?.ru, 'Вопросы, изменения или отмена оплаченного заказа — звоните: {phone}');
  assert.equal(o.repeatResult?.ru, '{added} добавлено, {gone} уже нет в наличии.');
  assert.equal(o.repeatAdded?.ru, '{added} добавлено.');
});
