import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TEXTS } from '../src/bot/texts.ts';
import { TELEGRAM_MAX_TEXT, fallbackText, splitForTelegram } from '../src/bot/reply.ts';

test('splitForTelegram keeps short text whole', () => {
  assert.deepEqual(splitForTelegram('abc'), ['abc']);
});

test('splitForTelegram splits long text under the limit', () => {
  const words = Array.from({ length: 1500 }, (_, i) => `word${i}`).join(' '); // ~11k chars
  const chunks = splitForTelegram(words);
  assert.ok(chunks.length >= 3);
  for (const c of chunks) assert.ok(c.length <= TELEGRAM_MAX_TEXT, `chunk of ${c.length}`);
  assert.equal(chunks.join(' '), words); // split at spaces, nothing lost
});

test('splitForTelegram cuts a text without spaces', () => {
  const chunks = splitForTelegram('x'.repeat(5000));
  assert.deepEqual(
    chunks.map((c) => c.length),
    [4096, 904],
  );
});

test('fallbackText maps outcomes', () => {
  assert.equal(fallbackText('ok', 'hy', true), null);
  assert.equal(fallbackText('limit', 'hy', false), TEXTS.aiLimit.hy);
  for (const o of ['error', 'refusal', 'loop_cap'] as const) {
    assert.equal(fallbackText(o, 'ru', false), TEXTS.aiUnavailable.ru);
  }
});

test('fallbackText never leaves the customer without a reply', () => {
  assert.equal(fallbackText('ok', 'en', false), TEXTS.aiUnavailable.en);
});

test('fallbackText stays quiet when the customer already got text or cards', () => {
  for (const o of ['error', 'refusal', 'loop_cap'] as const) {
    assert.equal(fallbackText(o, 'hy', true), null);
  }
  assert.equal(fallbackText('limit', 'hy', true), TEXTS.aiLimit.hy);
});
