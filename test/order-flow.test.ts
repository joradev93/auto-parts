import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  applyInput,
  nextStatus,
  parseAddress,
  parsePhone,
  parseQty,
  promptFor,
  type Draft,
} from '../src/orders/flow.ts';

const draft = (over: Partial<Draft> = {}): Draft => ({ status: 'contact', phone: null, address: null, ...over });
const full = (over: Partial<Draft> = {}): Draft =>
  draft({ status: 'confirm', phone: '+37491123456', address: 'Ереван, Комитас 5', ...over });

test('nextStatus picks the first missing field', () => {
  assert.equal(nextStatus({ phone: null, address: null }), 'contact');
  assert.equal(nextStatus({ phone: null, address: 'y' }), 'contact');
  assert.equal(nextStatus({ phone: 'x', address: null }), 'address');
  assert.equal(nextStatus({ phone: 'x', address: 'y' }), 'confirm');
});

test('promptFor names the question of each step', () => {
  assert.equal(promptFor('contact'), 'askContact');
  assert.equal(promptFor('address'), 'askAddress');
  assert.equal(promptFor('confirm'), 'summary');
});

test('parseQty', () => {
  assert.equal(parseQty('2'), 2);
  assert.equal(parseQty(' 99 '), 99);
  for (const bad of ['0', '100', '2.5', 'два', '', '-1', '1e1']) assert.equal(parseQty(bad), null, bad);
});

test('parsePhone', () => {
  assert.equal(parsePhone('+374 91 12-34-56'), '+37491123456');
  assert.equal(parsePhone('(091) 123456'), '091123456');
  assert.equal(parsePhone('1234567'), null);
  assert.equal(parsePhone('abc'), null);
  assert.equal(parsePhone('+1234567890123456'), null);
  assert.equal(parsePhone('91+123456789'), null);
});

test('parseAddress', () => {
  assert.equal(parseAddress('  Ереван, Комитас 5 '), 'Ереван, Комитас 5');
  assert.equal(parseAddress('abcd'), null);
  assert.equal(parseAddress('a'.repeat(300)), 'a'.repeat(300));
  assert.equal(parseAddress('a'.repeat(301)), null);
});

test('wrong text repeats the question', () => {
  assert.equal(applyInput(draft(), { kind: 'text', text: 'hello' })?.prompt, 'badPhone');
  assert.equal(applyInput(draft({ status: 'address', phone: 'x' }), { kind: 'text', text: 'ab' })?.prompt, 'badAddress');
  const summary = applyInput(full(), { kind: 'text', text: 'anything' });
  assert.deepEqual(summary, { draft: full(), prompt: 'summary', phoneAccepted: false });
});

test('contact and typed phone set the phone', () => {
  const byContact = applyInput(draft(), { kind: 'contact', phone: '+37491123456' });
  assert.equal(byContact?.draft.phone, '+37491123456');
  assert.equal(byContact?.draft.status, 'address');
  assert.equal(byContact?.prompt, 'askAddress');
  assert.equal(byContact?.phoneAccepted, true);

  const byText = applyInput(draft(), { kind: 'text', text: '091 123456' });
  assert.equal(byText?.draft.phone, '091123456');
  assert.equal(byText?.phoneAccepted, true);

  const typed = applyInput(draft(), { kind: 'text', text: '+37491123456' });
  assert.equal(typed?.draft.status, 'address');
});

test('contact outside the contact step repeats the question', () => {
  assert.equal(applyInput(draft({ status: 'address', phone: 'x' }), { kind: 'contact', phone: '+37491123456' })?.prompt, 'askAddress');
  assert.equal(applyInput(full(), { kind: 'contact', phone: '+37491000000' })?.draft.phone, '+37491123456');
});

test('non-text repeats the current question', () => {
  for (const d of [draft(), draft({ status: 'address', phone: 'x' }), full()]) {
    assert.deepEqual(applyInput(d, { kind: 'nonText' }), { draft: d, prompt: promptFor(d.status), phoneAccepted: false });
  }
});

test('address goes to the summary', () => {
  const step = applyInput(draft({ status: 'address', phone: 'x' }), { kind: 'text', text: ' Ереван, Комитас 5 ' });
  assert.equal(step?.draft.address, 'Ереван, Комитас 5');
  assert.equal(step?.draft.status, 'confirm');
  assert.equal(step?.prompt, 'summary');
});

test('edit menu clears one field and comes back to the summary', () => {
  assert.deepEqual(applyInput(full(), { kind: 'edit' }), { draft: full(), prompt: 'editMenu', phoneAccepted: false });

  const editAddress = applyInput(full(), { kind: 'editField', field: 'address' });
  assert.deepEqual(editAddress, { draft: full({ status: 'address', address: null }), prompt: 'askAddress', phoneAccepted: false });
  const back = applyInput(editAddress!.draft, { kind: 'text', text: 'Гюмри, Ширакаци 1' });
  assert.equal(back?.draft.status, 'confirm');
  assert.equal(back?.prompt, 'summary');

  const editPhone = applyInput(full(), { kind: 'editField', field: 'phone' });
  assert.equal(editPhone?.draft.status, 'contact');
  assert.equal(editPhone?.prompt, 'askContact');
  const phoneBack = applyInput(editPhone!.draft, { kind: 'contact', phone: '+37491000000' });
  assert.equal(phoneBack?.draft.status, 'confirm');
  assert.equal(phoneBack?.draft.phone, '+37491000000');

  assert.deepEqual(applyInput(full(), { kind: 'back' }), { draft: full(), prompt: 'summary', phoneAccepted: false });
});

test('buttons outside their step are stale', () => {
  assert.equal(applyInput(draft(), { kind: 'edit' }), null);
  assert.equal(applyInput(draft(), { kind: 'editField', field: 'phone' }), null);
  assert.equal(applyInput(draft({ status: 'address', phone: 'x' }), { kind: 'back' }), null);
});
