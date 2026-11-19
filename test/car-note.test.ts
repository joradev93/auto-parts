// The one-line car note the AI gets from the chat's VIN row.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { carLabel, carNote, vehicleMatchesCar } from '../src/vin/car-note.ts';
import type { ChatVehicle } from '../src/vin/vin-store.ts';

const VIN = 'ZZZZZZZZ1ZZ000001';
const row = (over: Partial<ChatVehicle> = {}): ChatVehicle => ({
  id: 1,
  chatId: -1,
  vin: VIN,
  pattern: 'ZZZZZZZZZZ',
  make: 'ZZMAKE',
  model: 'ZZRUNNER',
  year: 2017,
  engine: 'ZZ-1',
  chassis: 'ZZA44, ZZA42',
  fuel: null,
  body: null,
  source: 'vpic',
  status: 'confirmed',
  pendingText: null,
  pendingUsed: false,
  rejected: null,
  createdAt: new Date(),
  ...over,
});

test('carLabel', () => {
  assert.equal(carLabel(row()), 'Zzmake ZZRUNNER 2017, ZZ-1');
  assert.equal(carLabel(row({ model: null, engine: null })), 'Zzmake 2017');
  assert.equal(carLabel({ make: 'BYD', model: null, year: 2024, engine: null }), 'BYD 2024');
});

test('confirmed note', () => {
  assert.equal(carNote(row()), "[Car from the customer's VIN, confirmed: Zzmake ZZRUNNER 2017, engine ZZ-1, chassis ZZA44, ZZA42]\n");
});

test('asked note', () => {
  assert.equal(
    carNote(row({ status: 'asked', engine: null, chassis: null })),
    "[Car decoded from the customer's VIN, not confirmed yet: Zzmake ZZRUNNER 2017]\n",
  );
});

test('model unknown note', () => {
  const expected = "[Car from the customer's VIN, model unknown: Zzmake 2017]\n";
  assert.equal(carNote(row({ status: 'need_model', model: null })), expected);
  assert.equal(
    carNote(row({ status: 'need_model', make: null, model: null, year: null })),
    "[Car from the customer's VIN, model unknown: make unknown year unknown]\n",
  );
});

test('the pending text is added until it was used', () => {
  assert.equal(
    carNote(row({ status: 'need_model', make: 'BYD', model: null, year: 2024, pendingText: 'kalodka' })),
    "[Car from the customer's VIN, model unknown: BYD 2024. Customer's message with the VIN: \"kalodka\"]\n",
  );
  assert.doesNotMatch(carNote(row({ pendingText: 'kalodka', pendingUsed: true })), /kalodka/);
});

test('the VIN is never in the note', () => {
  for (const status of ['asked', 'confirmed', 'need_model'] as const) {
    assert.doesNotMatch(carNote(row({ status, pendingText: 'x' })), new RegExp(VIN));
  }
});

test('vehicleMatchesCar: make, model family and year', () => {
  const car = row();
  assert.equal(vehicleMatchesCar({ make: 'zzmake', model: 'zz runner', year: 2017 }, car), true);
  assert.equal(vehicleMatchesCar({ make: 'ZZMAKE', model: 'ZZRUNNER', year: 2016 }, car), false);
  assert.equal(vehicleMatchesCar({ make: 'OTHER', model: 'ZZRUNNER', year: 2017 }, car), false);
  assert.equal(vehicleMatchesCar({ make: 'ZZMAKE', model: 'ZZRUNNER', year: 2016 }, row({ year: null })), true);
  assert.equal(vehicleMatchesCar({ make: 'ZZMAKE', model: 'ZZRUNNER', year: 2017 }, row({ model: null })), false);
});
