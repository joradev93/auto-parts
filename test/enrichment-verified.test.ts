import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Source, SourceKind } from '../src/enrichment/types.ts';
import { expectedVerified } from '../src/enrichment/verified.ts';

function src(id: string, site: string, kind: SourceKind, brand?: string): Source {
  return {
    id,
    url: `https://${site}/${id}`,
    site,
    kind,
    fetched_at: '2026-11-18T10:00:00Z',
    gave: ['cross_refs'],
    ...(brand ? { brand } : {}),
  };
}

const AFTERMARKET = { brand: 'FEBI', isCarMaker: false };

test('two different non-aggregator sites agree', () => {
  const sources = [src('s1', 'meyle.com', 'brand_catalog', 'MEYLE'), src('s2', 'autodoc.de', 'aggregator')];
  assert.equal(expectedVerified(sources, ['s1', 's2'], AFTERMARKET), true);
});

test('same site twice is not verified', () => {
  const sources = [src('s1', 'autodoc.de', 'aggregator'), src('s2', 'autodoc.de', 'shop')];
  assert.equal(expectedVerified(sources, ['s1', 's2'], AFTERMARKET), false);
});

test('two aggregators count as one', () => {
  const sources = [src('s1', 'autodoc.de', 'aggregator'), src('s2', 'emex.ru', 'aggregator')];
  assert.equal(expectedVerified(sources, ['s1', 's2'], AFTERMARKET), false);
});

test('aggregator + shop is verified, shop + other is not', () => {
  const sources = [
    src('s1', 'autodoc.de', 'aggregator'),
    src('s2', 'shop.am', 'shop'),
    src('s3', 'forum.ru', 'other'),
  ];
  assert.equal(expectedVerified(sources, ['s1', 's2'], AFTERMARKET), true);
  assert.equal(expectedVerified(sources, ['s2', 's3'], AFTERMARKET), false);
});

test('oem catalog for a car maker part', () => {
  const sources = [src('s1', 'partsouq.com', 'oem_catalog')];
  assert.equal(expectedVerified(sources, ['s1'], { brand: 'TOYOTA', isCarMaker: true }), true);
  assert.equal(expectedVerified(sources, ['s1'], { brand: 'GMB', isCarMaker: false }), false);
});

test("brand's own catalog", () => {
  assert.equal(
    expectedVerified([src('s1', 'meyle.com', 'brand_catalog', 'MEYLE')], ['s1'], { brand: 'meyle', isCarMaker: false }),
    true,
  );
  assert.equal(
    expectedVerified([src('s1', 'febi.com', 'brand_catalog', 'FEBI')], ['s1'], { brand: 'MEYLE', isCarMaker: false }),
    false,
  );
});

test('ignores sources not in sourceIds', () => {
  const sources = [src('s1', 'meyle.com', 'brand_catalog', 'MEYLE'), src('s2', 'autodoc.de', 'aggregator')];
  assert.equal(expectedVerified(sources, ['s2'], AFTERMARKET), false);
});
