import type Anthropic from '@anthropic-ai/sdk';
import type { RowDataPacket } from 'mysql2/promise';
import { normalizeCode } from '../lib/normalize.ts';
import { PART_TYPE_NAMES } from '../enrichment/part-types.ts';
import { searchByCode, type CodeSearchResult, type Queryable } from '../search/search-by-code.ts';
import { VEHICLE_PAGE_SIZE, offersForProducts, productFitsCar, searchByVehicle } from '../search/search-by-vehicle.ts';
import { wasShown } from '../cards/card-messages.ts';
import { partItem, partRef } from '../bot/format.ts';
import type { Lang } from '../bot/texts.ts';
import { logSearch, saveRequest, type RequestFields } from './request-store.ts';
import { carLabel, vehicleMatchesCar } from '../vin/car-note.ts';
import { canonicalMake } from '../search/search-by-vehicle.ts';
import { updateChatVehicle, type ChatVehicle } from '../vin/vin-store.ts';

const LANGS = ['hy', 'ru', 'en'] as const;
const nullableString = { type: ['string', 'null'] } as const;

export const TOOLS: Anthropic.Messages.Tool[] = [
  {
    name: 'search_by_code',
    description:
      'Search our dealers\' stock by part/article code. Found parts are shown to the customer as cards with prices; ' +
      'the result you get lists code, brand, title and match only. match "analog" means our part replaces the ' +
      'customer\'s code; "analog_unverified" means the replacement is not confirmed yet.',
    strict: true,
    input_schema: {
      type: 'object',
      properties: {
        code: {
          type: 'string',
          description: 'The part/article code only, without the brand name (for "MEYLE 300-343-5120" pass "300-343-5120").',
        },
        brand: {
          ...nullableString,
          description: 'The brand the customer wrote next to the code (for "MEYLE 300-343-5120": "MEYLE"), else null.',
        },
        reply_language: { type: 'string', enum: [...LANGS], description: 'The language of your reply.' },
      },
      required: ['code', 'brand', 'reply_language'],
      additionalProperties: false,
    },
  },
  {
    name: 'search_by_vehicle',
    description:
      'Search our stock by car and part when the customer has no code. Found parts are shown as cards (10 at a time) ' +
      'followed by a fixed message asking for the VIN or the part code. If part_type gives nothing or is null, you may ' +
      'get candidates (part names that fit the car): pick the ones that match the customer\'s part and call show_parts.',
    strict: true,
    input_schema: {
      type: 'object',
      properties: {
        make: { type: 'string', description: 'Car make in Latin letters, e.g. "Toyota" (not "Тойота").' },
        model: {
          type: 'string',
          description: 'Car model in Latin letters, without the make: "4Runner", "Prado", "Camry", "RX350" (not "Камри"). A generation number may stay ("Prado 150").',
        },
        year: { type: 'integer', description: 'Model year.' },
        // The API wants one type per enum, so "one of the list, or null" is anyOf.
        part_type: {
          anyOf: [{ type: 'string', enum: [...PART_TYPE_NAMES] }, { type: 'null' }],
          description: 'The part as one of our types; null if none of them fits the customer\'s word.',
        },
        // Plain strings ("" = not given): the API allows only 16 nullable
        // parameters across all tools, and save_request needs most of them.
        part_as_written: { type: 'string', description: 'The customer\'s own word for the part, or "".' },
        chassis: { type: 'string', description: 'Chassis code if the customer wrote one, e.g. GRN285, else "".' },
        engine: { type: 'string', description: 'Engine code or size if written, e.g. 1GR-FE, 2.0, else "".' },
        modification: { type: 'string', description: 'Modification if written, else "".' },
        position: { type: 'string', description: 'front, rear, left, right, upper, lower words if written, else "".' },
        page: { type: 'integer', description: '1 for the first 10 results; 2 for the next 10, ...' },
        reply_language: { type: 'string', enum: [...LANGS], description: 'The language of your reply.' },
      },
      required: [
        'make',
        'model',
        'year',
        'part_type',
        'part_as_written',
        'chassis',
        'engine',
        'modification',
        'position',
        'page',
        'reply_language',
      ],
      additionalProperties: false,
    },
  },
  {
    name: 'set_car',
    description:
      'Save the car the customer named for their VIN when the line in square brackets says "model unknown" and the ' +
      'customer named the model but no part yet. Nothing is searched or shown. The result says whether it was saved.',
    strict: true,
    input_schema: {
      type: 'object',
      properties: {
        make: { type: 'string', description: 'Car make in Latin letters, from the line in square brackets.' },
        model: { type: 'string', description: 'Car model in Latin letters, without the make, as the customer named it.' },
        year: { type: 'integer', description: 'Model year: the customer\'s if written, else the one from the line.' },
      },
      required: ['make', 'model', 'year'],
      additionalProperties: false,
    },
  },
  {
    name: 'clear_car',
    description:
      'Forget the car from the customer\'s VIN (the line in square brackets) when the customer asks to forget it or ' +
      'says it is not their car any more. Later messages come without that line. The result says whether a car was cleared.',
    strict: true,
    input_schema: { type: 'object', properties: {}, required: [], additionalProperties: false },
  },
  {
    name: 'check_fit',
    description:
      'Check whether one part shown to the customer (its ref "p..." from a search result or from the line about the card ' +
      'they replied to) fits the car the customer named. Answers yes, no or unknown by our catalog data. Counts as a search.',
    strict: true,
    input_schema: {
      type: 'object',
      properties: {
        part_ref: { type: 'string', description: 'Ref of the shown part, like "p123".' },
        make: { type: 'string', description: 'Car make in Latin letters.' },
        model: { type: 'string', description: 'Car model in Latin letters, without the make.' },
        year: { type: 'integer', description: 'Model year.' },
        engine: { type: 'string', description: 'Engine as the customer wrote it, or "" when not given.' },
      },
      required: ['part_ref', 'make', 'model', 'year', 'engine'],
      additionalProperties: false,
    },
  },
  {
    name: 'show_parts',
    description: 'Show the candidates you picked (refs from search_by_vehicle in this turn) to the customer as cards.',
    strict: true,
    input_schema: {
      type: 'object',
      properties: {
        refs: { type: 'array', items: { type: 'string' }, description: 'Refs like "c1" from the candidates.' },
        reply_language: { type: 'string', enum: [...LANGS], description: 'The language of your reply.' },
      },
      required: ['refs', 'reply_language'],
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
  /** False when the chat has used up its code searches; unset means no limit. */
  allowSearch?: (chatId: number) => Promise<boolean>;
  /** The chat's newest VIN row (last 24 h), loaded at the start of the turn. */
  chatCar?: ChatVehicle | null;
}

/** Offers found during one AI turn; rendered as cards after the turn. */
export interface TurnCards {
  lang: Lang | null;
  /** Each with the search it came from: its order button carries that id. */
  offers: { result: CodeSearchResult; searchLogId: number }[];
  /**
   * Set when cards were found by car: the bot then sends the alert (and "N more").
   * byVin: the car is the customer's VIN car, so the alert says "picked by VIN".
   */
  vehicle: { more: number; byVin: boolean } | null;
  /** byVin of the latest vehicle search of the turn, for show_parts. */
  lastVehicleByVin: boolean;
  /** Candidate refs ("c1"...) of this turn's vehicle searches, for show_parts. Never kept between turns. */
  candidates: Map<string, { productId: number; searchLogId: number }>;
}

export function newTurnCards(): TurnCards {
  return { lang: null, offers: [], vehicle: null, lastVehicleByVin: false, candidates: new Map() };
}

function addCards(cards: TurnCards, results: CodeSearchResult[], searchLogId: number): void {
  for (const r of results) {
    if (!cards.offers.some((o) => o.result.offerId === r.offerId)) cards.offers.push({ result: r, searchLogId });
  }
}

const LIMIT_REACHED = JSON.stringify({
  limit_reached: true,
  note: 'The customer searched too often. Tell them to try again later. Do not search again in this turn.',
});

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
  const brand = strOrNull(input, 'brand', 64);
  const replyLanguage = lang(input, 'reply_language');
  if (ctx.allowSearch && !(await ctx.allowSearch(ctx.chatId))) return LIMIT_REACHED;
  const results = await searchByCode(ctx.db, code, ctx.defaultMarkupPercent, brand);
  const searchLogId = await logSearch(ctx.db, {
    chatId: ctx.chatId,
    source: 'ai',
    query: code,
    codeNorm: normalizeCode(code),
    resultsCount: results.length,
    brand,
  });

  cards.lang = replyLanguage;
  addCards(cards, results, searchLogId);

  // No prices here on purpose: the model must not repeat or change them. Only
  // what the customer sees on the cards: for an analog no dealer article code
  // and no dealer description exist in this result at all.
  return JSON.stringify({
    found: results.length,
    items: results.map((r) => ({ ref: partRef(r), code: r.displayCode, ...partItem(r, replyLanguage) })),
    note: 'Shown to the customer as cards. Do not repeat prices. Never write a part code the customer did not write.',
  });
}

const MAX_QUERY_LENGTH = 255; // search_log.query

const SHOWN_NOTE =
  'Shown as cards, followed by our message asking for the VIN or the part code. Say one short line; do not ask for the VIN or code yourself. Do not repeat prices.';
const SHOWN_BY_VIN_NOTE =
  'Shown as cards, followed by our message that the part was picked by the VIN and will be checked before sending. Say one short line. Do not repeat prices; do not ask for the VIN or the part code (the customer already sent the VIN).';

/**
 * The customer named the car for their VIN row (model unknown or decoded car rejected,
 * or not confirmed and named another car): the row takes that car as this
 * chat's claim. Confirmed rows are never changed here. Returns the row as it
 * is now.
 */
async function claimChatCar(ctx: ToolContext, q: { make: string; model: string; year: number }): Promise<ChatVehicle | null> {
  const car = ctx.chatCar ?? null;
  if (!car) return null;
  const sameMake = car.make === null || canonicalMake(car.make) === canonicalMake(q.make);
  const waiting = car.status === 'need_model';
  const otherCar = car.status === 'asked' && !vehicleMatchesCar(q, car);
  if (!(waiting && sameMake) && !otherCar) return car;
  const claimed: ChatVehicle = {
    ...car,
    make: q.make,
    model: q.model,
    year: q.year,
    engine: null,
    chassis: null,
    source: 'customer',
    status: 'confirmed',
    rejected: otherCar ? `${carLabel({ ...car, engine: null })} (${car.source})` : car.rejected,
  };
  await updateChatVehicle(
    ctx.db,
    car.id,
    { make: claimed.make, model: claimed.model, year: claimed.year, engine: null, chassis: null, source: 'customer', status: 'confirmed', rejected: claimed.rejected },
    new Date(),
  );
  ctx.chatCar = claimed;
  return claimed;
}

async function vehicleTool(input: Input, ctx: ToolContext, cards: TurnCards): Promise<string> {
  const make = str(input, 'make').slice(0, 64);
  const model = str(input, 'model').slice(0, 128);
  const year = intOrNull(input, 'year');
  if (year === null || year < MIN_YEAR || year > MAX_YEAR) throw new ToolInputError('year must be a model year');
  const partType = strOrNull(input, 'part_type', 64);
  if (partType !== null && !PART_TYPE_NAMES.includes(partType)) throw new ToolInputError(`part_type must be one of the list or null`);
  const partAsWritten = strOrNull(input, 'part_as_written', 255);
  const page = Math.max(1, intOrNull(input, 'page') ?? 1);
  const replyLanguage = lang(input, 'reply_language');
  if (ctx.allowSearch && !(await ctx.allowSearch(ctx.chatId))) return LIMIT_REACHED;

  const found = await searchByVehicle(
    ctx.db,
    {
      make,
      model,
      year,
      partType,
      chassis: strOrNull(input, 'chassis', 64),
      engine: strOrNull(input, 'engine', 64),
      modification: strOrNull(input, 'modification', 128),
      position: strOrNull(input, 'position', 64),
    },
    ctx.defaultMarkupPercent,
  );
  // The customer's VIN car: a claim when they named the car, and whether these cards are for it.
  const vinCar = await claimChatCar(ctx, { make, model, year });
  const byVin = vinCar !== null && (vinCar.status === 'confirmed' || vinCar.status === 'asked') && vehicleMatchesCar({ make, model, year }, vinCar);
  cards.lastVehicleByVin = byVin;
  // Logged (and counted for the limit) like a code search; readable for Jora.
  const searchLogId = await logSearch(ctx.db, {
    chatId: ctx.chatId,
    source: 'vehicle',
    query: `${make.toUpperCase()} ${model.toUpperCase()} ${year} · ${partType ?? partAsWritten ?? ''}`.slice(0, MAX_QUERY_LENGTH),
    codeNorm: '',
    resultsCount: found.offers.length,
    chatVehicleId: byVin ? vinCar.id : null,
  });
  cards.lang = replyLanguage;
  const dropped = found.droppedFilters.length > 0 ? { ignored_details: found.droppedFilters } : {};

  if (found.offers.length > 0) {
    const pageOffers = found.offers.slice((page - 1) * VEHICLE_PAGE_SIZE, page * VEHICLE_PAGE_SIZE);
    const more = Math.max(0, found.offers.length - page * VEHICLE_PAGE_SIZE);
    if (pageOffers.length > 0) {
      addCards(cards, pageOffers, searchLogId);
      cards.vehicle = { more, byVin };
    }
    return JSON.stringify({
      found: found.offers.length,
      shown: pageOffers.length,
      more,
      items: pageOffers.map((r) => ({ ref: partRef(r), ...partItem(r, replyLanguage) })),
      ...dropped,
      note: byVin ? SHOWN_BY_VIN_NOTE : SHOWN_NOTE,
    });
  }
  // The customer already sent a VIN: ask only for the part code, never the VIN again.
  const askFor = ctx.chatCar
    ? 'the part code only (the customer already sent the VIN: do not ask for it or mention it)'
    : 'the part code or the VIN';
  if (found.candidates.length > 0) {
    const listed = found.candidates.map((c) => {
      const ref = `c${cards.candidates.size + 1}`;
      cards.candidates.set(ref, { productId: c.productId, searchLogId });
      return { ref, name: c.name, position: c.position };
    });
    return JSON.stringify({
      found: 0,
      candidates: listed,
      ...dropped,
      note: `Parts that fit this car. Pick the ones that are the customer's part and call show_parts; if none is, ask for ${askFor}.`,
    });
  }
  return JSON.stringify({ found: 0, ...dropped, note: `Nothing in our stock fits this car. Ask for ${askFor}.` });
}

async function showPartsTool(input: Input, ctx: ToolContext, cards: TurnCards): Promise<string> {
  const refs = input.refs;
  if (!Array.isArray(refs) || !refs.every((r) => typeof r === 'string')) throw new ToolInputError('refs must be an array of strings');
  const replyLanguage = lang(input, 'reply_language');
  const picked = refs.map((ref) => {
    const c = cards.candidates.get(ref);
    if (!c) throw new ToolInputError(`Unknown ref ${ref}: call search_by_vehicle again`);
    return c;
  });
  const results = (await offersForProducts(ctx.db, [...new Set(picked.map((c) => c.productId))], ctx.defaultMarkupPercent)).slice(
    0,
    VEHICLE_PAGE_SIZE,
  );
  cards.lang = replyLanguage;
  for (const r of results) addCards(cards, [r], picked.find((c) => c.productId === r.productId)!.searchLogId);
  if (results.length > 0) cards.vehicle = { more: 0, byVin: cards.lastVehicleByVin };
  return JSON.stringify({
    shown: results.length,
    items: results.map((r) => ({ ref: partRef(r), ...partItem(r, replyLanguage) })),
    note: cards.lastVehicleByVin ? SHOWN_BY_VIN_NOTE : SHOWN_NOTE,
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

/** The customer answered the "which model?" question for their VIN car with the model only. */
async function setCarTool(input: Input, ctx: ToolContext): Promise<string> {
  const make = str(input, 'make').trim().slice(0, 64);
  const model = str(input, 'model').trim().slice(0, 128);
  const year = intOrNull(input, 'year');
  if (make === '' || model === '') throw new ToolInputError('make and model must not be empty');
  if (year === null || year < MIN_YEAR || year > MAX_YEAR) throw new ToolInputError(`year must be ${MIN_YEAR}-${MAX_YEAR}`);
  const before = ctx.chatCar ?? null;
  const after = await claimChatCar(ctx, { make, model, year });
  if (after === null || after === before) {
    return JSON.stringify({ saved: false, note: 'Not saved: there is no car without a model from this customer\'s VIN, or the make differs.' });
  }
  return JSON.stringify({ saved: true, car: carLabel(after), note: 'If no part was named yet in this conversation, ask which part they need.' });
}

/** The customer asked to forget their VIN car: the row is dropped, the turn goes on without it. */
async function clearCarTool(ctx: ToolContext): Promise<string> {
  const car = ctx.chatCar ?? null;
  if (!car) return JSON.stringify({ cleared: false, note: 'There is no car from a VIN in this chat.' });
  await updateChatVehicle(ctx.db, car.id, { status: 'dropped' }, new Date());
  ctx.chatCar = null;
  return JSON.stringify({ cleared: true, note: 'Ask for the car make, model and year, or the part code, if they are needed.' });
}

const FIT_NOTES: Record<'yes' | 'no' | 'unknown', string> = {
  yes: 'By our catalog data this part fits this car. Say so and add that we check the part by the VIN or the part code before sending.',
  no: 'By our catalog data this part does not fit this car. Say so; offer to look for this part for their car (search_by_vehicle).',
  unknown: 'We have no car data for this part. Say that we cannot check it here; ask for the car VIN or the original part code.',
};

/** Does a part shown to this chat fit the car the customer named? Never lists cars. */
async function checkFitTool(input: Input, ctx: ToolContext, cards: TurnCards): Promise<string> {
  const ref = str(input, 'part_ref').trim();
  const m = /^p(\d+)$/.exec(ref);
  if (!m) throw new ToolInputError('part_ref must be a ref like "p123" from a search result or the replied card');
  const offerId = Number(m[1]);
  const make = str(input, 'make').trim().slice(0, 64);
  const model = str(input, 'model').trim().slice(0, 128);
  const year = intOrNull(input, 'year');
  if (make === '' || model === '') throw new ToolInputError('make and model must not be empty');
  if (year === null || year < MIN_YEAR || year > MAX_YEAR) throw new ToolInputError(`year must be ${MIN_YEAR}-${MAX_YEAR}`);
  // Only parts this customer was shown: a ref is no key to the whole catalog.
  const shown = cards.offers.some((o) => o.result.offerId === offerId) || (await wasShown(ctx.db, ctx.chatId, offerId));
  if (!shown) return JSON.stringify({ checked: false, note: 'Unknown part: only parts shown to this customer can be checked.' });
  if (ctx.allowSearch && !(await ctx.allowSearch(ctx.chatId))) return LIMIT_REACHED;

  const [rows] = await ctx.db.query<RowDataPacket[]>('SELECT product_id FROM offers WHERE id = ?', [offerId]);
  if (!rows[0]) return JSON.stringify({ checked: false, note: 'This part is no longer in our stock.' });
  const fits = await productFitsCar(ctx.db, rows[0].product_id as number, { make, model, year, engine: strOrNull(input, 'engine', 64) });
  await logSearch(ctx.db, {
    chatId: ctx.chatId,
    source: 'fit',
    query: `${make.toUpperCase()} ${model.toUpperCase()} ${year} · ${ref}`.slice(0, MAX_QUERY_LENGTH),
    codeNorm: '',
    resultsCount: fits === 'yes' ? 1 : 0,
  });
  return JSON.stringify({ fits, note: FIT_NOTES[fits] });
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
      case 'search_by_vehicle':
        return result(await vehicleTool(input, ctx, cards));
      case 'set_car':
        return result(await setCarTool(input, ctx));
      case 'clear_car':
        return result(await clearCarTool(ctx));
      case 'check_fit':
        return result(await checkFitTool(input, ctx, cards));
      case 'show_parts':
        return result(await showPartsTool(input, ctx, cards));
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
