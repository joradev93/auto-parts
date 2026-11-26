import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PART_TYPE_NAMES, partTypeOf } from '../src/enrichment/part-types.ts';

// Every English name in the first 40 enrichment files (2026-11-18).
const CURRENT_NAMES = [
  'Air filter',
  'Ball joint',
  'Ball joint front lower arm',
  'Ball joint, front lower arm',
  'Ball joint, front upper arm',
  'Boot inner CV joint kit 65.5x94x22',
  'Boot inner CV joint kit 93x109x30.5',
  'Bushing, front lower control arm',
  'Cam sub-assembly',
  'Camber adjusting eccentric bolt',
  'Clutch release bearing',
  'Front left stabilizer link / sway bar link',
  'Front lower ball joint right',
  'Front right stabilizer link / sway bar link',
  'Front stabilizer link / sway bar link',
  'Outer CV joint 30x72.5x30',
  'Rear left stabilizer link / sway bar link',
  'Rear right stabilizer link / sway bar link',
  'Rear stabilizer bar bushing',
  'Rear stabilizer link / sway bar link',
  'Stabilizer connecting rod assembly',
  'Steering tie rod',
  'Steering tie rod end',
  'Steering tie rod end left',
  'Steering tie rod end right',
  'Tie rod assembly',
  'Tie Rod End',
  'Warning contact, brake lining/pad wear',
  'Rear wheel hub',
  'Front brake caliper repair kit (set for two sides)',
  'Timing belt idler pulley',
];

test('every current name gets a type from the list', () => {
  for (const name of CURRENT_NAMES) {
    const type = partTypeOf(name, null);
    assert.ok(type, `no type for "${name}"`);
    assert.ok(PART_TYPE_NAMES.includes(type), type);
  }
});

test('specific types win over general ones', () => {
  assert.equal(partTypeOf('Steering tie rod end left', null), 'tie rod end');
  assert.equal(partTypeOf('Tie Rod End', null), 'tie rod end');
  assert.equal(partTypeOf('Steering tie rod', null), 'tie rod');
  assert.equal(partTypeOf('Tie rod assembly', null), 'tie rod');
  assert.equal(partTypeOf('Boot inner CV joint kit 65.5x94x22', null), 'cv boot');
  assert.equal(partTypeOf('Outer CV joint 30x72.5x30', null), 'cv joint');
  assert.equal(partTypeOf('Rear stabilizer bar bushing', null), 'stabilizer bushing');
  assert.equal(partTypeOf('Front stabilizer link / sway bar link', null), 'stabilizer link');
  assert.equal(partTypeOf('Stabilizer connecting rod assembly', null), 'stabilizer link');
  assert.equal(partTypeOf('Bushing, front lower control arm', null), 'control arm bushing');
  assert.equal(partTypeOf('Ball joint, front upper arm', null), 'ball joint');
  assert.equal(partTypeOf('Warning contact, brake lining/pad wear', null), 'brake pad wear sensor');
  assert.equal(partTypeOf('Rear wheel hub', null), 'wheel hub');
});

test('Russian name is used when there is no English one', () => {
  assert.equal(partTypeOf(null, 'Колодки тормозные дисковые передние, комплект'), 'brake pads');
  assert.equal(partTypeOf(null, 'Цилиндр колесный заднего тормоза'), 'wheel brake cylinder');
});

test('unknown name has no type', () => {
  assert.equal(partTypeOf('Something odd', null), null);
  assert.equal(partTypeOf(null, null), null);
});

test('belt pulleys are not belts', () => {
  assert.equal(partTypeOf('Timing belt idler pulley', null), 'belt pulley');
  assert.equal(partTypeOf(null, 'Ролик натяжной ремня ГРМ'), 'belt pulley');
  assert.equal(partTypeOf('Timing belt', null), null);
});

// The 34 names `npm run enrich:load` listed without a type (2026-11-26).
const NEW_NAMES: [string, string][] = [
  ['Rear shock absorber mounting', 'shock absorber mount'],
  ['Front shock absorber mounting', 'shock absorber mount'],
  ['Bushing, rear shock absorber', 'shock absorber bushing'],
  ['Differential mount bushing', 'differential mount'],
  ['Rear differential bushing', 'differential mount'],
  ['Front differential mount', 'differential mount'],
  ['Front differential mount bushing', 'differential mount'],
  ['Engine mount', 'engine mount'],
  ['Front brake caliper piston, diameter 59.9 mm', 'brake caliper piston'],
  ['Front caliper piston D57', 'brake caliper piston'],
  ['Rear brake caliper slide pin', 'brake caliper guide pin'],
  ['Front wheel bearing 35x77x42', 'wheel bearing'],
  ['Rear wheel bearing 42x80x38', 'wheel bearing'],
  ['Rear wheel bearing repair kit 49x84x50', 'wheel bearing'],
  ['Drive shaft bearing 36x67x23', 'drive shaft bearing'],
  ['Propshaft universal joint (cross shaft joint) 20x31/53', 'universal joint'],
  ['Rear leaf spring bushing, rear', 'leaf spring bushing'],
  ['Front stabilizer bar link bush kit', 'stabilizer link bushing'],
  ['Tension pulley, V-ribbed belt', 'belt pulley'],
  ['Balance shaft belt tension pulley', 'belt pulley'],
  ['V-ribbed belt (Multi-V belt) 7PK1043', 'v-ribbed belt'],
];

test('the new types cover the names that had none', () => {
  for (const [name, type] of NEW_NAMES) assert.equal(partTypeOf(name, null), type, name);
});

test('Russian names of the new types', () => {
  assert.equal(partTypeOf(null, 'Опора амортизатора'), 'shock absorber mount');
  assert.equal(partTypeOf(null, 'Опора, дифференциал'), 'differential mount');
  assert.equal(partTypeOf(null, 'Подушка двигателя'), 'engine mount');
  assert.equal(partTypeOf(null, 'Поликлиновой ремень генератора'), 'v-ribbed belt');
  assert.equal(partTypeOf(null, 'Натяжной ролик ремня генератора'), 'belt pulley');
});

test('the new types do not change the old names', () => {
  for (const name of CURRENT_NAMES) assert.ok(!NEW_NAMES.some(([, t]) => t === partTypeOf(name, null) && t !== 'belt pulley'), name);
});
