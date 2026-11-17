import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseOrderConfig } from '../src/orders/config.ts';

test('empty or missing admin secret turns admin linking off', () => {
  assert.deepEqual(parseOrderConfig({}), { adminLinkSecret: null });
  assert.deepEqual(parseOrderConfig({ ADMIN_LINK_SECRET: '  ' }), { adminLinkSecret: null });
});

test('valid admin secret is kept', () => {
  assert.deepEqual(parseOrderConfig({ ADMIN_LINK_SECRET: 'abcDEF123_-abcde' }), { adminLinkSecret: 'abcDEF123_-abcde' });
  assert.equal(parseOrderConfig({ ADMIN_LINK_SECRET: 'a'.repeat(58) }).adminLinkSecret, 'a'.repeat(58));
});

test('invalid admin secret fails fast', () => {
  for (const bad of ['short', 'has space in the secret', 'a'.repeat(59), 'кириллица-секрет-123']) {
    assert.throws(() => parseOrderConfig({ ADMIN_LINK_SECRET: bad }), /ADMIN_LINK_SECRET/, bad);
  }
});
