// Integration test against the local MySQL from .env (transaction + rollback).
import { after, afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import type Anthropic from '@anthropic-ai/sdk';
import type { PoolConnection, ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { pool } from '../src/db.ts';
import { getActiveConversation } from '../src/ai/conversation-store.ts';
import { SYSTEM_PROMPT } from '../src/ai/system-prompt.ts';
import { TOOLS, runTool, type ToolContext, type TurnCards } from '../src/ai/tools.ts';

const CHAT = -999002;
let conn: PoolConnection;
let ctx: ToolContext;
let cards: TurnCards;

beforeEach(async () => {
  conn = await pool.getConnection();
  await conn.beginTransaction();

  const [d] = await conn.query<ResultSetHeader>(
    "INSERT INTO dealers (code, name, markup_percent) VALUES ('ZZ_TOOLS', 'ZZ', 5)",
  );
  const [p] = await conn.query<ResultSetHeader>(
    "INSERT INTO products (brand, code_norm, code_raw, description) VALUES ('ZZTEST', 'ZZT001', 'ZZT-001', 'Колодки')",
  );
  await conn.query(
    'INSERT INTO offers (dealer_id, product_id, qty, price_amd, synced_at) VALUES (?, ?, 3, 800, NOW())',
    [d.insertId, p.insertId],
  );
  const conversationId = await getActiveConversation(conn, CHAT, new Date(), {
    idleMinutes: 30,
    maxMessagesPerConversation: 40,
  });
  ctx = { db: conn, chatId: CHAT, conversationId, defaultMarkupPercent: 15 };
  cards = { lang: null, offers: [] };
});

afterEach(async () => {
  await conn.rollback();
  conn.release();
});

after(async () => {
  await pool.end();
});

const toolUse = (name: string, input: unknown): Anthropic.Messages.ToolUseBlock =>
  ({ type: 'tool_use', id: `toolu_${name}`, name, input, caller: { type: 'direct' } }) as Anthropic.Messages.ToolUseBlock;

const requestInput = (over: Record<string, unknown> = {}) => ({
  request_id: null,
  part: 'brake pads',
  part_as_written: 'kalodka',
  position: null,
  make: 'Opel',
  model: 'Astra',
  chassis: null,
  year: 2016,
  engine: null,
  vin: null,
  part_code: null,
  language: 'hy',
  raw_text: 'opel astra 2016 tiv kalodka',
  ...over,
});

const contentOf = (r: Anthropic.Messages.ToolResultBlockParam) => r.content as string;

test('TOOLS are strict and closed', () => {
  assert.deepEqual(
    TOOLS.map((t) => t.name),
    ['search_by_code', 'save_request'],
  );
  for (const t of TOOLS) {
    assert.equal(t.strict, true, t.name);
    assert.equal(t.input_schema.additionalProperties, false, t.name);
  }
});

test('search_by_code adds cards and hides prices', async () => {
  const r = await runTool(toolUse('search_by_code', { code: 'zzt-001', reply_language: 'ru' }), ctx, cards);
  assert.equal(r.is_error, undefined);
  assert.equal(r.tool_use_id, 'toolu_search_by_code');
  const body = JSON.parse(contentOf(r));
  assert.equal(body.found, 1);
  assert.deepEqual(body.items, [{ brand: 'ZZTEST', code: 'ZZT-001', title: 'Колодки' }]);
  assert.doesNotMatch(contentOf(r), /priceAmd|price_amd|840|800/); // no price data (the note may say "prices")
  assert.equal(cards.offers.length, 1);
  assert.equal(cards.offers[0]?.priceAmd, 840);
  assert.equal(cards.lang, 'ru');
});

test('search_by_code twice with same code -> no duplicate cards', async () => {
  await runTool(toolUse('search_by_code', { code: 'ZZT001', reply_language: 'hy' }), ctx, cards);
  await runTool(toolUse('search_by_code', { code: 'ZZT-001', reply_language: 'hy' }), ctx, cards);
  assert.equal(cards.offers.length, 1);
});

test('search_by_code logs to search_log with source ai', async () => {
  await runTool(toolUse('search_by_code', { code: 'ZZT-001', reply_language: 'hy' }), ctx, cards);
  const [rows] = await conn.query<RowDataPacket[]>(
    'SELECT source, code_norm, results_count FROM search_log WHERE telegram_chat_id = ?',
    [CHAT],
  );
  assert.deepEqual(
    rows.map((r) => ({ ...r })),
    [{ source: 'ai', code_norm: 'ZZT001', results_count: 1 }],
  );
});

test('search_by_code with nothing found returns found:0', async () => {
  const r = await runTool(toolUse('search_by_code', { code: 'ZZT999', reply_language: 'en' }), ctx, cards);
  assert.equal(JSON.parse(contentOf(r)).found, 0);
  assert.equal(cards.offers.length, 0);
});

test('save_request returns request_id and passes it through', async () => {
  const first = await runTool(toolUse('save_request', requestInput()), ctx, cards);
  const { request_id } = JSON.parse(contentOf(first));
  assert.equal(typeof request_id, 'number');

  const second = await runTool(
    toolUse('save_request', requestInput({ request_id, vin: 'WVWZZZ1KZ6W000001', raw_text: 'WVWZZZ1KZ6W000001' })),
    ctx,
    cards,
  );
  assert.equal(JSON.parse(contentOf(second)).request_id, request_id);
  const [rows] = await conn.query<RowDataPacket[]>('SELECT COUNT(*) AS n, MAX(vin) AS vin FROM part_requests WHERE telegram_chat_id = ?', [CHAT]);
  assert.equal(Number(rows[0]?.n), 1);
  assert.equal(rows[0]?.vin, 'WVWZZZ1KZ6W000001');
});

test('unknown tool -> is_error result', async () => {
  const r = await runTool(toolUse('web_search', { q: 'x' }), ctx, cards);
  assert.equal(r.is_error, true);
  assert.equal(r.tool_use_id, 'toolu_web_search');
});

test('invalid input -> is_error result', async () => {
  const r1 = await runTool(toolUse('search_by_code', { code: 123, reply_language: 'hy' }), ctx, cards);
  assert.equal(r1.is_error, true);
  const r2 = await runTool(toolUse('search_by_code', { code: 'ZZT001', reply_language: 'de' }), ctx, cards);
  assert.equal(r2.is_error, true);
  const r3 = await runTool(toolUse('save_request', requestInput({ language: 'fr' })), ctx, cards);
  assert.equal(r3.is_error, true);
  assert.equal(cards.offers.length, 0);
});

test('SYSTEM_PROMPT is static and names both tools', () => {
  assert.match(SYSTEM_PROMPT, /search_by_code/);
  assert.match(SYSTEM_PROMPT, /save_request/);
  assert.doesNotMatch(SYSTEM_PROMPT, /\d{4}-\d{2}-\d{2}/);
});

test('save_request cuts values to the column size and drops impossible years', async () => {
  const r = await runTool(
    toolUse('save_request', requestInput({ vin: 'WVWZZZ1KZ6W000001 WBA8E9C50GK644123', year: 20016, chassis: 'X'.repeat(50) })),
    ctx,
    cards,
  );
  assert.equal(r.is_error, undefined);
  const [rows] = await conn.query<RowDataPacket[]>('SELECT vin, year, chassis FROM part_requests WHERE telegram_chat_id = ?', [CHAT]);
  assert.equal(rows[0]?.vin, 'WVWZZZ1KZ6W000001 WBA8E9C50GK644'); // 32 chars
  assert.equal(rows[0]?.year, null);
  assert.equal(String(rows[0]?.chassis).length, 32);
});
