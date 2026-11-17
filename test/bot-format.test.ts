import { test } from 'node:test';
import assert from 'node:assert/strict';
import { codeCandidate, formatAmd, formatCard, hasDigit, isSingleWord } from '../src/bot/format.ts';

test('codeCandidate returns normalized code for code-like text', () => {
  assert.equal(codeCandidate('300-343-5120'), '3003435120');
  assert.equal(codeCandidate('opel astra'), 'OPELASTRA');
  assert.equal(codeCandidate('о-3002'), 'O3002'); // Cyrillic о typed on Russian layout
});

test('codeCandidate rejects too short, too long, commands and real words in other scripts', () => {
  assert.equal(codeCandidate('ab'), null);
  assert.equal(codeCandidate('2006 tiv opel astra kalodka'), null); // 23 chars
  assert.equal(codeCandidate('/help'), null);
  assert.equal(codeCandidate('արգելակ'), null);
  assert.equal(codeCandidate('колодки'), null); // would normalize to 'KOOK' without the letter check
});

test('isSingleWord', () => {
  assert.equal(isSingleWord(' O-3002 '), true);
  assert.equal(isSingleWord('opel astra'), false);
});

test('formatAmd adds thousands separator', () => {
  assert.equal(formatAmd(840), '840 ֏');
  assert.equal(formatAmd(1500), '1 500 ֏');
  assert.equal(formatAmd(150000), '150 000 ֏');
});

test('formatCard ru', () => {
  const r = { offerId: 7, brand: 'MEYLE', codeRaw: '3003435120', title: 'Сигнализатор', priceAmd: 840 };
  assert.equal(formatCard(r, 'ru'), 'MEYLE 3003435120\nСигнализатор\n840 ֏ · в наличии');
});

test('formatCard without title has no empty line', () => {
  const r = { offerId: 7, brand: 'SAKURA', codeRaw: 'A-1190', title: null, priceAmd: 1500 };
  assert.equal(formatCard(r, 'en'), 'SAKURA A-1190\n1 500 ֏ · in stock');
});

test('hasDigit tells codes from plain words for the search log', () => {
  assert.equal(hasDigit('3003435120'), true);
  assert.equal(hasDigit('O3002'), true);
  assert.equal(hasDigit('BAREV'), false);
  assert.equal(hasDigit('KALODKA'), false);
});
