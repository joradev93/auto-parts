import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseMarkupPercent } from '../src/config.ts';

test('parseMarkupPercent defaults to 15', () => {
  assert.equal(parseMarkupPercent(undefined), 15);
  assert.equal(parseMarkupPercent(''), 15);
});

test('parseMarkupPercent accepts numbers', () => {
  assert.equal(parseMarkupPercent('5'), 5);
  assert.equal(parseMarkupPercent('12.5'), 12.5);
  assert.equal(parseMarkupPercent('0'), 0);
});

test('parseMarkupPercent rejects invalid values', () => {
  assert.throws(() => parseMarkupPercent('abc'), /DEFAULT_MARKUP_PERCENT/);
  assert.throws(() => parseMarkupPercent('-5'), /DEFAULT_MARKUP_PERCENT/);
});
