import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createAnthropicClient } from '../src/ai/client.ts';

test('createAnthropicClient requires ANTHROPIC_API_KEY', () => {
  assert.throws(() => createAnthropicClient({}), /ANTHROPIC_API_KEY/);
  assert.throws(() => createAnthropicClient({ ANTHROPIC_API_KEY: '  ' }), /ANTHROPIC_API_KEY/);
});

test('createAnthropicClient uses a short timeout and one retry', () => {
  const client = createAnthropicClient({ ANTHROPIC_API_KEY: 'sk-ant-test' });
  assert.equal(client.timeout, 30_000);
  assert.equal(client.maxRetries, 1);
  assert.equal(client.apiKey, 'sk-ant-test');
});
