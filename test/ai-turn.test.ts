// AI turn loop with a fake Claude client (no network, no cost) and the local
// MySQL from .env inside a rolled-back transaction.
import { after, afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import Anthropic from '@anthropic-ai/sdk';
import type { PoolConnection, ResultSetHeader } from 'mysql2/promise';
import { pool } from '../src/db.ts';
import type { AiConfig } from '../src/ai/config.ts';
import { appendMessages, getActiveConversation } from '../src/ai/conversation-store.ts';
import { systemPrompt } from '../src/ai/system-prompt.ts';
import { TOOLS } from '../src/ai/tools.ts';
import { buildRequest, promptVersion, runAiTurn, type AiTurnDeps, type MessagesApi } from '../src/ai/turn.ts';

const SYSTEM_PROMPT = systemPrompt(null);
const CHAT = -999003;
const NOW = new Date('2026-11-17T12:00:00Z');
const CONFIG: AiConfig = {
  model: 'claude-haiku-5-5',
  thinking: true,
  effort: 'low',
  idleMinutes: 30,
  dailyTurnsPerChat: 50,
  maxMessagesPerConversation: 40,
  supportPhone: null,
};

type Params = Anthropic.Messages.MessageCreateParamsNonStreaming;
type Step = Anthropic.Messages.Message | Error;

/** Scripted streaming client: each text block of a response is streamed as two deltas. */
class FakeApi implements MessagesApi {
  calls: Params[] = [];
  constructor(private steps: Step[]) {}
  async stream(params: Params, onText: (delta: string) => void): Promise<Anthropic.Messages.Message> {
    this.calls.push(structuredClone(params));
    const step = this.steps.shift();
    if (!step) throw new Error('FakeApi: no scripted response left');
    if (step instanceof Error) throw step;
    for (const block of step.content) {
      if (block.type !== 'text') continue;
      const half = Math.ceil(block.text.length / 2);
      onText(block.text.slice(0, half));
      onText(block.text.slice(half));
    }
    return step;
  }
}

const message = (stop_reason: Anthropic.Messages.StopReason, content: unknown[]): Anthropic.Messages.Message =>
  ({
    id: 'msg_test',
    type: 'message',
    role: 'assistant',
    model: 'claude-haiku-5-5',
    content,
    stop_reason,
    stop_sequence: null,
    usage: { input_tokens: 100, output_tokens: 20, cache_read_input_tokens: 50, cache_creation_input_tokens: 0 },
  }) as unknown as Anthropic.Messages.Message;

const text = (t: string) => ({ type: 'text', text: t });
const thinking = { type: 'thinking', thinking: '', signature: 'sig-1' };
const toolUse = (id: string, name: string, input: unknown) => ({
  type: 'tool_use',
  id,
  name,
  input,
  caller: { type: 'direct' },
});
const search = (id: string, code: string) => toolUse(id, 'search_by_code', { code, reply_language: 'hy' });

let conn: PoolConnection;
const deps = (api: MessagesApi, config: AiConfig = CONFIG): AiTurnDeps => ({
  api,
  conn,
  config,
  defaultMarkupPercent: 15,
  now: () => NOW,
});

beforeEach(async () => {
  conn = await pool.getConnection();
  await conn.beginTransaction();
  const [d] = await conn.query<ResultSetHeader>(
    "INSERT INTO dealers (code, name, markup_percent) VALUES ('ZZ_TURN', 'ZZ', 5)",
  );
  const [p] = await conn.query<ResultSetHeader>(
    "INSERT INTO products (brand, code_norm, code_raw, description) VALUES ('ZZTEST', 'ZZT001', 'ZZT-001', 'Колодки')",
  );
  await conn.query(
    'INSERT INTO offers (dealer_id, product_id, qty, price_amd, synced_at) VALUES (?, ?, 3, 800, NOW())',
    [d.insertId, p.insertId],
  );
});

afterEach(async () => {
  await conn.rollback();
  conn.release();
});

after(async () => {
  await pool.end();
});

/** Every assistant tool_use must be answered by tool_result blocks in the next message. */
function assertValidHistory(messages: Anthropic.Messages.MessageParam[]) {
  assert.equal(messages[0]?.role, 'user');
  messages.forEach((m, i) => {
    if (m.role !== 'assistant' || typeof m.content === 'string') return;
    const ids = m.content.filter((b) => b.type === 'tool_use').map((b) => (b as { id: string }).id);
    if (ids.length === 0) return;
    const next = messages[i + 1];
    assert.ok(next && next.role === 'user' && Array.isArray(next.content), `tool_use at ${i} not answered`);
    const answered = (next.content as { type: string; tool_use_id?: string }[])
      .filter((b) => b.type === 'tool_result')
      .map((b) => b.tool_use_id);
    assert.deepEqual(answered.sort(), ids.sort());
  });
}

test('buildRequest uses config', () => {
  const history: Anthropic.Messages.MessageParam[] = [{ role: 'user', content: 'hi' }];
  const on = buildRequest(CONFIG, history);
  assert.equal(on.model, 'claude-haiku-5-5');
  assert.equal(on.max_tokens, 2048);
  assert.deepEqual(on.thinking, { type: 'adaptive' });
  assert.deepEqual(on.output_config, { effort: 'low' });
  assert.deepEqual((on as { cache_control?: unknown }).cache_control, { type: 'ephemeral' });
  assert.equal(on.tools, TOOLS);
  assert.deepEqual(on.system, [{ type: 'text', text: SYSTEM_PROMPT }]);
  assert.equal(on.tool_choice, undefined);
  assert.equal(on.messages, history);

  const off = buildRequest({ ...CONFIG, thinking: false, effort: 'medium' }, history);
  assert.deepEqual(off.thinking, { type: 'disabled' });
  assert.deepEqual(off.output_config, { effort: 'medium' });
});

test('plain answer: one call, text returned, history has user+assistant', async () => {
  const api = new FakeApi([message('end_turn', [thinking, text('Ուղարկեք կոդը')])]);
  const r = await runAiTurn(deps(api), CHAT, 'kalodka');
  assert.equal(r.outcome, 'ok');
  assert.equal(r.text, 'Ուղարկեք կոդը');
  assert.equal(api.calls.length, 1);
  assert.deepEqual(api.calls[0]?.messages, [{ role: 'user', content: 'kalodka' }]);
});

test('tool loop: tool_use -> end_turn, cards collected, 2 calls', async () => {
  const api = new FakeApi([
    message('tool_use', [search('t1', 'ZZT-001')]),
    message('end_turn', [text('Գտա')]),
  ]);
  const r = await runAiTurn(deps(api), CHAT, 'MEYLE ZZT-001');
  assert.equal(r.outcome, 'ok');
  assert.equal(r.text, 'Գտա');
  assert.equal(api.calls.length, 2);
  assert.equal(r.cards.offers.length, 1);
  assert.equal(r.cards.offers[0]?.result.priceAmd, 840);
  assert.equal(r.cards.lang, 'hy');
  assert.deepEqual(r.toolCalls, ['search_by_code']);

  const second = api.calls[1]!.messages;
  const last = second[second.length - 1]!;
  assert.equal(last.role, 'user');
  assert.equal((last.content as { type: string }[])[0]?.type, 'tool_result');
  assertValidHistory(second);
});

test('history is sent back unchanged including thinking blocks', async () => {
  const firstContent = [thinking, text('Ուղարկեք VIN')];
  const api = new FakeApi([message('end_turn', firstContent), message('end_turn', [text('Շնորհակալություն')])]);
  await runAiTurn(deps(api), CHAT, 'kalodka astra');
  await runAiTurn(deps(api), CHAT, 'WVWZZZ1KZ6W000001');

  const replayed = api.calls[1]!.messages;
  assert.equal(replayed.length, 3);
  assert.equal(JSON.stringify(replayed[1]), JSON.stringify({ role: 'assistant', content: firstContent }));
});

test('loop cap after 4 tool_use responses -> loop_cap, 4 calls', async () => {
  const api = new FakeApi([1, 2, 3, 4].map((i) => message('tool_use', [search(`t${i}`, 'ZZT999')])));
  const r = await runAiTurn(deps(api), CHAT, 'ZZT999');
  assert.equal(r.outcome, 'loop_cap');
  assert.equal(api.calls.length, 4);
  assertValidHistory(api.calls[3]!.messages);
});

test('refusal -> outcome refusal, text null', async () => {
  const api = new FakeApi([message('refusal', [])]);
  const r = await runAiTurn(deps(api), CHAT, 'something');
  assert.equal(r.outcome, 'refusal');
  assert.equal(r.text, null);
});

test('API error on 2nd call -> error; next turn history is valid', async () => {
  const api = new FakeApi([
    message('tool_use', [search('t1', 'ZZT-001')]),
    new Error('boom'),
    message('end_turn', [text('ok')]),
  ]);
  const r1 = await runAiTurn(deps(api), CHAT, 'ZZT-001 unes?');
  assert.equal(r1.outcome, 'error');

  const r2 = await runAiTurn(deps(api), CHAT, 'barev');
  assert.equal(r2.outcome, 'ok');
  const sent = api.calls[2]!.messages;
  assertValidHistory(sent);
  assert.deepEqual(sent[sent.length - 1], { role: 'user', content: 'barev' });
});

test('daily limit -> limit, api not called', async () => {
  const conversationId = await getActiveConversation(conn, CHAT, NOW, CONFIG, promptVersion(CONFIG));
  await appendMessages(conn, conversationId, NOW, [
    { kind: 'user_text', message: { role: 'user', content: 'a' } },
    { kind: 'assistant', message: { role: 'assistant', content: 'ok' } },
    { kind: 'user_text', message: { role: 'user', content: 'b' } },
    { kind: 'assistant', message: { role: 'assistant', content: 'ok' } },
  ]);
  const api = new FakeApi([]);
  const r = await runAiTurn(deps(api, { ...CONFIG, dailyTurnsPerChat: 2 }), CHAT, 'c');
  assert.equal(r.outcome, 'limit');
  assert.equal(api.calls.length, 0);
});

test('max_tokens with text -> ok with that text', async () => {
  const api = new FakeApi([message('max_tokens', [text('Ուղարկեք')])]);
  const r = await runAiTurn(deps(api), CHAT, 'kalodka');
  assert.equal(r.outcome, 'ok');
  assert.equal(r.text, 'Ուղարկեք');
});

test('max_tokens without text -> error', async () => {
  const api = new FakeApi([message('max_tokens', [thinking])]);
  const r = await runAiTurn(deps(api), CHAT, 'kalodka');
  assert.equal(r.outcome, 'error');
  assert.equal(r.text, null);
});

test('usage is summed over the calls of a turn', async () => {
  const api = new FakeApi([
    message('tool_use', [search('t1', 'ZZT-001')]),
    message('end_turn', [text('Գտա')]),
  ]);
  const r = await runAiTurn(deps(api), CHAT, 'ZZT-001');
  assert.deepEqual(r.usage, { inputTokens: 200, outputTokens: 40, cacheReadTokens: 100, cacheWriteTokens: 0 });
});

test('max_tokens inside a tool call: nothing stored, next turn starts fresh', async () => {
  const api = new FakeApi([
    message('max_tokens', [thinking, search('t1', 'ZZT')]),
    message('end_turn', [text('Բարև')]),
  ]);
  const r1 = await runAiTurn(deps(api), CHAT, 'ZZT-001 unes?');
  assert.equal(r1.outcome, 'error');
  await runAiTurn(deps(api), CHAT, 'barev');
  assert.deepEqual(api.calls[1]!.messages, [{ role: 'user', content: 'barev' }]);
});

test('refusal closes the conversation: next turn starts fresh', async () => {
  const api = new FakeApi([message('refusal', [text('...')]), message('end_turn', [text('Բարև')])]);
  await runAiTurn(deps(api), CHAT, 'something bad');
  await runAiTurn(deps(api), CHAT, 'barev');
  assert.deepEqual(api.calls[1]!.messages, [{ role: 'user', content: 'barev' }]);
});

test('400 from the API closes the conversation; other errors keep it', async () => {
  const badRequest = new Anthropic.BadRequestError(400, {}, 'bad history', new Headers());
  const api = new FakeApi([
    message('end_turn', [text('Ուղարկեք կոդը')]),
    new Error('timeout'),
    badRequest,
    message('end_turn', [text('Բարև')]),
  ]);
  await runAiTurn(deps(api), CHAT, 'kalodka'); // stored: user + assistant
  await runAiTurn(deps(api), CHAT, 'astra'); // transient error: conversation kept
  assert.equal(api.calls[1]!.messages.length, 3);
  await runAiTurn(deps(api), CHAT, 'opel'); // 400: conversation closed
  await runAiTurn(deps(api), CHAT, 'barev');
  assert.deepEqual(api.calls[3]!.messages, [{ role: 'user', content: 'barev' }]);
});

// --- streaming hooks ------------------------------------------------------------

test('hooks: onRoundStart per API call, onText gets the deltas of each round', async () => {
  const api = new FakeApi([
    message('tool_use', [text('Ищу'), search('t1', 'ZZT001')]),
    message('end_turn', [text('Нашёл')]),
  ]);
  const rounds: string[] = [];
  const r = await runAiTurn(deps(api), CHAT, 'ZZT001', {
    onRoundStart: () => rounds.push(''),
    onText: (d) => {
      rounds[rounds.length - 1] += d;
    },
  });
  assert.deepEqual(rounds, ['Ищу', 'Нашёл']);
  assert.equal(r.text, 'Нашёл');
  assert.equal(r.cards.offers.length, 1);
});

test('no hooks: the turn works as before', async () => {
  const api = new FakeApi([message('tool_use', [text('Ищу'), search('t1', 'ZZT001')]), message('end_turn', [text('Нашёл')])]);
  const r = await runAiTurn(deps(api), CHAT, 'ZZT001');
  assert.equal(r.outcome, 'ok');
  assert.equal(r.text, 'Нашёл');
});

test('a stream that fails after some text: outcome error, nothing stored, next turn is valid', async () => {
  // Text deltas already reached the hooks, then the connection broke.
  const api: MessagesApi & { calls: number } = {
    calls: 0,
    async stream(_params, onText) {
      this.calls++;
      if (this.calls === 1) {
        onText('Գտ');
        throw new Anthropic.APIConnectionError({ message: 'socket hang up' });
      }
      onText('Բարև');
      return message('end_turn', [text('Բարև')]);
    },
  };
  const seen: string[] = [];
  const r = await runAiTurn(deps(api), CHAT, 'kalodka', { onText: (d) => seen.push(d) });
  assert.equal(r.outcome, 'error');
  assert.equal(r.text, null);
  assert.deepEqual(seen, ['Գտ']);
  const next = await runAiTurn(deps(api), CHAT, 'barev');
  assert.equal(next.outcome, 'ok');
  assert.equal(next.text, 'Բարև');
});

test('promptVersion: stable, and changes with the model or thinking', () => {
  assert.equal(promptVersion(CONFIG), promptVersion({ ...CONFIG }));
  assert.match(promptVersion(CONFIG), /^[0-9a-f]{16}$/);
  assert.notEqual(promptVersion({ ...CONFIG, model: 'claude-sonnet-5-5' }), promptVersion(CONFIG));
  assert.notEqual(promptVersion({ ...CONFIG, thinking: false }), promptVersion(CONFIG));
  assert.equal(promptVersion({ ...CONFIG, idleMinutes: 5 }), promptVersion(CONFIG)); // not part of the request
});

test('a conversation from an older prompt is not replayed', async () => {
  const old = await getActiveConversation(conn, CHAT, NOW, CONFIG, 'older-prompt');
  await appendMessages(conn, old, NOW, [
    { kind: 'user_text', message: { role: 'user', content: 'a' } },
    { kind: 'assistant', message: { role: 'assistant', content: [thinking, text('ok')] as Anthropic.Messages.ContentBlockParam[] } },
  ]);
  const api = new FakeApi([message('end_turn', [text('Ուղարկեք կոդը')])]);
  await runAiTurn(deps(api), CHAT, 'kalodka');
  assert.deepEqual(api.calls[0]?.messages, [{ role: 'user', content: 'kalodka' }]);
});

test('systemPrompt(null) describes the cart and has no support section', () => {
  const p = systemPrompt(null);
  assert.ok(p.includes('"Add to cart"'));
  assert.ok(p.includes('/cart'));
  assert.ok(!p.includes('"Order" button'));
  assert.ok(!p.includes('# Support'));
});

test('systemPrompt(phone) adds the support section with the phone', () => {
  const p = systemPrompt('+374 10 123456');
  assert.ok(p.includes('# Support'));
  assert.ok(p.includes('+374 10 123456'));
});

test('buildRequest uses the support phone and promptVersion changes with it', () => {
  const withPhone = { ...CONFIG, supportPhone: '+374 10 123456' };
  assert.deepEqual(buildRequest(withPhone, []).system, [{ type: 'text', text: systemPrompt('+374 10 123456') }]);
  assert.notEqual(promptVersion(CONFIG), promptVersion(withPhone));
});
