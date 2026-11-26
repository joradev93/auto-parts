// What the bot says to a VIN, the confirm buttons and the AI car note,
// against the local MySQL (rolled-back transaction); vPIC is a fake fetch.
import { after, afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { PoolConnection, RowDataPacket } from 'mysql2/promise';
import { pool } from '../src/db.ts';
import { TEXTS } from '../src/bot/texts.ts';
import { fill } from '../src/orders/messages.ts';
import type { ChatInfo } from '../src/orders/service.ts';
import { createVinService, type VinService } from '../src/vin/service.ts';
import { getChatVehicle } from '../src/vin/vin-store.ts';
import { checkDigitValid } from '../src/vin/vin.ts';
import type { FetchFn } from '../src/vin/vpic.ts';

const camry = JSON.parse(readFileSync(new URL('./fixtures/vpic-camry-2012.json', import.meta.url), 'utf8'));
const CAMRY = '4T1BF1FK0CU123456';
const CHAT = -999301;
const ADMIN = -999302;
const T0 = new Date('2026-11-19T10:00:00Z');
const chat = (chatId = CHAT): ChatInfo => ({ chatId, lang: 'ru', name: null, username: null });

let conn: PoolConnection;
let calls: number;
let clock: Date;
let vin: VinService;

// Only the Camry VIN is known to the fake vPIC; others get "no model".
const fetchFn: FetchFn = async (url) => {
  calls++;
  const body = url.includes('4T1BF1FK') ? camry : { Results: [{ Make: '', Model: '', ErrorCode: '14' }] };
  return { ok: true, status: 200, json: async () => body };
};

beforeEach(async () => {
  conn = await pool.getConnection();
  await conn.beginTransaction();
  await conn.query("DELETE FROM vin_patterns WHERE pattern IN ('4T1BF1FKCU', 'WBAXXXXXHX', 'QQQXXXXXHX', 'LGXCE4CBR2')");
  await conn.query('INSERT INTO admins (telegram_chat_id, created_at) VALUES (?, ?)', [ADMIN, T0]);
  calls = 0;
  clock = T0;
  vin = createVinService({ db: conn, fetchFn, now: () => clock });
});

afterEach(async () => {
  await conn.rollback();
  conn.release();
});

after(async () => {
  await pool.end();
});

/** Camry VINs of the same pattern with serial `n` and a valid check digit. */
const camryNo = (n: number): string => {
  const serial = String(100000 + n);
  for (const d of '0123456789X') {
    const v = `4T1BF1FK${d}CU${serial}`;
    if (checkDigitValid(v)) return v;
  }
  throw new Error('no check digit');
};

const later = (seconds: number) => {
  clock = new Date(clock.getTime() + seconds * 1000);
};
const buttons = (markup: unknown) =>
  (markup as { inline_keyboard: { text: string; callback_data: string }[][] }).inline_keyboard.flat().map((b) => [b.text, b.callback_data]);

test('a decoded car is shown with yes/no buttons; the text with the VIN is kept', async () => {
  const r = await vin.onVin(chat(), CAMRY, 'kalodka');
  // "kalodka" is Armenian in Latin letters: the question is in Armenian.
  assert.equal(r.text, fill(TEXTS.vinConfirm.hy, { car: 'Toyota Camry 2012, 2AR-FE' }));
  const row = await getChatVehicle(conn, CHAT, clock);
  assert.deepEqual(buttons(r.markup), [
    [TEXTS.vinYes.hy, `v:${row?.id}:y`],
    [TEXTS.vinNo.hy, `v:${row?.id}:n`],
  ]);
  assert.deepEqual([row?.status, row?.source, row?.pendingText, row?.vin], ['asked', 'vpic', 'kalodka', CAMRY]);
  // "Yes" is green, "No" keeps the default style.
  const styles = (r.markup as { inline_keyboard: { style?: string }[][] }).inline_keyboard.flat().map((b) => b.style);
  assert.deepEqual(styles, ['success', undefined]);
});

test('a Chinese VIN: make and year, ask for the model, no vPIC call', async () => {
  const r = await vin.onVin(chat(), 'LGXCE4CB1R2065480', '');
  assert.equal(r.text, fill(TEXTS.vinAskModel.ru, { car: 'BYD 2024' }));
  assert.equal(r.markup, undefined);
  assert.equal(calls, 0);
  const row = await getChatVehicle(conn, CHAT, clock);
  assert.deepEqual([row?.status, row?.pendingText], ['need_model', null]);
});

test('make known, year unknown: ask for the model and the year', async () => {
  const r = await vin.onVin(chat(), 'WBAXXXXXXHX000001', '');
  assert.equal(r.text, fill(TEXTS.vinAskModelYear.ru, { car: 'BMW' }));
});

test('unknown maker: ask for make, model and year', async () => {
  const r = await vin.onVin(chat(), 'QQQXXXXXXHX000001', '');
  assert.equal(r.text, TEXTS.vinAskCar.ru);
  assert.equal((await getChatVehicle(conn, CHAT, clock))?.status, 'need_model');
});

test('a wrong check digit where it is required: ask to check, no row', async () => {
  const r = await vin.onVin(chat(), '1M8GDM9A1KP042788', '');
  assert.equal(r.text, TEXTS.vinBadCheck.ru);
  assert.equal(await getChatVehicle(conn, CHAT, clock), null);
  assert.equal(calls, 0);
});

test('at most 10 VINs per chat per UTC day; admins have no cap', async () => {
  for (let i = 0; i < 10; i++) {
    later(1);
    assert.notEqual((await vin.onVin(chat(), camryNo(i), '')).text, TEXTS.searchLimit.ru);
  }
  assert.equal((await vin.onVin(chat(), camryNo(10), '')).text, TEXTS.searchLimit.ru);
  for (let i = 0; i < 11; i++) {
    later(1);
    assert.notEqual((await vin.onVin(chat(ADMIN), camryNo(i), '')).text, TEXTS.searchLimit.ru);
  }
});

test('yes confirms and asks for an AI turn; the AI text starts with the note once', async () => {
  await vin.onVin(chat(), CAMRY, 'kalodka');
  const row = await getChatVehicle(conn, CHAT, clock);
  const r = await vin.onButton(chat(), row!.id, true);
  assert.deepEqual(r, { text: '', runAi: true, lang: 'hy' }); // "kalodka": Armenian in Latin letters
  assert.equal((await getChatVehicle(conn, CHAT, clock))?.status, 'confirmed');

  const first = await vin.aiText(CHAT, '');
  assert.equal(
    first,
    "[Car from the customer's VIN, confirmed: Toyota Camry 2012, engine 2AR-FE, chassis ASV50, GSV50, AVV50. Customer's message with the VIN: \"kalodka\"]\n",
  );
  // Until the AI turn went through, the text sent with the VIN stays in the note.
  assert.equal(await vin.aiText(CHAT, ''), first);
  await vin.pendingDelivered(CHAT);
  const second = await vin.aiText(CHAT, 'и фильтр');
  assert.equal(second, "[Car from the customer's VIN, confirmed: Toyota Camry 2012, engine 2AR-FE, chassis ASV50, GSV50, AVV50]\nи фильтр");
  assert.doesNotMatch(first + second, new RegExp(CAMRY));
});

test('no: the decoded car is kept as rejected and the customer is asked for the car', async () => {
  await vin.onVin(chat(), CAMRY, '');
  const row = await getChatVehicle(conn, CHAT, clock);
  const r = await vin.onButton(chat(), row!.id, false);
  assert.deepEqual(r, { text: TEXTS.vinWrongAskCar.ru });
  const after = await getChatVehicle(conn, CHAT, clock);
  assert.deepEqual([after?.status, after?.rejected], ['need_model', 'Toyota Camry 2012, 2AR-FE (vpic)']);
});

test('buttons of an older VIN, an answered row or another chat change nothing', async () => {
  await vin.onVin(chat(), CAMRY, '');
  const old = await getChatVehicle(conn, CHAT, clock);
  later(5);
  await vin.onVin(chat(), camryNo(1), '');
  assert.equal(await vin.onButton(chat(), old!.id, true), null);
  const [rows] = await conn.query<RowDataPacket[]>('SELECT status FROM chat_vehicles WHERE id = ?', [old!.id]);
  assert.equal(rows[0]?.status, 'asked');

  const current = await getChatVehicle(conn, CHAT, clock);
  assert.equal(await vin.onButton(chat(-999399), current!.id, true), null);
  await vin.onButton(chat(), current!.id, true);
  assert.equal(await vin.onButton(chat(), current!.id, false), null);
});

test('no VIN row: the AI text is unchanged', async () => {
  assert.equal(await vin.aiText(CHAT, 'kalodka'), 'kalodka');
});

test('after "yes" the AI text names the reply language', async () => {
  await vin.onVin(chat(), CAMRY, '');
  const row = await getChatVehicle(conn, CHAT, clock);
  await vin.onButton(chat(), row!.id, true);
  const text = await vin.aiText(CHAT, '', 'ru');
  assert.ok(text.endsWith('[The customer pressed "yes" for this car. Reply in Russian.]\n'), text);
  assert.ok((await vin.aiText(CHAT, '', 'hy')).includes('Reply in Armenian.'));
});

test('"no" clears the decoded car, so the customer\'s car (any make) can take its place', async () => {
  await vin.onVin(chat(), CAMRY, '');
  const row = await getChatVehicle(conn, CHAT, clock);
  await vin.onButton(chat(), row!.id, false);
  const after = await getChatVehicle(conn, CHAT, clock);
  assert.deepEqual([after?.make, after?.model, after?.year, after?.engine, after?.chassis], [null, null, null, null, null]);
  assert.equal(after?.rejected, 'Toyota Camry 2012, 2AR-FE (vpic)');
});

test('a second VIN in the same message is not kept for the AI', async () => {
  await vin.onVin(chat(), CAMRY, 'kalodka 4T1BF1FK1CU999999 araji');
  assert.equal((await getChatVehicle(conn, CHAT, clock))?.pendingText, 'kalodka araji');
});

const rowCount = async () => {
  const [rows] = await conn.query<RowDataPacket[]>('SELECT COUNT(*) AS n FROM chat_vehicles WHERE telegram_chat_id = ?', [CHAT]);
  return Number(rows[0]?.n);
};

test('the same VIN again while not answered: the same question and buttons, no new row', async () => {
  const first = await vin.onVin(chat(), CAMRY, '');
  later(5);
  const again = await vin.onVin(chat(), CAMRY, 'колодки');
  assert.equal(again.text, first.text);
  assert.deepEqual(buttons(again.markup), buttons(first.markup));
  assert.equal(await rowCount(), 1);
  assert.equal(calls, 1);
  assert.equal((await getChatVehicle(conn, CHAT, clock))?.pendingText, 'колодки');
});

test('the same VIN again after "yes": straight to the AI with the new text', async () => {
  await vin.onVin(chat(), CAMRY, 'kalodka');
  const row = await getChatVehicle(conn, CHAT, clock);
  await vin.onButton(chat(), row!.id, true);
  await vin.pendingDelivered(CHAT);
  later(5);
  assert.deepEqual(await vin.onVin(chat(), CAMRY, 'filtr'), { text: '', runAi: true, lang: 'hy' });
  const after = await getChatVehicle(conn, CHAT, clock);
  assert.deepEqual([after?.id, after?.status, after?.pendingText, after?.pendingUsed], [row!.id, 'confirmed', 'filtr', false]);
  assert.equal(await rowCount(), 1);
});

test('the same VIN again while the model is asked: the same question', async () => {
  const first = await vin.onVin(chat(), 'LGXCE4CB1R2065480', '');
  later(5);
  assert.equal((await vin.onVin(chat(), 'LGXCE4CB1R2065480', '')).text, first.text);
  assert.equal(await rowCount(), 1);
});

test('the same VIN again does not use the daily cap', async () => {
  for (let i = 0; i < 12; i++) {
    later(1);
    await vin.onVin(chat(), CAMRY, '');
  }
  assert.equal(await rowCount(), 1);
  later(1);
  assert.notEqual((await vin.onVin(chat(), camryNo(1), '')).text, TEXTS.searchLimit.ru);
});

test('the VIN question follows the language of the text sent with the VIN', async () => {
  const en = await vin.onVin(chat(), CAMRY, 'need a stabilizer link');
  assert.equal(en.text, fill(TEXTS.vinConfirm.en, { car: 'Toyota Camry 2012, 2AR-FE' }));
  assert.deepEqual(buttons(en.markup).map(([t]) => t), [TEXTS.vinYes.en, TEXTS.vinNo.en]);
  later(5);
  const hyChat: ChatInfo = { ...chat(), lang: 'hy' };
  const ru = await vin.onVin(hyChat, camryNo(1), 'нужен наконечник');
  assert.equal(ru.text, fill(TEXTS.vinConfirm.ru, { car: 'Toyota Camry 2012, 2AR-FE' }));
  later(5);
  const alone = await vin.onVin(hyChat, camryNo(2), '');
  assert.equal(alone.text, fill(TEXTS.vinConfirm.hy, { car: 'Toyota Camry 2012, 2AR-FE' }));
});

test('"yes" gives the language of the text sent with the VIN, or none', async () => {
  await vin.onVin(chat(), CAMRY, 'need a stabilizer link');
  const row = await getChatVehicle(conn, CHAT, clock);
  assert.deepEqual(await vin.onButton(chat(), row!.id, true), { text: '', runAi: true, lang: 'en' });
  later(5);
  await vin.onVin(chat(), camryNo(1), '');
  const alone = await getChatVehicle(conn, CHAT, clock);
  assert.deepEqual(await vin.onButton(chat(), alone!.id, true), { text: '', runAi: true, lang: null });
  const text = await vin.aiText(CHAT, '', null);
  assert.ok(text.endsWith('[The customer pressed "yes" for this car.]\n'), text);
});

test('"no" answers in the language of the text sent with the VIN', async () => {
  await vin.onVin(chat(), CAMRY, 'need a stabilizer link');
  const row = await getChatVehicle(conn, CHAT, clock);
  assert.deepEqual(await vin.onButton(chat(), row!.id, false), { text: TEXTS.vinWrongAskCar.en });
});

test('model unknown: the AI text names the language the model was asked in', async () => {
  const BYD = 'LGXCE4CB1R2065480';
  await vin.onVin({ ...chat(), lang: 'hy' }, BYD, '');
  const text = await vin.aiText(CHAT, 'Yuan Plus', undefined, 'hy');
  assert.ok(
    text.includes("[We asked for the model in Armenian. If the customer's message is only a car name, reply in Armenian.]\n"),
    text,
  );
  assert.ok(text.endsWith('\nYuan Plus'), text);
});

test('model unknown: the text sent with the VIN sets the language of the question', async () => {
  await vin.onVin({ ...chat(), lang: 'hy' }, 'LGXCE4CB1R2065480', 'нужны колодки');
  assert.ok((await vin.aiText(CHAT, 'Yuan Plus', undefined, 'hy')).includes('We asked for the model in Russian.'));
});

test('no language hint for a known car or without the client language', async () => {
  await vin.onVin(chat(), CAMRY, '');
  assert.doesNotMatch(await vin.aiText(CHAT, 'kalodka', undefined, 'ru'), /We asked for the model/);
  await vin.onVin(chat(), 'LGXCE4CB1R2065480', '');
  assert.doesNotMatch(await vin.aiText(CHAT, 'Yuan Plus'), /We asked for the model/);
});

test('the same VIN after the customer dropped the car: decoded and asked again', async () => {
  await vin.onVin(chat(), CAMRY, '');
  const row = await getChatVehicle(conn, CHAT, clock);
  await conn.query("UPDATE chat_vehicles SET status = 'dropped' WHERE id = ?", [row!.id]);
  later(60);
  assert.equal(await vin.aiText(CHAT, 'kalodka'), 'kalodka');
  const r = await vin.onVin(chat(), CAMRY, '');
  assert.equal(r.text, fill(TEXTS.vinConfirm.ru, { car: 'Toyota Camry 2012, 2AR-FE' }));
  const again = await getChatVehicle(conn, CHAT, clock);
  assert.notEqual(again?.id, row!.id);
  assert.equal(again?.status, 'asked');
});
