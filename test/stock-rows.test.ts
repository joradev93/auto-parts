import { test } from 'node:test';
import assert from 'node:assert/strict';
import { prepareStockRows, type RawStockRow } from '../src/import/stock-rows.ts';

const row = (line: number, over: Partial<RawStockRow> = {}): RawStockRow => ({
  line,
  brand: 'MEYLE',
  code: '3003435120',
  title: 'Сигнализатор',
  qty: 10,
  price: 800,
  ...over,
});

test('valid row becomes a normalized item', () => {
  const { items, skipped } = prepareStockRows([row(2, { brand: ' Meyle ', code: '300-343 5120' })]);
  assert.deepEqual(skipped, []);
  assert.deepEqual(items, [
    {
      brand: 'MEYLE',
      codeNorm: '3003435120',
      codeRaw: '300-343 5120',
      title: 'Сигнализатор',
      qty: 10,
      priceAmd: 800,
      lines: [2],
    },
  ]);
});

test('numeric code from Excel is kept as text', () => {
  const { items } = prepareStockRows([row(2, { code: 11531486703 })]);
  assert.equal(items[0]?.codeNorm, '11531486703');
  assert.equal(items[0]?.codeRaw, '11531486703');
});

test('empty title becomes null', () => {
  const { items } = prepareStockRows([row(2, { title: '  ' }), row(3, { code: 'X', title: null })]);
  assert.equal(items[0]?.title, null);
  assert.equal(items[1]?.title, null);
});

test('rows with missing brand/code or bad numbers are skipped with a reason', () => {
  const { items, skipped } = prepareStockRows([
    row(2, { brand: '' }),
    row(3, { code: ' - ' }),
    row(4, { qty: -1 }),
    row(5, { qty: 'abc' }),
    row(6, { price: 0 }),
    row(7, { price: 'abc' }),
    row(8, { qty: 1.5 }),
    row(9, { qty: '3', price: '1500' }),
  ]);
  assert.deepEqual(
    skipped.map((s) => s.line),
    [2, 3, 4, 5, 6, 7, 8],
  );
  assert.ok(skipped.every((s) => s.reason.length > 0));
  assert.equal(items.length, 1);
  assert.equal(items[0]?.qty, 3);
  assert.equal(items[0]?.priceAmd, 1500);
});

test('fractional price is rounded up to a whole dram', () => {
  const { items, skipped } = prepareStockRows([row(2, { price: 862.5 }), row(3, { code: 'X', price: '1011.2' })]);
  assert.deepEqual(skipped, []);
  assert.equal(items[0]?.priceAmd, 863);
  assert.equal(items[1]?.priceAmd, 1012);
});

test('duplicates by brand + normalized code are merged: qty summed, max price, first title', () => {
  const { items, merged } = prepareStockRows([
    row(10, { brand: 'SAKURA', code: 'O3002', title: 'ФИЛЬТР МАСЛЯНЫЙ', qty: 390, price: 800 }),
    row(20, { brand: 'Sakura', code: 'O-3002', title: 'Фильтр', qty: 15, price: 900 }),
  ]);
  assert.equal(items.length, 1);
  assert.deepEqual(items[0], {
    brand: 'SAKURA',
    codeNorm: 'O3002',
    codeRaw: 'O3002',
    title: 'ФИЛЬТР МАСЛЯНЫЙ',
    qty: 405,
    priceAmd: 900,
    lines: [10, 20],
  });
  assert.equal(merged.length, 1);
});

test('merge takes the first non-empty title', () => {
  const { items } = prepareStockRows([row(2, { title: null }), row(3, { title: 'Датчик' })]);
  assert.equal(items[0]?.title, 'Датчик');
});
