import { test } from 'node:test';
import assert from 'node:assert/strict';
import { customerPriceAmd } from '../src/lib/pricing.ts';

test('adds markup and rounds up to 10 AMD', () => {
  assert.equal(customerPriceAmd(800, 5), 840); // float trap: 800 * 1.05 = 840.0000000000001
  assert.equal(customerPriceAmd(1428, 5), 1500); // 1499.4 -> 1500
  assert.equal(customerPriceAmd(1000, 15), 1150);
  assert.equal(customerPriceAmd(100, 12.5), 120); // 112.5 -> 120
});

test('zero markup still rounds up, never below dealer price', () => {
  assert.equal(customerPriceAmd(850, 0), 850);
  assert.equal(customerPriceAmd(862, 0), 870);
});
