import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseMarkupPercent, parseSearchLimits, parseSupportPhone } from '../src/config.ts';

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

test('parseSearchLimits defaults to 10 per hour and 30 per day', () => {
  assert.deepEqual(parseSearchLimits({}), { perHour: 10, perDay: 30 });
  assert.deepEqual(parseSearchLimits({ SEARCH_LIMIT_PER_HOUR: '', SEARCH_LIMIT_PER_DAY: ' ' }), { perHour: 10, perDay: 30 });
  assert.deepEqual(parseSearchLimits({ SEARCH_LIMIT_PER_HOUR: '5', SEARCH_LIMIT_PER_DAY: '50' }), { perHour: 5, perDay: 50 });
});

test('parseSearchLimits rejects non-positive or non-integer values', () => {
  for (const bad of ['0', '-1', '2.5', 'abc']) {
    assert.throws(() => parseSearchLimits({ SEARCH_LIMIT_PER_HOUR: bad }), /SEARCH_LIMIT_PER_HOUR/);
    assert.throws(() => parseSearchLimits({ SEARCH_LIMIT_PER_DAY: bad }), /SEARCH_LIMIT_PER_DAY/);
  }
});

test('parseSupportPhone: unset or blank means no support phone', () => {
  assert.equal(parseSupportPhone({}), null);
  assert.equal(parseSupportPhone({ SUPPORT_PHONE: '  ' }), null);
});

test('parseSupportPhone: trims and keeps the value as written', () => {
  assert.equal(parseSupportPhone({ SUPPORT_PHONE: ' +374 10 123456 ' }), '+374 10 123456');
});

test('parseSupportPhone rejects text and too long values', () => {
  assert.throws(() => parseSupportPhone({ SUPPORT_PHONE: 'call me' }), /Invalid SUPPORT_PHONE/);
  assert.throws(() => parseSupportPhone({ SUPPORT_PHONE: '1'.repeat(31) }), /Invalid SUPPORT_PHONE/);
});
