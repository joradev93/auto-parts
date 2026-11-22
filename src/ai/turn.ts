// One AI turn: a customer message goes to Claude with our tools, tool calls
// are executed against our DB, and the loop runs until Claude answers.
// History is append-only (see conversation-store.ts).
import { createHash } from 'node:crypto';
import Anthropic from '@anthropic-ai/sdk';
import type { PoolConnection } from 'mysql2/promise';
import type { AiConfig } from './config.ts';
import {
  appendMessages,
  closeConversations,
  countUserTurnsSince,
  getActiveConversation,
  loadHistory,
} from './conversation-store.ts';
import { systemPrompt } from './system-prompt.ts';
import { TOOLS, newTurnCards, runTool, type TurnCards } from './tools.ts';
import { getChatVehicle } from '../vin/vin-store.ts';

const MAX_API_CALLS_PER_TURN = 4;
const MAX_TOKENS = 2048;

/**
 * The part of the Anthropic client the loop needs: one streamed call that
 * reports text deltas and resolves with the final message. Tests pass a fake;
 * the real one is streamingMessagesApi() in client.ts.
 */
export interface MessagesApi {
  stream(
    params: Anthropic.Messages.MessageCreateParamsNonStreaming,
    onText: (delta: string) => void,
  ): Promise<Anthropic.Messages.Message>;
}

/** Optional live view of a turn, for streaming the reply into a Telegram draft. */
export interface AiTurnHooks {
  /** A new API call starts: text shown so far was a preamble to a tool call. */
  onRoundStart?: () => void;
  /** Text delta of the current API call. */
  onText?: (delta: string) => void;
}

export type TurnOutcome = 'ok' | 'limit' | 'error' | 'refusal' | 'loop_cap';

export interface TurnUsage {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
}

export interface AiTurnResult {
  outcome: TurnOutcome;
  text: string | null;
  cards: TurnCards;
  toolCalls: string[];
  usage: TurnUsage;
}

export interface AiTurnDeps {
  api: MessagesApi;
  conn: PoolConnection;
  config: AiConfig;
  defaultMarkupPercent: number;
  now: () => Date;
  /** Per-chat search limit for the search tool; unset means no limit. */
  allowSearch?: (chatId: number) => Promise<boolean>;
}

export function buildRequest(
  config: AiConfig,
  history: Anthropic.Messages.MessageParam[],
): Anthropic.Messages.MessageCreateParamsNonStreaming {
  return {
    model: config.model,
    max_tokens: MAX_TOKENS,
    system: [{ type: 'text', text: systemPrompt(config.supportPhone) }],
    tools: TOOLS,
    messages: history,
    thinking: config.thinking ? { type: 'adaptive' } : { type: 'disabled' },
    output_config: { effort: config.effort },
    // Caches the static prefix (tools + system) and the growing history.
    cache_control: { type: 'ephemeral' },
  };
}

/**
 * Version of everything a replayed thinking block is bound to besides the
 * history: model, system prompt, tools and thinking setting. A conversation
 * started with another version is not continued (see getActiveConversation).
 */
export function promptVersion(config: AiConfig): string {
  const { model, system, tools, thinking } = buildRequest(config, []);
  return createHash('sha256').update(JSON.stringify({ model, system, tools, thinking })).digest('hex').slice(0, 16);
}

function startOfLocalDay(d: Date): Date {
  const start = new Date(d);
  start.setHours(0, 0, 0, 0);
  return start;
}

function joinText(content: Anthropic.Messages.ContentBlock[]): string | null {
  const text = content
    .filter((b): b is Anthropic.Messages.TextBlock => b.type === 'text')
    .map((b) => b.text)
    .join('\n')
    .trim();
  return text === '' ? null : text;
}

export async function runAiTurn(
  deps: AiTurnDeps,
  chatId: number,
  userText: string,
  hooks: AiTurnHooks = {},
): Promise<AiTurnResult> {
  const { api, conn, config } = deps;
  const cards: TurnCards = newTurnCards();
  const toolCalls: string[] = [];
  const usage: TurnUsage = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 };
  const result = (outcome: TurnOutcome, text: string | null = null): AiTurnResult => ({
    outcome,
    text,
    cards,
    toolCalls,
    usage,
  });

  try {
    const startedAt = deps.now();
    const turnsToday = await countUserTurnsSince(conn, chatId, startOfLocalDay(startedAt));
    if (turnsToday >= config.dailyTurnsPerChat) return result('limit');

    const conversationId = await getActiveConversation(conn, chatId, startedAt, config, promptVersion(config));
    await appendMessages(conn, conversationId, startedAt, [
      { kind: 'user_text', message: { role: 'user', content: userText } },
    ]);
    const toolCtx = {
      db: conn,
      chatId,
      conversationId,
      defaultMarkupPercent: deps.defaultMarkupPercent,
      allowSearch: deps.allowSearch,
      chatCar: await getChatVehicle(conn, chatId, startedAt),
    };

    for (let call = 0; call < MAX_API_CALLS_PER_TURN; call++) {
      const history = await loadHistory(conn, conversationId);
      hooks.onRoundStart?.();
      const response = await api.stream(buildRequest(config, history), (delta) => hooks.onText?.(delta));
      usage.inputTokens += response.usage.input_tokens;
      usage.outputTokens += response.usage.output_tokens;
      usage.cacheReadTokens += response.usage.cache_read_input_tokens ?? 0;
      usage.cacheWriteTokens += response.usage.cache_creation_input_tokens ?? 0;

      const assistant: Anthropic.Messages.MessageParam = { role: 'assistant', content: response.content };

      if (response.stop_reason === 'tool_use') {
        const toolResults: Anthropic.Messages.ToolResultBlockParam[] = [];
        for (const block of response.content) {
          if (block.type !== 'tool_use') continue;
          toolCalls.push(block.name);
          toolResults.push(await runTool(block, toolCtx, cards));
        }
        // Stored together, so a tool_use is never left without its results.
        await appendMessages(conn, conversationId, deps.now(), [
          { kind: 'assistant', message: assistant },
          { kind: 'tool_results', message: { role: 'user', content: toolResults } },
        ]);
        continue;
      }

      const text = joinText(response.content);
      const truncated = response.stop_reason === 'max_tokens' || response.stop_reason === 'model_context_window_exceeded';

      if (truncated || response.stop_reason === 'refusal') {
        // A cut-off or refused response can hold an unfinished tool_use or a
        // thinking-only turn, and replaying it would break or repeat the next
        // request. Store nothing and start the next turn in a new conversation.
        await closeConversations(conn, chatId, deps.now());
        if (response.stop_reason === 'refusal') return result('refusal');
        if (text === null && cards.offers.length === 0) return result('error');
        return result('ok', text);
      }

      // An empty assistant message would make the next request invalid.
      if (response.content.length > 0) {
        await appendMessages(conn, conversationId, deps.now(), [{ kind: 'assistant', message: assistant }]);
      }
      return result('ok', text);
    }
    return result('loop_cap');
  } catch (err) {
    console.error(`AI turn failed for chat ${chatId}:`, err);
    // A 400 is usually caused by the request itself (e.g. the stored history)
    // and would repeat on every turn: start over. Keep the conversation on
    // transient errors (timeouts, 429, 5xx) so the context is not lost.
    if (err instanceof Anthropic.BadRequestError) {
      await closeConversations(conn, chatId, deps.now()).catch(() => undefined);
    }
    return result('error');
  }
}
