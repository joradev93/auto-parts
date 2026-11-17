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

const draft = (over: Partial<Draft> = {}): Draft => ({ status: 'qty', qty: null, phone: null, address: null, ...over });
const full = (over: Partial<Draft> = {}): Draft =>
  draft({ status: 'confirm', qty: 2, phone: '+37491123456', address: 'Ереван, Комитас 5', ...over });

test('nextStatus picks the first missing field', () => {
  assert.equal(nextStatus({ qty: null, phone: 'x', address: 'y' }), 'qty');
  assert.equal(nextStatus({ qty: 2, phone: null, address: null }), 'contact');
  assert.equal(nextStatus({ qty: 2, phone: 'x', address: null }), 'address');
  assert.equal(nextStatus({ qty: 2, phone: 'x', address: 'y' }), 'confirm');
});

test('promptFor names the question of each step', () => {
  assert.equal(promptFor('qty'), 'askQty');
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

test('qty button moves to the next missing field', () => {
  const step = applyInput(draft(), { kind: 'qtyButton', qty: 2 }, 3);
  assert.deepEqual(step, { draft: draft({ status: 'contact', qty: 2 }), prompt: 'askContact', phoneAccepted: false });

  const repeat = applyInput(draft({ phone: '+37491123456', address: 'Ереван' }), { kind: 'qtyButton', qty: 1 }, 3);
  assert.equal(repeat?.draft.status, 'confirm');
  assert.equal(repeat?.prompt, 'summary');
});

test('typed quantity is accepted in the qty step', () => {
  const step = applyInput(draft(), { kind: 'text', text: '3' }, 3);
  assert.equal(step?.draft.qty, 3);
  assert.equal(step?.draft.status, 'contact');
});

test('quantity above stock is refused', () => {
  assert.deepEqual(applyInput(draft(), { kind: 'qtyButton', qty: 2 }, 1), {
    draft: draft(),
    prompt: 'qtyTooMany',
    phoneAccepted: false,
  });
  assert.equal(applyInput(draft(), { kind: 'text', text: '4' }, 3)?.prompt, 'qtyTooMany');
});

test('qtyOther asks for a number', () => {
  assert.deepEqual(applyInput(draft(), { kind: 'qtyOther' }, 3), { draft: draft(), prompt: 'askQtyNumber', phoneAccepted: false });
});

test('wrong text repeats the question', () => {
  assert.equal(applyInput(draft(), { kind: 'text', text: 'hello' }, 3)?.prompt, 'askQty');
  assert.equal(applyInput(draft({ status: 'contact', qty: 1 }), { kind: 'text', text: 'hello' }, 3)?.prompt, 'badPhone');
  assert.equal(
    applyInput(draft({ status: 'address', qty: 1, phone: 'x' }), { kind: 'text', text: 'ab' }, 3)?.prompt,
    'badAddress',
  );
  const summary = applyInput(full(), { kind: 'text', text: 'anything' }, 3);
  assert.deepEqual(summary, { draft: full(), prompt: 'summary', phoneAccepted: false });
});

test('contact and typed phone set the phone', () => {
  const contactStep = draft({ status: 'contact', qty: 1 });
  const byContact = applyInput(contactStep, { kind: 'contact', phone: '+37491123456' }, 3);
  assert.equal(byContact?.draft.phone, '+37491123456');
  assert.equal(byContact?.draft.status, 'address');
  assert.equal(byContact?.prompt, 'askAddress');
  assert.equal(byContact?.phoneAccepted, true);

  const byText = applyInput(contactStep, { kind: 'text', text: '091 123456' }, 3);
  assert.equal(byText?.draft.phone, '091123456');
  assert.equal(byText?.phoneAccepted, true);
});

test('contact outside the contact step repeats the question', () => {
  assert.equal(applyInput(draft(), { kind: 'contact', phone: '+37491123456' }, 3)?.prompt, 'askQty');
  assert.equal(applyInput(full(), { kind: 'contact', phone: '+37491000000' }, 3)?.draft.phone, '+37491123456');
});

test('non-text repeats the current question', () => {
  for (const d of [draft(), draft({ status: 'contact', qty: 1 }), draft({ status: 'address', qty: 1, phone: 'x' }), full()]) {
    assert.deepEqual(applyInput(d, { kind: 'nonText' }, 3), { draft: d, prompt: promptFor(d.status), phoneAccepted: false });
  }
});

test('address goes to the summary', () => {
  const step = applyInput(draft({ status: 'address', qty: 1, phone: 'x' }), { kind: 'text', text: ' Ереван, Комитас 5 ' }, 3);
  assert.equal(step?.draft.address, 'Ереван, Комитас 5');
  assert.equal(step?.draft.status, 'confirm');
  assert.equal(step?.prompt, 'summary');
});

test('edit menu clears one field and comes back to the summary', () => {
  assert.deepEqual(applyInput(full(), { kind: 'edit' }, 3), { draft: full(), prompt: 'editMenu', phoneAccepted: false });

  const editAddress = applyInput(full(), { kind: 'editField', field: 'address' }, 3);
  assert.deepEqual(editAddress, { draft: full({ status: 'address', address: null }), prompt: 'askAddress', phoneAccepted: false });
  const back = applyInput(editAddress!.draft, { kind: 'text', text: 'Гюмри, Ширакаци 1' }, 3);
  assert.equal(back?.draft.status, 'confirm');
  assert.equal(back?.prompt, 'summary');

  assert.equal(applyInput(full(), { kind: 'editField', field: 'qty' }, 3)?.draft.status, 'qty');
  assert.equal(applyInput(full(), { kind: 'editField', field: 'phone' }, 3)?.prompt, 'askContact');
  assert.deepEqual(applyInput(full(), { kind: 'back' }, 3), { draft: full(), prompt: 'summary', phoneAccepted: false });
});

test('buttons outside their step are stale', () => {
  assert.equal(applyInput(full(), { kind: 'qtyButton', qty: 1 }, 3), null);
  assert.equal(applyInput(full(), { kind: 'qtyOther' }, 3), null);
  assert.equal(applyInput(draft(), { kind: 'edit' }, 3), null);
  assert.equal(applyInput(draft(), { kind: 'editField', field: 'qty' }, 3), null);
  assert.equal(applyInput(draft({ status: 'address', qty: 1, phone: 'x' }), { kind: 'back' }, 3), null);
});
