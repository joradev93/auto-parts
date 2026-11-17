import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeBrand, normalizeCode } from '../src/lib/normalize.ts';

test('normalizeCode uppercases and strips separators', () => {
  assert.equal(normalizeCode('o-3002'), 'O3002');
  assert.equal(normalizeCode(' ST56243-1AA0A '), 'ST562431AA0A');
  assert.equal(normalizeCode('34 35 1 165 580'), '34351165580');
  assert.equal(normalizeCode('0101.0675'), '01010675');
  assert.equal(normalizeCode('A/000_420#30'), 'A00042030');
});

test('normalizeCode keeps leading zeros', () => {
  assert.equal(normalizeCode('01010675'), '01010675');
});

test('normalizeCode accepts numbers from Excel cells', () => {
  assert.equal(normalizeCode(11531486703), '11531486703');
});

test('normalizeCode maps Cyrillic look-alike letters to Latin', () => {
  // "О3002" typed with Cyrillic О, "СТ" with Cyrillic С and Т
  assert.equal(normalizeCode('О3002'), 'O3002');
  assert.equal(normalizeCode('ст562431аа0а'), 'CT562431AA0A');
});

test('normalizeCode returns empty string for empty input', () => {
  assert.equal(normalizeCode(''), '');
  assert.equal(normalizeCode(' - . '), '');
});

test('normalizeBrand trims, collapses spaces and uppercases', () => {
  assert.equal(normalizeBrand('Febi'), 'FEBI');
  assert.equal(normalizeBrand('  quinton   hazell '), 'QUINTON HAZELL');
  assert.equal(normalizeBrand('H+B Jakoparts'), 'H+B JAKOPARTS');
  assert.equal(normalizeBrand('Hyundai/Kia'), 'HYUNDAI/KIA');
});
