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
