import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseAiConfig } from '../src/ai/config.ts';
import { parseSupportPhone } from '../src/config.ts';

test('parseAiConfig defaults', () => {
  assert.deepEqual(parseAiConfig({}), {
    model: 'claude-haiku-5-5',
    thinking: true,
    effort: 'low',
    idleMinutes: 30,
    dailyTurnsPerChat: 50,
    maxMessagesPerConversation: 40,
    supportPhone: null,
  });
});

test('parseAiConfig reads values', () => {
  const c = parseAiConfig({
    AI_MODEL: 'claude-sonnet-5-5',
    AI_THINKING: 'off',
    AI_EFFORT: 'medium',
    AI_IDLE_MINUTES: '10',
    AI_DAILY_TURNS_PER_CHAT: '5',
  });
  assert.equal(c.model, 'claude-sonnet-5-5');
  assert.equal(c.thinking, false);
  assert.equal(c.effort, 'medium');
  assert.equal(c.idleMinutes, 10);
  assert.equal(c.dailyTurnsPerChat, 5);
});

test('parseAiConfig rejects invalid values', () => {
  assert.throws(() => parseAiConfig({ AI_THINKING: 'yes' }), /AI_THINKING/);
  assert.throws(() => parseAiConfig({ AI_EFFORT: 'max' }), /AI_EFFORT/); // disabled thinking needs high or below
  assert.throws(() => parseAiConfig({ AI_IDLE_MINUTES: '0' }), /AI_IDLE_MINUTES/);
  assert.throws(() => parseAiConfig({ AI_DAILY_TURNS_PER_CHAT: '-1' }), /AI_DAILY_TURNS_PER_CHAT/);
});

test('parseAiConfig reads the support phone', () => {
  const env = { SUPPORT_PHONE: '+374 10 123456' };
  assert.equal(parseAiConfig(env).supportPhone, parseSupportPhone(env));
  assert.equal(parseAiConfig(env).supportPhone, '+374 10 123456');
});
