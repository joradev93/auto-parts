// Integration test against the local MySQL from .env (transaction + rollback).
import { after, afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import type Anthropic from '@anthropic-ai/sdk';
import type { PoolConnection, ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { pool } from '../src/db.ts';
import { getActiveConversation } from '../src/ai/conversation-store.ts';
import { systemPrompt } from '../src/ai/system-prompt.ts';

const SYSTEM_PROMPT = systemPrompt(null);
import { TOOLS, newTurnCards, runTool, type ToolContext, type TurnCards } from '../src/ai/tools.ts';
import { refreshDerived } from '../src/enrichment/load.ts';
import { createChatVehicle, getChatVehicle, getChatVehicleById, type ChatVehicle } from '../src/vin/vin-store.ts';
import { rememberCard } from '../src/cards/card-messages.ts';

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
  const conversationId = await getActiveConversation(
    conn,
    CHAT,
    new Date(),
    { idleMinutes: 30, maxMessagesPerConversation: 40 },
    'test',
  );
  ctx = { db: conn, chatId: CHAT, conversationId, defaultMarkupPercent: 15 };
  cards = newTurnCards();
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
    ['search_by_code', 'search_by_vehicle', 'set_car', 'clear_car', 'check_fit', 'show_parts', 'save_request'],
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
  const ref = `p${cards.offers[0]!.result.offerId}`;
  assert.deepEqual(body.items, [{ ref, code: 'ZZT-001', brand: 'ZZTEST', title: 'Колодки', match: 'exact' }]);
  assert.doesNotMatch(contentOf(r), /priceAmd|price_amd|840|800/); // no price data (the note may say "prices")
  assert.equal(cards.offers.length, 1);
  assert.equal(cards.offers[0]?.result.priceAmd, 840);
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

/** An enriched product found through a cross-ref; its description contains its own code. */
async function addAnalog(): Promise<void> {
  const [d] = await conn.query<ResultSetHeader>("INSERT INTO dealers (code, name, markup_percent) VALUES ('ZZ_TOOLS2', 'ZZ', 5)");
  const [p] = await conn.query<ResultSetHeader>(
    "INSERT INTO products (brand, code_norm, code_raw, description) VALUES ('ZZTEST', 'ZZT003', 'ZZT-003', 'Опора, ZZT-003')",
  );
  await conn.query('INSERT INTO offers (dealer_id, product_id, qty, price_amd, synced_at) VALUES (?, ?, 1, 1000, NOW())', [
    d.insertId,
    p.insertId,
  ]);
  await conn.query(
    `INSERT INTO product_info (product_id, status, name_ru, is_car_maker, researched_at, file_sha256, loaded_at)
     VALUES (?, 'done', 'Опора шаровая', 0, NOW(), ?, NOW())`,
    [p.insertId, 'a'.repeat(64)],
  );
  await conn.query(
    "INSERT INTO product_cross_refs (product_id, type, brand, code, code_norm, verified) VALUES (?, 'oem', 'TOYOTA', 'ZZ330-09295', 'ZZ33009295', 1)",
    [p.insertId],
  );
}

test('tool items carry the safe part details: position, brand country, made in; never cross-refs', async () => {
  await addAnalog();
  await conn.query(
    "UPDATE product_info i JOIN products p ON p.id = i.product_id SET i.position = 'front axle', i.brand_country = 'Germany', i.made_in = 'China' WHERE p.brand = 'ZZTEST'",
  );
  const r = await runTool(toolUse('search_by_code', { code: 'ZZ330-09295', brand: null, reply_language: 'ru' }), ctx, cards);
  const item = JSON.parse(contentOf(r)).items[0];
  assert.deepEqual([item.position, item.brand_country, item.made_in], ['front axle', 'Germany', 'China']);
  assert.doesNotMatch(contentOf(r), /TOYOTA/);
});

test('search_by_code input has a nullable brand, required as strict tools need', () => {
  const schema = TOOLS[0]!.input_schema as { properties: Record<string, unknown>; required: string[] };
  assert.ok(schema.properties.brand);
  assert.ok(schema.required.includes('brand'));
});

test('tool result for an analog has the customer code and no dealer code or description', async () => {
  await addAnalog();
  const r = await runTool(toolUse('search_by_code', { code: 'ZZ330-09295', brand: null, reply_language: 'ru' }), ctx, cards);
  const body = JSON.parse(contentOf(r));
  const ref = `p${cards.offers[0]!.result.offerId}`;
  assert.deepEqual(body.items, [{ ref, code: 'ZZ330-09295', brand: 'ZZTEST', title: 'Опора шаровая', match: 'analog' }]);
  assert.doesNotMatch(contentOf(r), /ZZT-?003/);
  assert.match(body.note, /Never write a part code the customer did not write/);
});

test('brand input filters analogs and is stored in search_log', async () => {
  await addAnalog();
  const r = await runTool(toolUse('search_by_code', { code: 'ZZ33009295', brand: 'Meyle', reply_language: 'en' }), ctx, cards);
  assert.equal(JSON.parse(contentOf(r)).found, 0);
  const [rows] = await conn.query<RowDataPacket[]>('SELECT brand FROM search_log WHERE telegram_chat_id = ?', [CHAT]);
  assert.deepEqual(rows.map((x) => x.brand), ['MEYLE']);
});

test('cards carry the search log id', async () => {
  await runTool(toolUse('search_by_code', { code: 'ZZT-001', brand: null, reply_language: 'hy' }), ctx, cards);
  const [rows] = await conn.query<RowDataPacket[]>('SELECT id FROM search_log WHERE telegram_chat_id = ?', [CHAT]);
  assert.equal(cards.offers[0]?.searchLogId, rows[0]?.id);
});

test('SYSTEM_PROMPT forbids part codes the customer did not write', () => {
  assert.match(SYSTEM_PROMPT, /Never write a part code the customer did not write/);
  assert.match(SYSTEM_PROMPT, /brand/);
});

test('a limited search returns limit_reached and logs nothing; the earlier cards stay', async () => {
  let allowed = 1;
  const limited: ToolContext = { ...ctx, allowSearch: async () => allowed-- > 0 };
  const r1 = await runTool(toolUse('search_by_code', { code: 'ZZT-001', brand: null, reply_language: 'hy' }), limited, cards);
  assert.equal(JSON.parse(contentOf(r1)).found, 1);
  const r2 = await runTool(toolUse('search_by_code', { code: 'ZZT-001', brand: null, reply_language: 'hy' }), limited, cards);
  assert.equal(r2.is_error, undefined);
  assert.equal(JSON.parse(contentOf(r2)).limit_reached, true);
  const [rows] = await conn.query<RowDataPacket[]>('SELECT COUNT(*) AS n FROM search_log WHERE telegram_chat_id = ?', [CHAT]);
  assert.equal(Number(rows[0]?.n), 1);
  assert.equal(cards.offers.length, 1);
});

test('SYSTEM_PROMPT tells the model not to mention saving the request', () => {
  assert.match(SYSTEM_PROMPT, /Never tell the customer that you save or record their request/);
});

// --- search by car -------------------------------------------------------------

/** `n` typed products (ball joints) and one untyped product for ZZMAKE ZZRUNNER 2009-2015. */
async function addCarParts(n: number): Promise<void> {
  const [d] = await conn.query<ResultSetHeader>("INSERT INTO dealers (code, name, markup_percent) VALUES ('ZZ_CAR', 'ZZ', 5)");
  const add = async (code: string, name: string, price: number) => {
    const [p] = await conn.query<ResultSetHeader>(
      'INSERT INTO products (brand, code_norm, code_raw, description) VALUES (?, ?, ?, ?)',
      ['ZZTEST', code, code, `Опора ${code}`],
    );
    await conn.query('INSERT INTO offers (dealer_id, product_id, qty, price_amd, synced_at) VALUES (?, ?, 1, ?, NOW())', [
      d.insertId,
      p.insertId,
      price,
    ]);
    await conn.query(
      `INSERT INTO product_info (product_id, status, name_en, is_car_maker, researched_at, file_sha256, loaded_at)
       VALUES (?, 'done', ?, 0, NOW(), ?, NOW())`,
      [p.insertId, name, 'a'.repeat(64)],
    );
    await conn.query(
      "INSERT INTO product_fitment (product_id, make, model, year_from, year_to, verified) VALUES (?, 'ZZMAKE', 'ZZRUNNER III', 2009, 2015, 1)",
      [p.insertId],
    );
  };
  for (let i = 1; i <= n; i++) await add(`ZZC${100 + i}`, 'Ball joint', 1000 + i);
  await add('ZZC999', 'Odd part', 500);
  await refreshDerived(conn);
}

const vehicleInput = (over: Record<string, unknown> = {}) => ({
  make: 'ZZMake',
  model: 'zz runner',
  year: 2012,
  part_type: 'ball joint',
  part_as_written: 'sharavo',
  chassis: '',
  engine: '',
  modification: '',
  position: '',
  page: 1,
  reply_language: 'hy',
  ...over,
});

test('vehicle search adds vehicle cards and asks for the alert', async () => {
  await addCarParts(2);
  const r = await runTool(toolUse('search_by_vehicle', vehicleInput()), ctx, cards);
  const body = JSON.parse(contentOf(r));
  assert.equal(body.found, 2);
  assert.equal(body.shown, 2);
  assert.equal(body.more, 0);
  assert.ok(body.items.every((i: { match: string }) => i.match === 'vehicle'));
  assert.equal(cards.offers.length, 2);
  assert.ok(cards.offers.every((o) => o.result.match === 'vehicle'));
  assert.deepEqual(cards.vehicle, { more: 0, byVin: false });
  assert.equal(cards.lang, 'hy');
});

test('page 2 shows the next offers and more counts down', async () => {
  await addCarParts(12);
  const p1 = JSON.parse(contentOf(await runTool(toolUse('search_by_vehicle', vehicleInput()), ctx, cards)));
  assert.deepEqual([p1.found, p1.shown, p1.more], [12, 10, 2]);
  assert.deepEqual(cards.vehicle, { more: 2, byVin: false });
  const next = newTurnCards();
  const p2 = JSON.parse(contentOf(await runTool(toolUse('search_by_vehicle', vehicleInput({ page: 2 })), ctx, next)));
  assert.deepEqual([p2.found, p2.shown, p2.more], [12, 2, 0]);
  assert.equal(next.offers.length, 2);
});

test('vehicle search is logged as vehicle and counts for the limit', async () => {
  await addCarParts(1);
  await runTool(toolUse('search_by_vehicle', vehicleInput()), ctx, cards);
  const [rows] = await conn.query<RowDataPacket[]>('SELECT source, query, code_norm FROM search_log WHERE telegram_chat_id = ?', [CHAT]);
  assert.deepEqual(rows.map((x) => [x.source, x.query, x.code_norm]), [['vehicle', 'ZZMAKE ZZ RUNNER 2012 · ball joint', '']]);
  const limited: ToolContext = { ...ctx, allowSearch: async () => false };
  const r = await runTool(toolUse('search_by_vehicle', vehicleInput()), limited, newTurnCards());
  assert.equal(JSON.parse(contentOf(r)).limit_reached, true);
});

test('candidates come back without codes; show_parts shows the picked ones', async () => {
  await addCarParts(1);
  const r = await runTool(toolUse('search_by_vehicle', vehicleInput({ part_type: null })), ctx, cards);
  const body = JSON.parse(contentOf(r));
  assert.equal(body.found, 0);
  assert.deepEqual(body.candidates.map((c: { name: string }) => c.name).sort(), ['Ball joint', 'Odd part']);
  assert.doesNotMatch(contentOf(r), /ZZC\d/);
  const odd = body.candidates.find((c: { name: string }) => c.name === 'Odd part').ref;
  const shown = await runTool(toolUse('show_parts', { refs: [odd], reply_language: 'ru' }), ctx, cards);
  assert.equal(shown.is_error, undefined);
  assert.equal(JSON.parse(contentOf(shown)).shown, 1);
  assert.deepEqual(cards.offers.map((o) => o.result.names.en), ['Odd part']);
  assert.ok(cards.vehicle);
  assert.doesNotMatch(contentOf(shown), /ZZC\d/);
});

test('show_parts with an unknown ref is an error and adds no cards', async () => {
  const r = await runTool(toolUse('show_parts', { refs: ['c7'], reply_language: 'ru' }), ctx, cards);
  assert.equal(r.is_error, true);
  assert.match(contentOf(r), /search_by_vehicle again/);
  assert.equal(cards.offers.length, 0);
});

test('vehicle tool results contain no dealer code or description', async () => {
  await addCarParts(3);
  const r = await runTool(toolUse('search_by_vehicle', vehicleInput()), ctx, cards);
  assert.doesNotMatch(contentOf(r), /ZZC\d|Опора/);
});

test('nothing fits the car: found 0 with a note to ask for the code or VIN', async () => {
  const r = await runTool(toolUse('search_by_vehicle', vehicleInput({ model: 'nothing here' })), ctx, cards);
  const body = JSON.parse(contentOf(r));
  assert.equal(body.found, 0);
  assert.equal(body.candidates, undefined);
  assert.equal(cards.vehicle, null);
});

test('SYSTEM_PROMPT has the vehicle, VIN and page rules', () => {
  assert.match(SYSTEM_PROMPT, /search_by_vehicle/);
  assert.match(SYSTEM_PROMPT, /show_parts/);
  assert.match(SYSTEM_PROMPT, /check(ed)? .*by VIN when we call/);
  assert.match(SYSTEM_PROMPT, /10 at a time/);
  assert.doesNotMatch(SYSTEM_PROMPT, /say honestly that we cannot search by VIN/);
});

test('every enum in the tool schemas matches a single declared type (the API rejects anything else)', () => {
  const check = (node: unknown, path: string): void => {
    if (typeof node !== 'object' || node === null) return;
    const n = node as Record<string, unknown>;
    if (Array.isArray(n.enum)) {
      assert.equal(typeof n.type, 'string', `${path}: an enum needs one type, got ${JSON.stringify(n.type)}`);
      for (const v of n.enum) assert.equal(typeof v, n.type, `${path}: enum value ${JSON.stringify(v)}`);
    }
    for (const [k, v] of Object.entries(n)) check(v, `${path}.${k}`);
  };
  for (const t of TOOLS) check(t.input_schema, t.name);
});

test('the tool schemas have at most 16 union-typed parameters (API limit)', () => {
  let unions = 0;
  for (const t of TOOLS) {
    const props = (t.input_schema as { properties: Record<string, { type?: unknown; anyOf?: unknown }> }).properties;
    for (const p of Object.values(props)) if (Array.isArray(p.type) || p.anyOf) unions++;
  }
  assert.ok(unions <= 16, `${unions} union-typed parameters`);
});

test('SYSTEM_PROMPT leaves the VIN/code request after car cards to the bot', () => {
  assert.match(SYSTEM_PROMPT, /do not ask for the VIN or the part code yourself/);
});

/** A VIN row of this chat in the DB, loaded as the tool context's chat car. */
async function chatCar(over: Partial<ChatVehicle> = {}): Promise<ChatVehicle> {
  const base = {
    chatId: CHAT,
    vin: 'ZZZZZZZZ1ZZ000001',
    pattern: 'ZZZZZZZZZZ',
    make: 'ZZMAKE',
    model: 'ZZRUNNER',
    year: 2012,
    engine: null,
    chassis: null,
    fuel: null,
    body: null,
    source: 'vpic' as const,
    status: 'confirmed' as const,
    pendingText: null,
    rejected: null,
    ...over,
  };
  await createChatVehicle(conn, base, new Date());
  const car = await getChatVehicle(conn, CHAT, new Date());
  assert.ok(car);
  return car;
}

test('model unknown: the customer\'s model fills the chat car as a claim', async () => {
  await addCarParts(1);
  ctx.chatCar = await chatCar({ status: 'need_model', model: null, source: 'local' });
  await runTool(toolUse('search_by_vehicle', vehicleInput({ model: 'ZZ Runner' })), ctx, cards);
  const row = await getChatVehicleById(conn, ctx.chatCar.id);
  assert.deepEqual([row?.status, row?.source, row?.model, row?.year], ['confirmed', 'customer', 'ZZ Runner', 2012]);
  assert.equal(cards.vehicle?.byVin, true);
});

test('another make does not fill a model-unknown chat car', async () => {
  await addCarParts(1);
  ctx.chatCar = await chatCar({ status: 'need_model', make: 'OTHERMAKE', model: null, source: 'local' });
  await runTool(toolUse('search_by_vehicle', vehicleInput()), ctx, cards);
  assert.equal((await getChatVehicleById(conn, ctx.chatCar.id))?.status, 'need_model');
  assert.equal(cards.vehicle?.byVin, false);
});

test('not confirmed and the customer names another car: claim, with the decoded car kept as rejected', async () => {
  await addCarParts(1);
  ctx.chatCar = await chatCar({ status: 'asked', model: 'ZZOTHER', year: 2012 });
  await runTool(toolUse('search_by_vehicle', vehicleInput()), ctx, cards);
  const row = await getChatVehicleById(conn, ctx.chatCar.id);
  assert.deepEqual([row?.status, row?.source, row?.model], ['confirmed', 'customer', 'zz runner']);
  assert.equal(row?.rejected, 'Zzmake ZZOTHER 2012 (vpic)');
  assert.equal(cards.vehicle?.byVin, true);
});

test('confirmed chat car: cards for that car are by VIN, for another model not', async () => {
  await addCarParts(1);
  ctx.chatCar = await chatCar();
  await runTool(toolUse('search_by_vehicle', vehicleInput()), ctx, cards);
  assert.equal(cards.vehicle?.byVin, true);
  const body = JSON.parse(contentOf(await runTool(toolUse('search_by_vehicle', vehicleInput()), ctx, newTurnCards())));
  assert.match(body.note, /picked by the VIN/);

  const other = newTurnCards();
  ctx.chatCar = { ...ctx.chatCar, model: 'ZZOTHER' };
  await runTool(toolUse('search_by_vehicle', vehicleInput()), ctx, other);
  assert.equal(other.vehicle?.byVin, false);
  assert.equal((await getChatVehicleById(conn, ctx.chatCar.id))?.model, 'ZZRUNNER'); // confirmed rows are not changed
});

test('no chat car: byVin false and nothing stored', async () => {
  await addCarParts(1);
  await runTool(toolUse('search_by_vehicle', vehicleInput()), ctx, cards);
  assert.equal(cards.vehicle?.byVin, false);
});

test('show_parts keeps byVin of the vehicle search', async () => {
  await addCarParts(1);
  ctx.chatCar = await chatCar();
  const r = JSON.parse(contentOf(await runTool(toolUse('search_by_vehicle', vehicleInput({ part_type: null })), ctx, cards)));
  await runTool(toolUse('show_parts', { refs: [r.candidates[0].ref], reply_language: 'hy' }), ctx, cards);
  assert.equal(cards.vehicle?.byVin, true);
});

test('SYSTEM_PROMPT explains the car line from the VIN', () => {
  assert.match(SYSTEM_PROMPT, /Car from the customer's VIN, confirmed/);
  assert.match(SYSTEM_PROMPT, /not confirmed yet/);
  assert.match(SYSTEM_PROMPT, /model unknown/);
  assert.match(SYSTEM_PROMPT, /Never repeat the VIN/);
});

test('a search for the VIN car stores its id in search_log; another car stores none', async () => {
  await addCarParts(1);
  ctx.chatCar = await chatCar();
  await runTool(toolUse('search_by_vehicle', vehicleInput()), ctx, cards);
  const last = async () => {
    const [rows] = await conn.query<RowDataPacket[]>('SELECT chat_vehicle_id FROM search_log WHERE telegram_chat_id = ? ORDER BY id DESC LIMIT 1', [CHAT]);
    return rows[0]?.chat_vehicle_id ?? null;
  };
  assert.equal(await last(), ctx.chatCar.id);
  ctx.chatCar = { ...ctx.chatCar, model: 'ZZOTHER' };
  await runTool(toolUse('search_by_vehicle', vehicleInput()), ctx, newTurnCards());
  assert.equal(await last(), null);
});

test('the chat already sent a VIN: "nothing found" and candidates ask only for the part code', async () => {
  await addCarParts(1);
  ctx.chatCar = await chatCar();
  const none = JSON.parse(contentOf(await runTool(toolUse('search_by_vehicle', vehicleInput({ model: 'nothing here' })), ctx, cards)));
  assert.doesNotMatch(none.note, /part code or the VIN/);
  assert.match(none.note, /part code/);
  const candidates = JSON.parse(contentOf(await runTool(toolUse('search_by_vehicle', vehicleInput({ part_type: 'tie rod' })), ctx, newTurnCards())));
  assert.ok(candidates.candidates);
  assert.doesNotMatch(candidates.note, /part code or the VIN/);
});

test('SYSTEM_PROMPT: with a car line from the VIN, never ask for the VIN again', () => {
  assert.match(SYSTEM_PROMPT, /never ask for the VIN again/);
});

test('SYSTEM_PROMPT rule 2 asks for the VIN only when the customer has not sent it', () => {
  assert.doesNotMatch(SYSTEM_PROMPT, /Nothing found -> ask for the part code or the car VIN\./);
  assert.doesNotMatch(SYSTEM_PROMPT, /if none is, ask for the part code or the VIN\./);
  assert.match(SYSTEM_PROMPT, /Nothing found -> ask for the part code \(and the car VIN only if the customer has not sent it\)/);
});

test('with a VIN car, "nothing found" tells the AI not to mention the VIN', async () => {
  await addCarParts(1);
  ctx.chatCar = await chatCar();
  const none = JSON.parse(contentOf(await runTool(toolUse('search_by_vehicle', vehicleInput({ model: 'nothing here' })), ctx, cards)));
  assert.match(none.note, /already sent the VIN/);
});

test('SYSTEM_PROMPT: the language rule covers refusals and off-topic replies', () => {
  assert.match(SYSTEM_PROMPT, /also when you refuse or answer an off-topic message/);
});

test('cards found for the VIN car: the note forbids asking for the VIN', async () => {
  await addCarParts(1);
  ctx.chatCar = await chatCar();
  const body = JSON.parse(contentOf(await runTool(toolUse('search_by_vehicle', vehicleInput()), ctx, cards)));
  assert.match(body.note, /do not ask for the VIN/);
});

test('set_car: a model-only answer fills the model-unknown chat car, with no search', async () => {
  ctx.chatCar = await chatCar({ status: 'need_model', model: null, source: 'local' });
  const body = JSON.parse(contentOf(await runTool(toolUse('set_car', { make: 'ZZMAKE', model: 'ZZ Runner', year: 2012 }), ctx, cards)));
  assert.equal(body.saved, true);
  const row = await getChatVehicleById(conn, ctx.chatCar.id);
  assert.deepEqual([row?.status, row?.source, row?.model, row?.year], ['confirmed', 'customer', 'ZZ Runner', 2012]);
  assert.equal(cards.offers.length, 0);
  assert.equal(cards.vehicle, null);
});

test('set_car: another make, a confirmed car or no chat car is not changed', async () => {
  const set = async () =>
    JSON.parse(contentOf(await runTool(toolUse('set_car', { make: 'OTHERMAKE', model: 'X', year: 2012 }), ctx, cards)));
  assert.equal((await set()).saved, false); // no chat car
  ctx.chatCar = await chatCar({ status: 'need_model', model: null, source: 'local' });
  assert.equal((await set()).saved, false);
  assert.equal((await getChatVehicleById(conn, ctx.chatCar.id))?.status, 'need_model');
  ctx.chatCar = await chatCar();
  assert.equal((await set()).saved, false);
  assert.equal((await getChatVehicleById(conn, ctx.chatCar.id))?.model, 'ZZRUNNER');
});

test('set_car is a strict tool with make, model and year only', () => {
  const tool = TOOLS.find((t) => t.name === 'set_car');
  assert.ok(tool);
  assert.equal(tool.strict, true);
  assert.deepEqual(tool.input_schema.required, ['make', 'model', 'year']);
});

test('SYSTEM_PROMPT: a model-only answer for a model-unknown VIN car calls set_car', () => {
  assert.match(SYSTEM_PROMPT, /names the model but no part -> call set_car/);
});

test('clear_car: drops the chat car, so the rest of the turn and later turns have no VIN car', async () => {
  ctx.chatCar = await chatCar();
  const id = ctx.chatCar.id;
  const body = JSON.parse(contentOf(await runTool(toolUse('clear_car', {}), ctx, cards)));
  assert.equal(body.cleared, true);
  assert.equal(ctx.chatCar, null);
  assert.equal((await getChatVehicleById(conn, id))?.status, 'dropped');
  assert.equal(await getChatVehicle(conn, CHAT, new Date()), null);
  // The next search is not for the VIN car and may ask for the VIN.
  const none = JSON.parse(contentOf(await runTool(toolUse('search_by_vehicle', vehicleInput({ model: 'nothing here' })), ctx, cards)));
  assert.match(none.note, /part code or the VIN/);
});

test('clear_car without a chat car: nothing to clear', async () => {
  const body = JSON.parse(contentOf(await runTool(toolUse('clear_car', {}), ctx, cards)));
  assert.equal(body.cleared, false);
});

test('clear_car is a strict tool without input', () => {
  const tool = TOOLS.find((t) => t.name === 'clear_car');
  assert.ok(tool);
  assert.equal(tool.strict, true);
  assert.deepEqual(tool.input_schema.required, []);
  assert.deepEqual(tool.input_schema.properties, {});
});

test('SYSTEM_PROMPT: asking to forget the VIN car calls clear_car; no promises without a tool', () => {
  assert.match(SYSTEM_PROMPT, /call clear_car/);
  assert.match(SYSTEM_PROMPT, /Never promise anything that no tool does/);
});

test('SYSTEM_PROMPT: "nothing found" means not in stock, never "code/type not found"', () => {
  assert.match(SYSTEM_PROMPT, /Nothing found means we do not have this part for this car now/);
});

test('SYSTEM_PROMPT: the bot is in Telegram, no website', () => {
  assert.match(SYSTEM_PROMPT, /never mention a website/);
});

test('SYSTEM_PROMPT: Armenian part names use the common words, like vtulka', () => {
  assert.match(SYSTEM_PROMPT, /ստաբիլիզատորի վտուլկա \(втулка стабилизатора\)/);
  assert.match(SYSTEM_PROMPT, /Do not make up Armenian words for parts/);
});

test('SYSTEM_PROMPT: "which cars does it fit" gets no car list, but an offer to check their car', () => {
  assert.match(SYSTEM_PROMPT, /which cars a part fits/);
  assert.match(SYSTEM_PROMPT, /\[The customer replied to our message/);
});

// --- check_fit ---------------------------------------------------------------

const fitInput = (ref: string, over: Record<string, unknown> = {}) => ({ part_ref: ref, make: 'ZZMake', model: 'zz runner', year: 2012, engine: '', ...over });
const checkFit = async (ref: string, over: Record<string, unknown> = {}, c: ToolContext = ctx, t: TurnCards = cards) =>
  JSON.parse(contentOf(await runTool(toolUse('check_fit', fitInput(ref, over)), c, t)));
const fitLogs = async () => {
  const [rows] = await conn.query<RowDataPacket[]>("SELECT query, results_count FROM search_log WHERE telegram_chat_id = ? AND source = 'fit'", [CHAT]);
  return rows.map((r) => [r.query, r.results_count]);
};

test('check_fit: a part shown in this turn fits a car of its fitment, not another year', async () => {
  await addCarParts(1);
  await runTool(toolUse('search_by_vehicle', vehicleInput()), ctx, cards);
  const ref = `p${cards.offers[0]!.result.offerId}`;
  assert.equal((await checkFit(ref)).fits, 'yes');
  assert.equal((await checkFit(ref, { year: 2020 })).fits, 'no');
  assert.deepEqual(await fitLogs(), [
    [`ZZMAKE ZZ RUNNER 2012 · ${ref}`, 1],
    [`ZZMAKE ZZ RUNNER 2020 · ${ref}`, 0],
  ]);
});

test('check_fit: a part shown in an earlier turn (a remembered card) can be checked', async () => {
  await addCarParts(1);
  await runTool(toolUse('search_by_vehicle', vehicleInput()), ctx, cards);
  const offerId = cards.offers[0]!.result.offerId;
  await rememberCard(conn, CHAT, 77, offerId);
  assert.equal((await checkFit(`p${offerId}`, {}, ctx, newTurnCards())).fits, 'yes');
});

test('check_fit: a part without car data is unknown', async () => {
  await runTool(toolUse('search_by_code', { code: 'zzt-001', brand: null, reply_language: 'ru' }), ctx, cards);
  assert.equal((await checkFit(`p${cards.offers[0]!.result.offerId}`)).fits, 'unknown');
});

test('check_fit: a part never shown to this chat is not checked and not logged', async () => {
  await addCarParts(1);
  await runTool(toolUse('search_by_vehicle', vehicleInput()), ctx, cards);
  const ref = `p${cards.offers[0]!.result.offerId}`;
  const body = await checkFit(ref, {}, ctx, newTurnCards());
  assert.equal(body.checked, false);
  assert.equal(body.fits, undefined);
  assert.deepEqual(await fitLogs(), []);
});

test('check_fit: counts against the search limit', async () => {
  await addCarParts(1);
  await runTool(toolUse('search_by_vehicle', vehicleInput()), ctx, cards);
  const limited: ToolContext = { ...ctx, allowSearch: async () => false };
  assert.equal((await checkFit(`p${cards.offers[0]!.result.offerId}`, {}, limited)).limit_reached, true);
});

test('check_fit: a bad ref is an input error', async () => {
  const r = await runTool(toolUse('check_fit', fitInput('ZZT-001')), ctx, cards);
  assert.equal(r.is_error, true);
});

test('check_fit is a strict tool', () => {
  const tool = TOOLS.find((t) => t.name === 'check_fit');
  assert.ok(tool);
  assert.equal(tool.strict, true);
  assert.deepEqual(tool.input_schema.required, ['part_ref', 'make', 'model', 'year', 'engine']);
});

test('SYSTEM_PROMPT: details of a shown part may be told; a fit question goes to check_fit', () => {
  assert.match(SYSTEM_PROMPT, /call check_fit/);
  assert.match(SYSTEM_PROMPT, /unless check_fit said "yes"/);
  assert.match(SYSTEM_PROMPT, /made_in/);
});

test('SYSTEM_PROMPT slang: apora / opora / podushka mean a mount', () => {
  assert.match(SYSTEM_PROMPT, /apora, opora, podushka -> mount/);
  assert.match(SYSTEM_PROMPT, /amortizatori apora = shock absorber mount/);
});

test('SYSTEM_PROMPT: no greeting unless the customer greets', () => {
  assert.match(SYSTEM_PROMPT, /Do not greet the customer/);
});
