// Append-only storage of the Claude API conversation per Telegram chat.
// History is never edited or trimmed: replayed thinking blocks are rejected by
// the API if anything before them changed. A conversation ends instead (idle
// timeout, /start, message limit, or a new prompt version) and the next turn
// starts a new one.
//
// No function here opens a transaction: MySQL implicitly commits an open
// transaction on BEGIN, which would break callers (and tests) that manage one.
import type Anthropic from '@anthropic-ai/sdk';
import type { ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import type { Queryable } from '../search/search-by-code.ts';
import type { AiConfig } from './config.ts';

export type MessageKind = 'user_text' | 'assistant' | 'tool_results';

/**
 * Returns the chat's active conversation id, creating one if needed.
 * `promptVersion` identifies the system prompt, tools, model and thinking
 * setting: a conversation started with another version is closed, because the
 * API rejects its thinking blocks after such a change.
 */
export async function getActiveConversation(
  db: Queryable,
  chatId: number,
  now: Date,
  cfg: Pick<AiConfig, 'idleMinutes' | 'maxMessagesPerConversation'>,
  promptVersion: string,
): Promise<number> {
  const [rows] = await db.query<RowDataPacket[]>(
    `SELECT c.id, c.last_activity_at, c.prompt_version,
            (SELECT COUNT(*) FROM ai_messages m WHERE m.conversation_id = c.id) AS message_count
       FROM ai_conversations c
      WHERE c.telegram_chat_id = ? AND c.closed_at IS NULL
      ORDER BY c.id DESC
      LIMIT 1`,
    [chatId],
  );
  const current = rows[0];
  if (current) {
    const idleMs = now.getTime() - (current.last_activity_at as Date).getTime();
    const active =
      idleMs < cfg.idleMinutes * 60_000 &&
      Number(current.message_count) < cfg.maxMessagesPerConversation &&
      current.prompt_version === promptVersion;
    if (active) return current.id as number;
    await db.query('UPDATE ai_conversations SET closed_at = ? WHERE id = ?', [now, current.id]);
  }

  const [res] = await db.query<ResultSetHeader>(
    'INSERT INTO ai_conversations (telegram_chat_id, started_at, last_activity_at, prompt_version) VALUES (?, ?, ?, ?)',
    [chatId, now, now, promptVersion],
  );
  return res.insertId;
}

/** Full history of a conversation, in order, exactly as stored. */
export async function loadHistory(db: Queryable, conversationId: number): Promise<Anthropic.Messages.MessageParam[]> {
  const [rows] = await db.query<RowDataPacket[]>(
    'SELECT role, content FROM ai_messages WHERE conversation_id = ? ORDER BY seq',
    [conversationId],
  );
  return rows.map((r) => ({
    role: r.role as 'user' | 'assistant',
    content: JSON.parse(r.content as string) as Anthropic.Messages.MessageParam['content'],
  }));
}

/**
 * Appends messages with one multi-row INSERT (atomic in InnoDB), so an
 * assistant tool_use and its tool results are stored together or not at all.
 */
export async function appendMessages(
  db: Queryable,
  conversationId: number,
  now: Date,
  items: { kind: MessageKind; message: Anthropic.Messages.MessageParam }[],
): Promise<void> {
  if (items.length === 0) return;
  const [seqRows] = await db.query<RowDataPacket[]>(
    'SELECT COALESCE(MAX(seq), 0) AS last_seq FROM ai_messages WHERE conversation_id = ?',
    [conversationId],
  );
  const lastSeq = Number(seqRows[0]?.last_seq ?? 0);
  await db.query('INSERT INTO ai_messages (conversation_id, seq, kind, role, content, created_at) VALUES ?', [
    items.map((item, i) => [
      conversationId,
      lastSeq + i + 1,
      item.kind,
      item.message.role,
      JSON.stringify(item.message.content),
      now,
    ]),
  ]);
  await db.query('UPDATE ai_conversations SET last_activity_at = ? WHERE id = ?', [now, conversationId]);
}

/** Closes every open conversation of the chat (used by /start). */
export async function closeConversations(db: Queryable, chatId: number, now: Date): Promise<void> {
  await db.query('UPDATE ai_conversations SET closed_at = ? WHERE telegram_chat_id = ? AND closed_at IS NULL', [
    now,
    chatId,
  ]);
}

/**
 * Customer messages the AI answered for this chat since the given time.
 * Messages that got no answer (API down, timeout) do not use up the limit.
 */
export async function countUserTurnsSince(db: Queryable, chatId: number, since: Date): Promise<number> {
  const [rows] = await db.query<RowDataPacket[]>(
    `SELECT COUNT(*) AS n
       FROM ai_messages m
       JOIN ai_conversations c ON c.id = m.conversation_id
      WHERE c.telegram_chat_id = ? AND m.kind = 'user_text' AND m.created_at >= ?
        AND EXISTS (SELECT 1 FROM ai_messages a
                     WHERE a.conversation_id = m.conversation_id AND a.seq > m.seq AND a.kind = 'assistant')`,
    [chatId, since],
  );
  return Number(rows[0]?.n ?? 0);
}
