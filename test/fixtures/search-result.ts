import type { CodeSearchResult } from '../../src/search/search-by-code.ts';

/** A plain exact-match search result; override what the test is about. */
export function searchResult(overrides: Partial<CodeSearchResult> = {}): CodeSearchResult {
  return {
    offerId: 7,
    productId: 3,
    match: 'exact',
    brand: 'MEYLE',
    displayCode: '300-343-5120',
    names: { hy: null, ru: null, en: null },
    dealerTitle: null,
    brandCountry: null,
    madeIn: null,
    position: null,
    photo: null,
    priceAmd: 5250,
    ...overrides,
  };
}
