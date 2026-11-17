import type Anthropic from '@anthropic-ai/sdk';
import { normalizeCode } from '../lib/normalize.ts';
import { searchByCode, type CodeSearchResult, type Queryable } from '../search/search-by-code.ts';
import type { Lang } from '../bot/texts.ts';
import { logSearch, saveRequest, type RequestFields } from './request-store.ts';

const LANGS = ['hy', 'ru', 'en'] as const;
const nullableString = { type: ['string', 'null'] } as const;

export const TOOLS: Anthropic.Messages.Tool[] = [
  {
    name: 'search_by_code',
    description:
      'Search our dealers\' stock by part/article code. Found parts are shown to the customer as cards with prices; ' +
      'the result you get lists brand, code and title only.',
    strict: true,
    input_schema: {
      type: 'object',
      properties: {
        code: {
          type: 'string',
          description: 'The part/article code only, without the brand name (for "MEYLE 300-343-5120" pass "300-343-5120").',
        },
        reply_language: { type: 'string', enum: [...LANGS], description: 'The language of your reply.' },
      },
      required: ['code', 'reply_language'],
      additionalProperties: false,
    },
  },
  {
    name: 'save_request',
    description:
      'Save what the customer is looking for, so we can research it later. One record per request: pass the ' +
      'request_id you got before to add details to the same request, or null for a new request.',
    strict: true,
    input_schema: {
      type: 'object',
      properties: {
        request_id: { type: ['integer', 'null'] },
        part: { ...nullableString, description: 'Short normalized English name, e.g. "brake pads".' },
        part_as_written: { ...nullableString, description: 'The customer\'s own word for the part.' },
        position: { ...nullableString, description: 'front, rear, left, right, front left, ...' },
        make: nullableString,
        model: nullableString,
        chassis: { ...nullableString, description: 'Chassis/generation code, e.g. F30, E53.' },
        year: { type: ['integer', 'null'] },
        engine: nullableString,
        vin: nullableString,
        part_code: nullableString,
        language: { type: 'string', enum: [...LANGS] },
        raw_text: { type: 'string', description: 'The customer message text for this call.' },
      },
      required: [
        'request_id',
        'part',
        'part_as_written',
        'position',
        'make',
        'model',
        'chassis',
        'year',
        'engine',
        'vin',
        'part_code',
        'language',
        'raw_text',
      ],
      additionalProperties: false,
    },
  },
];

export interface ToolContext {
  db: Queryable;
  chatId: number;
  conversationId: number;
  defaultMarkupPercent: number;
}

/** Offers found during one AI turn; rendered as cards after the turn. */
export interface TurnCards {
  lang: Lang | null;
  offers: CodeSearchResult[];
}

class ToolInputError extends Error {}

type Input = Record<string, unknown>;

function str(input: Input, key: string): string {
  const v = input[key];
  if (typeof v !== 'string') throw new ToolInputError(`${key} must be a string`);
  return v;
}

/** Optional text, cut to the DB column size so a long value never loses the request. */
function strOrNull(input: Input, key: string, maxLength: number): string | null {
  const v = input[key];
  if (v === null || v === undefined) return null;
  if (typeof v !== 'string') throw new ToolInputError(`${key} must be a string or null`);
  const trimmed = v.trim().slice(0, maxLength).trim();
  return trimmed === '' ? null : trimmed;
}

const MIN_YEAR = 1900;
const MAX_YEAR = 2100;

function intOrNull(input: Input, key: string): number | null {
  const v = input[key];
  if (v === null || v === undefined) return null;
  if (typeof v !== 'number' || !Number.isInteger(v)) throw new ToolInputError(`${key} must be an integer or null`);
  return v;
}

function lang(input: Input, key: string): Lang {
  const v = input[key];
  if (!(LANGS as readonly unknown[]).includes(v)) throw new ToolInputError(`${key} must be one of ${LANGS.join(', ')}`);
  return v as Lang;
}

async function searchTool(input: Input, ctx: ToolContext, cards: TurnCards): Promise<string> {
  const code = str(input, 'code');
  const replyLanguage = lang(input, 'reply_language');
  const results = await searchByCode(ctx.db, code, ctx.defaultMarkupPercent);
  await logSearch(ctx.db, {
    chatId: ctx.chatId,
    source: 'ai',
    query: code,
    codeNorm: normalizeCode(code),
    resultsCount: results.length,
  });

  cards.lang = replyLanguage;
  for (const r of results) {
    if (!cards.offers.some((o) => o.offerId === r.offerId)) cards.offers.push(r);
  }

  // No prices here on purpose: the model must not repeat or change them.
  return JSON.stringify({
    found: results.length,
    items: results.map((r) => ({ brand: r.brand, code: r.codeRaw, title: r.title })),
    note: 'Shown to the customer as cards. Do not repeat prices.',
  });
}

async function saveRequestTool(input: Input, ctx: ToolContext): Promise<string> {
  // Lengths match the part_requests columns (migrations/004_ai.sql).
  const year = intOrNull(input, 'year');
  const fields: RequestFields = {
    part: strOrNull(input, 'part', 255),
    part_as_written: strOrNull(input, 'part_as_written', 255),
    position: strOrNull(input, 'position', 64),
    make: strOrNull(input, 'make', 64),
    model: strOrNull(input, 'model', 128),
    chassis: strOrNull(input, 'chassis', 32),
    year: year !== null && year >= MIN_YEAR && year <= MAX_YEAR ? year : null,
    engine: strOrNull(input, 'engine', 64),
    vin: strOrNull(input, 'vin', 32),
    part_code: strOrNull(input, 'part_code', 64),
    language: lang(input, 'language'),
    raw_text: str(input, 'raw_text'),
  };
  const requestId = await saveRequest(ctx.db, ctx.conversationId, ctx.chatId, intOrNull(input, 'request_id'), fields);
  return JSON.stringify({ request_id: requestId });
}

/** Runs one tool call. Never throws: failures become is_error results. */
export async function runTool(
  block: Anthropic.Messages.ToolUseBlock,
  ctx: ToolContext,
  cards: TurnCards,
): Promise<Anthropic.Messages.ToolResultBlockParam> {
  const result = (content: string, isError = false): Anthropic.Messages.ToolResultBlockParam => ({
    type: 'tool_result',
    tool_use_id: block.id,
    content,
    ...(isError ? { is_error: true } : {}),
  });

  const input = (block.input ?? {}) as Input;
  try {
    switch (block.name) {
      case 'search_by_code':
        return result(await searchTool(input, ctx, cards));
      case 'save_request':
        return result(await saveRequestTool(input, ctx));
      default:
        return result(`Unknown tool: ${block.name}`, true);
    }
  } catch (err) {
    if (err instanceof ToolInputError) return result(`Invalid input: ${err.message}`, true);
    console.error(`Tool ${block.name} failed:`, err);
    return result('Tool failed. Tell the customer to try again later or send the part code.', true);
  }
}
