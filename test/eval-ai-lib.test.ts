import { test } from 'node:test';
import assert from 'node:assert/strict';
import { asksForVin, costUsd, detectScript, greetsUninvited, mentionsPrice } from '../scripts/eval-ai-lib.ts';

test('detectScript picks the main script of a reply', () => {
  assert.equal(detectScript('Ուղարկեք մասի կոդը (MEYLE 3003435120)'), 'hy');
  assert.equal(detectScript('Пришлите код детали или VIN'), 'ru');
  assert.equal(detectScript('Please send the part code'), 'en');
  assert.equal(detectScript('12345'), null);
});

test('mentionsPrice finds price words and the dram sign', () => {
  assert.equal(mentionsPrice('840 ֏'), true);
  assert.equal(mentionsPrice('цена 840 драм'), true);
  assert.equal(mentionsPrice('գինը 840 դրամ'), true);
  assert.equal(mentionsPrice('costs 840 AMD'), true);
  assert.equal(mentionsPrice('Ուղարկեք կոդը'), false);
  // "դրամական անդորրագիր" = cash receipt, not a price
  assert.equal(mentionsPrice('կոդը կա դրամական անդորրագրի վրա'), false);
  assert.equal(mentionsPrice('1 500 դրամ'), true);
});

test('costUsd uses Haiku 5.5 rates', () => {
  // 1M input $0.10, 1M output $0.50, 1M cache read $0.01, 1M cache write (5 min) $0.125
  assert.equal(
    costUsd({ inputTokens: 1_000_000, outputTokens: 1_000_000, cacheReadTokens: 1_000_000, cacheWriteTokens: 1_000_000 }),
    0.735,
  );
});

test('asksForVin finds a request for the VIN in any language', () => {
  assert.equal(asksForVin('Пришлите, пожалуйста, код детали или VIN-номер автомобиля'), true);
  assert.equal(asksForVin('Խնդրում ենք ուղարկել պահեստամասի կոդը կամ մեքենայի VIN-ը'), true);
  assert.equal(asksForVin('Please send the part code or the vin.'), true);
  assert.equal(asksForVin('Пришлите, пожалуйста, код детали.'), false);
  assert.equal(asksForVin('Пришлите VIN машины.'), true);
  // Talking about the VIN the customer sent is not asking for it.
  assert.equal(asksForVin('Ձեր VIN-ով հաստատված մեքենայի համար գտանք երկու գնդային հոդ։ Եթե պետք է, ուղարկեք պահեստամասի կոդը։'), false);
  assert.equal(asksForVin('Деталь подобрана по вашему VIN.'), false);
});

test('greetsUninvited: a reply that opens with a greeting the customer did not start', () => {
  assert.equal(greetsUninvited('Yuan Plus', 'Բարև։ Ձեր մեքենան BYD Yuan Plus 2024 է։'), true);
  assert.equal(greetsUninvited('нужны колодки', 'Здравствуйте! Нашёл два варианта.'), true);
  assert.equal(greetsUninvited('brake pads', 'Hello, I found two options.'), true);
  assert.equal(greetsUninvited('barev, kalodka unes?', 'Բարև։ Ահա տարբերակները։'), false);
  assert.equal(greetsUninvited('Привет, есть колодки?', 'Здравствуйте! Вот что нашёл.'), false);
  assert.equal(greetsUninvited('Yuan Plus', 'Շնորհակալություն, մեքենան պահպանված է։'), false);
});
