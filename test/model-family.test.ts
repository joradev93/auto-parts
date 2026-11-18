import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fitmentFamilies, modelFamilies } from '../src/search/model-family.ts';

test('generation, market and body are dropped; spaces and dashes too', () => {
  assert.deepEqual(modelFamilies('4 RUNNER III'), ['4RUNNER']);
  assert.deepEqual(modelFamilies('4Runner'), ['4RUNNER']);
  assert.deepEqual(modelFamilies('4 runner'), ['4RUNNER']);
  assert.deepEqual(modelFamilies('RAV 4 III'), ['RAV4']);
  assert.deepEqual(modelFamilies('Rav-4'), ['RAV4']);
  assert.deepEqual(modelFamilies('CAMRY (JPP)'), ['CAMRY']);
  assert.deepEqual(modelFamilies('CAMRY Saloon'), ['CAMRY']);
  assert.deepEqual(modelFamilies('HILUX VII Pickup'), ['HILUX']);
  assert.deepEqual(modelFamilies('HILUX VII Platform/Chassis'), ['HILUX']);
});

test('slash lists split and reuse the letter prefix', () => {
  assert.deepEqual(modelFamilies('RX330/350 (NAP)'), ['RX330', 'RX350']);
  assert.deepEqual(modelFamilies('GS300/400/430'), ['GS300', 'GS400', 'GS430']);
});

test('aliases and different cars', () => {
  assert.deepEqual(modelFamilies('Land Cruiser Prado'), ['LANDCRUISERPRADO']);
  assert.deepEqual(modelFamilies('PRADO'), ['LANDCRUISERPRADO']);
  assert.deepEqual(modelFamilies('LAND CRUISER 200'), ['LANDCRUISER200']);
  assert.notDeepEqual(modelFamilies('LAND CRUISER'), modelFamilies('LAND CRUISER PRADO'));
  assert.deepEqual(modelFamilies('CAMRY GRACIA'), ['CAMRYGRACIA']);
});

test('empty input gives no family', () => {
  assert.deepEqual(modelFamilies('  '), []);
});

// --- final review fixes ----------------------------------------------------------

test('Cyrillic is transliterated and other letters never reach the ASCII column', () => {
  assert.deepEqual(modelFamilies('прадо'), ['LANDCRUISERPRADO']);
  assert.deepEqual(modelFamilies('Կամրի'), []);
  assert.deepEqual(modelFamilies('Fabia É'), ['FABIAE']);
});

test('a slash between full names gives one family per name', () => {
  assert.deepEqual(modelFamilies('HIGHLANDER/KLUGER'), ['HIGHLANDER', 'KLUGER']);
  assert.deepEqual(modelFamilies('CROWN/CROWN MAJESTA'), ['CROWN', 'CROWNMAJESTA']);
  assert.deepEqual(modelFamilies('RX330/350 (NAP)'), ['RX330', 'RX350']);
});

test('a Roman numeral that is part of the name stays', () => {
  assert.deepEqual(modelFamilies('Mark X'), ['MARKX']);
  assert.deepEqual(modelFamilies('MARK II Estate'), ['MARKII']);
  assert.deepEqual(modelFamilies('mark 2'), ['MARKII']);
  assert.deepEqual(modelFamilies('Prius V'), ['PRIUSV']);
  assert.deepEqual(modelFamilies('PRIUS'), ['PRIUS']);
});

test('short names customers use', () => {
  assert.deepEqual(modelFamilies('LC 200'), ['LANDCRUISER200']);
  assert.deepEqual(modelFamilies('LAND CRUISER 90'), ['LANDCRUISERPRADO']);
});

test('a LAND CRUISER fitment row with a Prado chassis belongs to the Prado', () => {
  assert.deepEqual(fitmentFamilies('LAND CRUISER', 'GDJ15#, GRJ150, KDJ150'), ['LANDCRUISERPRADO']);
  assert.deepEqual(fitmentFamilies('LAND CRUISER VAN', '_J15_'), ['LANDCRUISERPRADO']);
  assert.deepEqual(fitmentFamilies('LAND CRUISER', 'UZJ200'), ['LANDCRUISER']);
  assert.deepEqual(fitmentFamilies('CAMRY', null), ['CAMRY']);
});
