// Integration test against the local MySQL from .env. Each test runs inside a
// transaction that is rolled back, so real data is untouched.
import { after, afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import type Anthropic from '@anthropic-ai/sdk';
import type { PoolConnection, RowDataPacket } from 'mysql2/promise';
import { pool } from '../src/db.ts';
import {
  appendMessages,
  closeConversations,
  countUserTurnsSince,
  getActiveConversation,
  loadHistory,
} from '../src/ai/conversation-store.ts';
import { logSearch, saveRequest, type RequestFields } from '../src/ai/request-store.ts';

const CHAT = -999001;
const CFG = { idleMinutes: 30, maxMessagesPerConversation: 40 };
const T0 = new Date('2026-11-17T10:00:00Z');
const minutes = (n: number) => new Date(T0.getTime() + n * 60_000);

let conn: PoolConnection;

beforeEach(async () => {
  conn = await pool.getConnection();
  await conn.beginTransaction();
});

afterEach(async () => {
  await conn.rollback();
  conn.release();
});

after(async () => {
  await pool.end();
});

const userText = (text: string): Anthropic.Messages.MessageParam => ({ role: 'user', content: text });

const fields = (over: Partial<RequestFields> = {}): RequestFields => ({
  part: null,
  part_as_written: null,
  position: null,
  make: null,
  model: null,
  chassis: null,
  year: null,
  engine: null,
  vin: null,
  part_code: null,
  language: 'hy',
  raw_text: 'a',
  ...over,
});

test('creates a conversation and reuses it while active', async () => {
  const a = await getActiveConversation(conn, CHAT, T0, CFG, 'v1');
  await appendMessages(conn, a, T0, [{ kind: 'user_text', message: userText('hi') }]);
  const b = await getActiveConversation(conn, CHAT, minutes(5), CFG, 'v1');
  assert.equal(b, a);
});

test('starts a new conversation after idle minutes', async () => {
  const a = await getActiveConversation(conn, CHAT, T0, CFG, 'v1');
  await appendMessages(conn, a, T0, [{ kind: 'user_text', message: userText('hi') }]);
  const b = await getActiveConversation(conn, CHAT, minutes(31), CFG, 'v1');
  assert.notEqual(b, a);
});

test('starts a new conversation after /start close', async () => {
  const a = await getActiveConversation(conn, CHAT, T0, CFG, 'v1');
  await closeConversations(conn, CHAT, minutes(1));
  const b = await getActiveConversation(conn, CHAT, minutes(2), CFG, 'v1');
  assert.notEqual(b, a);
});

test('starts a new conversation over 40 messages', async () => {
  const a = await getActiveConversation(conn, CHAT, T0, CFG, 'v1');
  const items = Array.from({ length: 40 }, (_, i) => ({
    kind: 'user_text' as const,
    message: userText(`m${i}`),
  }));
  await appendMessages(conn, a, T0, items);
  const b = await getActiveConversation(conn, CHAT, minutes(1), CFG, 'v1');
  assert.notEqual(b, a);
});

test('appendMessages keeps order and exact content', async () => {
  const id = await getActiveConversation(conn, CHAT, T0, CFG, 'v1');
  const assistant: Anthropic.Messages.MessageParam = {
    role: 'assistant',
    content: [
      { type: 'thinking', thinking: '', signature: 'sig' },
      { type: 'text', text: 'Ուղարկեք կոդը' },
    ],
  };
  await appendMessages(conn, id, T0, [{ kind: 'user_text', message: userText('kalodka') }]);
  await appendMessages(conn, id, minutes(1), [{ kind: 'assistant', message: assistant }]);

  const history = await loadHistory(conn, id);
  assert.deepEqual(history, [userText('kalodka'), assistant]);
  // Key order matters for replaying thinking blocks unchanged.
  assert.equal(JSON.stringify(history[1]), JSON.stringify(assistant));
});

test('countUserTurnsSince counts only answered customer messages', async () => {
  const id = await getActiveConversation(conn, CHAT, T0, CFG, 'v1');
  await appendMessages(conn, id, T0, [
    { kind: 'user_text', message: userText('one') },
    { kind: 'assistant', message: { role: 'assistant', content: 'x' } },
    { kind: 'tool_results', message: userText('tool') },
    { kind: 'assistant', message: { role: 'assistant', content: 'y' } },
    { kind: 'user_text', message: userText('two') }, // API failed: no answer, not counted
  ]);
  assert.equal(await countUserTurnsSince(conn, CHAT, minutes(-1)), 1);
  assert.equal(await countUserTurnsSince(conn, CHAT, minutes(1)), 0);
});

test('saveRequest inserts, then updates the same row', async () => {
  const conv = await getActiveConversation(conn, CHAT, T0, CFG, 'v1');
  const id1 = await saveRequest(conn, conv, CHAT, null, fields({ make: 'Opel', part: 'brake pads', raw_text: 'a' }));
  const id2 = await saveRequest(conn, conv, CHAT, id1, fields({ vin: 'WVWZZZ1KZ6W000001', raw_text: 'b' }));
  assert.equal(id2, id1);

  const [rows] = await conn.query<RowDataPacket[]>('SELECT * FROM part_requests WHERE id = ?', [id1]);
  assert.equal(rows[0]?.vin, 'WVWZZZ1KZ6W000001');
  assert.equal(rows[0]?.make, 'Opel'); // null does not overwrite
  assert.equal(rows[0]?.part, 'brake pads');
  assert.equal(rows[0]?.raw_text, 'a\nb');
});

test('saveRequest with a foreign request_id inserts a new row', async () => {
  const convA = await getActiveConversation(conn, CHAT, T0, CFG, 'v1');
  const idA = await saveRequest(conn, convA, CHAT, null, fields());
  await closeConversations(conn, CHAT, minutes(1));
  const convB = await getActiveConversation(conn, CHAT, minutes(2), CFG, 'v1');

  const idB = await saveRequest(conn, convB, CHAT, idA, fields({ vin: 'X' }));
  assert.notEqual(idB, idA);
  const [rows] = await conn.query<RowDataPacket[]>('SELECT vin FROM part_requests WHERE id = ?', [idA]);
  assert.equal(rows[0]?.vin, null); // foreign row untouched
});

test('saveRequest with a non-existing request_id inserts a new row', async () => {
  const conv = await getActiveConversation(conn, CHAT, T0, CFG, 'v1');
  const id = await saveRequest(conn, conv, CHAT, 999_999_999, fields());
  assert.notEqual(id, 999_999_999);
});

test('logSearch writes a row', async () => {
  await logSearch(conn, { chatId: CHAT, source: 'direct', query: 'o-3002', codeNorm: 'O3002', resultsCount: 1 });
  const [rows] = await conn.query<RowDataPacket[]>(
    'SELECT source, code_norm, results_count FROM search_log WHERE telegram_chat_id = ?',
    [CHAT],
  );
  assert.deepEqual(
    rows.map((r) => ({ ...r })),
    [{ source: 'direct', code_norm: 'O3002', results_count: 1 }],
  );
});

test('starts a new conversation when the prompt version changes', async () => {
  const a = await getActiveConversation(conn, CHAT, T0, CFG, 'v1');
  await appendMessages(conn, a, T0, [{ kind: 'user_text', message: userText('hi') }]);
  const b = await getActiveConversation(conn, CHAT, minutes(5), CFG, 'v2');
  assert.notEqual(b, a);
  const [rows] = await conn.query<RowDataPacket[]>('SELECT closed_at FROM ai_conversations WHERE id = ?', [a]);
  assert.ok(rows[0]?.closed_at, 'the old conversation is closed');
  assert.equal(await getActiveConversation(conn, CHAT, minutes(6), CFG, 'v2'), b);
});

test('a conversation stored without a prompt version is not continued', async () => {
  await conn.query(
    'INSERT INTO ai_conversations (telegram_chat_id, started_at, last_activity_at) VALUES (?, ?, ?)',
    [CHAT, T0, T0],
  );
  const [rows] = await conn.query<RowDataPacket[]>('SELECT MAX(id) AS id FROM ai_conversations WHERE telegram_chat_id = ?', [CHAT]);
  assert.notEqual(await getActiveConversation(conn, CHAT, minutes(1), CFG, 'v1'), rows[0]!.id);
});
