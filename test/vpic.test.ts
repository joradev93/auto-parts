// NHTSA vPIC client with a fake fetch: tests never call the real service.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { decodeWithVpic, vpicChassis, type FetchFn } from '../src/vin/vpic.ts';

const fixture = (name: string): unknown => JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8'));
const camry = fixture('vpic-camry-2012.json');
const euNoModel = fixture('vpic-eu-nomodel.json');

const returning = (body: unknown, seen: string[] = []): FetchFn => async (url) => {
  seen.push(url);
  return { ok: true, status: 200, json: async () => body };
};
const status = (code: number): FetchFn => async () => ({ ok: false, status: code, json: async () => ({}) });
const throwing: FetchFn = async () => {
  throw new Error('network down');
};
// Never answers; rejects when the signal aborts, like the real fetch.
const neverAnswers: FetchFn = (_url, init) =>
  new Promise((_resolve, reject) => init.signal.addEventListener('abort', () => reject(new Error('aborted'))));

const quiet = <T>(fn: () => Promise<T>): Promise<T> => {
  const original = console.error;
  console.error = () => undefined;
  return fn().finally(() => {
    console.error = original;
  });
};

test('accepted answer becomes a car with chassis codes', async () => {
  const car = await decodeWithVpic('4T1BF1FK0CU123456', returning(camry));
  assert.deepEqual(car, {
    make: 'TOYOTA',
    model: 'Camry',
    year: 2012,
    engine: '2AR-FE',
    chassis: 'ASV50, GSV50, AVV50',
    fuel: 'Gasoline',
    body: 'Sedan/Saloon',
  });
});

test('engine falls back to the displacement', async () => {
  const body = structuredClone(camry) as { Results: Record<string, string>[] };
  body.Results[0]!.EngineModel = '';
  body.Results[0]!.DisplacementL = '2.4943';
  const car = await decodeWithVpic('4T1BF1FK0CU123456', returning(body));
  assert.equal(car !== 'none' && car !== 'error' && car.engine, '2.5L');
});

test('no model or other error codes: none', async () => {
  assert.equal(await decodeWithVpic('VF3XXXXXXXXXXXXXX', returning(euNoModel)), 'none');
  const withModel = structuredClone(euNoModel) as { Results: Record<string, string>[] };
  withModel.Results[0]!.Model = '508';
  assert.equal(await decodeWithVpic('VF3XXXXXXXXXXXXXX', returning(withModel)), 'none'); // error code 11
});

test('timeout, HTTP error, network error and bad JSON: error', async () => {
  await quiet(async () => {
    assert.equal(await decodeWithVpic('4T1BF1FK0CU123456', neverAnswers, 50), 'error');
    assert.equal(await decodeWithVpic('4T1BF1FK0CU123456', status(503)), 'error');
    assert.equal(await decodeWithVpic('4T1BF1FK0CU123456', throwing), 'error');
    assert.equal(await decodeWithVpic('4T1BF1FK0CU123456', returning({ nothing: true })), 'error');
  });
});

test('only the VIN is in the request', async () => {
  const seen: string[] = [];
  await decodeWithVpic('4T1BF1FK0CU123456', returning(camry, seen));
  assert.deepEqual(seen, ['https://vpic.nhtsa.dot.gov/api/vehicles/DecodeVinValues/4T1BF1FK0CU123456?format=json']);
});

test('vpicChassis', () => {
  assert.equal(vpicChassis('AXVA70L/GSV70L'), 'AXVA70, GSV70');
  assert.equal(vpicChassis('ZVW30L'), 'ZVW30');
  assert.equal(vpicChassis('LE, SE'), 'LE, SE');
  assert.equal(vpicChassis(''), null);
});

test('the request carries no project or person name', async () => {
  let headers: Record<string, string> = {};
  const capture: FetchFn = async (_url, init) => {
    headers = init.headers;
    return { ok: true, status: 200, json: async () => camry };
  };
  await decodeWithVpic('4T1BF1FK0CU123456', capture);
  assert.doesNotMatch(JSON.stringify(headers).toLowerCase(), /zapchast|jora/);
});
