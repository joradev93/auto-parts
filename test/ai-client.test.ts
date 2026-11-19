import { test } from 'node:test';
import assert from 'node:assert/strict';
import type Anthropic from '@anthropic-ai/sdk';
import { createAnthropicClient, streamingMessagesApi } from '../src/ai/client.ts';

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

test('streamingMessagesApi passes text deltas and resolves with the final message', async () => {
  const final = { id: 'msg_1' } as unknown as Anthropic.Messages.Message;
  let seenParams: unknown;
  const fakeClient = {
    messages: {
      stream: (params: unknown) => {
        seenParams = params;
        let onText: (d: string) => void = () => undefined;
        return {
          on: (event: string, fn: (d: string) => void) => {
            if (event === 'text') onText = fn;
          },
          finalMessage: async () => {
            onText('Բա');
            onText('րև');
            return final;
          },
        };
      },
    },
  } as unknown as Anthropic;
  const deltas: string[] = [];
  const params = { model: 'm', max_tokens: 1, messages: [] };
  const msg = await streamingMessagesApi(fakeClient).stream(params, (d) => deltas.push(d));
  assert.equal(msg, final);
  assert.equal(seenParams, params);
  assert.deepEqual(deltas, ['Բա', 'րև']);
});
