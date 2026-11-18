import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { ArticleFile } from '../src/enrichment/types.ts';
import { validateArticle } from '../src/enrichment/validate.ts';

const PATH = 'articles/MEYLE/3003435120.json';

function validArticle(): ArticleFile {
  return {
    schema_version: 1,
    article: {
      brand: 'MEYLE',
      code_raw: '3003435120',
      code_norm: '3003435120',
      dealer: 'AUTOGO',
      dealer_description_ru: 'Сигнализатор, износ тормозных колодок',
    },
    status: 'done',
    researched_at: '2026-11-18T14:05:00Z',
    researched_by: 'claude-code/claude-opus-5-5',
    sources: [
      {
        id: 's1',
        url: 'https://www.meyle.com/en/product/3003435120',
        site: 'meyle.com',
        kind: 'brand_catalog',
        brand: 'MEYLE',
        fetched_at: '2026-11-18T14:01:00Z',
        gave: ['name.en', 'cross_refs', 'fitment'],
      },
      {
        id: 's2',
        url: 'https://www.autodoc.de/meyle/123',
        site: 'autodoc.de',
        kind: 'aggregator',
        fetched_at: '2026-11-18T14:03:00Z',
        gave: ['name.ru', 'cross_refs'],
      },
    ],
    name: {
      en: { value: 'Brake pad wear sensor', source_ids: ['s1'] },
      ru: { value: 'Датчик износа тормозных колодок', source_ids: ['s2'] },
      hy: { value: 'Արգելակային կոճղակների մաշվածության տվիչ', translated_from: 'en' },
    },
    position: { value: 'rear axle', source_ids: ['s1'] },
    brand: { name: 'MEYLE', is_car_maker: false, country: { value: 'Germany', source_ids: ['s1'] } },
    made_in: null,
    cross_refs: [
      {
        type: 'oem',
        brand: 'BMW',
        code: '34 35 1 165 580',
        code_norm: '34351165580',
        source_ids: ['s1', 's2'],
        verified: true,
      },
    ],
    fitment: [
      {
        make: 'BMW',
        model: 'X5',
        chassis: 'E53',
        modification: '3.0d',
        engine_code: 'M57D30',
        engine_cc: 2926,
        power_kw: 135,
        power_hp: 184,
        fuel: 'diesel',
        body: 'SUV',
        year_from: 2001,
        month_from: 1,
        year_to: 2003,
        month_to: 9,
        position: 'rear axle',
        source_ids: ['s1'],
        verified: true,
      },
    ],
    photos: [],
    notes: [],
    searched: [{ what: 'web search: "MEYLE 300 343 5120"', at: '2026-11-18T13:58:00Z', useful: true }],
  };
}

/** Applies `change` to a fresh valid article and returns the errors. */
function errorsAfter(change: (a: ArticleFile) => void, relPath = PATH): string[] {
  const a = validArticle();
  change(a);
  return validateArticle(a, relPath);
}

function assertOneError(errors: string[], pathPart: string): void {
  assert.equal(errors.length, 1, `expected one error, got: ${JSON.stringify(errors)}`);
  assert.ok(errors[0]!.includes(pathPart), `expected "${pathPart}" in: ${errors[0]}`);
}

test('valid fixture has no errors', () => {
  assert.deepEqual(validateArticle(validArticle(), PATH), []);
});

test('non-object input is one error', () => {
  assert.equal(validateArticle(null, PATH).length, 1);
  assert.equal(validateArticle([], PATH).length, 1);
});

test('schema_version must be 1', () => {
  assertOneError(errorsAfter((a) => ((a as { schema_version: number }).schema_version = 2)), 'schema_version');
});

test('status must be a known value', () => {
  assertOneError(errorsAfter((a) => ((a as { status: string }).status = 'ok')), 'status');
});

test('dates must be ISO-8601 UTC', () => {
  assertOneError(errorsAfter((a) => (a.researched_at = '18.11.2026')), 'researched_at');
  assertOneError(errorsAfter((a) => (a.sources[0]!.fetched_at = '2026-11-18 14:01')), 'sources[0].fetched_at');
  assertOneError(errorsAfter((a) => (a.searched[0]!.at = '')), 'searched[0].at');
});

test('researched_by must not be empty', () => {
  assertOneError(errorsAfter((a) => (a.researched_by = '')), 'researched_by');
});

test('article.code_norm must match normalizeCode(code_raw)', () => {
  assertOneError(
    errorsAfter((a) => (a.article.code_norm = '300343512')),
    'article.code_norm',
  );
});

test('file path must match brand and code', () => {
  assertOneError(errorsAfter(() => {}, 'articles/FEBI/3003435120.json'), 'path');
});

test('source ids must be unique', () => {
  assertOneError(errorsAfter((a) => a.sources.push({ ...a.sources[0]! })), 'sources[2].id');
});

test('source url must be http(s)', () => {
  assertOneError(errorsAfter((a) => (a.sources[0]!.url = 'ftp://meyle.com/x')), 'sources[0].url');
});

test('source kind must be known', () => {
  assertOneError(errorsAfter((a) => ((a.sources[1] as { kind: string }).kind = 'catalog')), 'sources[1].kind');
});

test('source gave must be a string array', () => {
  assertOneError(errorsAfter((a) => ((a.sources[0] as { gave: unknown }).gave = 'cross_refs')), 'sources[0].gave');
});

test('sourced values need a value and sources', () => {
  assertOneError(errorsAfter((a) => (a.name.en = { value: '', source_ids: ['s1'] })), 'name.en');
  assertOneError(errorsAfter((a) => (a.position = { value: 'rear', source_ids: [] })), 'position');
  assertOneError(errorsAfter((a) => (a.brand.country = { value: 'Germany', source_ids: [] })), 'brand.country');
});

test('name.hy must be a translation', () => {
  assertOneError(
    errorsAfter((a) => ((a.name as { hy: unknown }).hy = { value: 'x', translated_from: 'hy' })),
    'name.hy',
  );
});

test('every source id must exist', () => {
  assertOneError(errorsAfter((a) => (a.name.en!.source_ids = ['s9'])), 'name.en');
  assertOneError(errorsAfter((a) => (a.made_in = { value: 'China', source_ids: ['s9'] })), 'made_in');
});

test('cross-ref type must be known', () => {
  assertOneError(errorsAfter((a) => ((a.cross_refs[0] as { type: string }).type = 'oe')), 'cross_refs[0].type');
});

test('cross-ref code_norm must match normalizeCode', () => {
  // Cyrillic "О" in the printed code normalizes to Latin "O".
  assert.deepEqual(
    errorsAfter((a) => {
      a.cross_refs[0]!.code = '34 35 1 165 58О';
      a.cross_refs[0]!.code_norm = '3435116558O';
    }),
    [],
  );
  assertOneError(errorsAfter((a) => (a.cross_refs[0]!.code_norm = '34351165580X')), 'cross_refs[0].code_norm');
});

test('cross-refs must not repeat', () => {
  assertOneError(
    errorsAfter((a) => a.cross_refs.push({ ...a.cross_refs[0]!, brand: 'bmw', code: '34351165580' })),
    'cross_refs[1]',
  );
});

test('verified flag must follow the rule', () => {
  assertOneError(errorsAfter((a) => (a.cross_refs[0]!.verified = false)), 'cross_refs[0].verified');
  // fitment row cited only by the aggregator: not verified
  assertOneError(errorsAfter((a) => (a.fitment[0]!.source_ids = ['s2'])), 'fitment[0].verified');
});

test('fitment make and model are required', () => {
  assertOneError(errorsAfter((a) => (a.fitment[0]!.model = '')), 'fitment[0].model');
});

test('fitment numbers must be integers', () => {
  assertOneError(errorsAfter((a) => (a.fitment[0]!.power_kw = 135.5)), 'fitment[0].power_kw');
});

test('fitment years', () => {
  assert.deepEqual(errorsAfter((a) => (a.fitment[0]!.year_to = null)), []);
  assertOneError(
    errorsAfter((a) => {
      a.fitment[0]!.year_from = 2005;
      a.fitment[0]!.year_to = 2003;
    }),
    'fitment[0]',
  );
  assertOneError(errorsAfter((a) => (a.fitment[0]!.year_from = 1850)), 'fitment[0].year_from');
  assertOneError(errorsAfter((a) => (a.fitment[0]!.month_to = 13)), 'fitment[0].month_to');
});

test('photos: at most 3, under the article folder, with sha256 and size', () => {
  const photo = (n: number) => ({
    file: `photos/MEYLE/3003435120/${n}.jpg`,
    image_url: 'https://www.meyle.com/img.jpg',
    source_id: 's1',
    sha256: 'a'.repeat(64),
    bytes: 100,
  });
  assert.deepEqual(errorsAfter((a) => (a.photos = [photo(1)])), []);
  assertOneError(errorsAfter((a) => (a.photos = [photo(1), photo(2), photo(3), photo(4)])), 'photos');
  assertOneError(errorsAfter((a) => (a.photos = [{ ...photo(1), file: 'photos/FEBI/X/1.jpg' }])), 'photos[0].file');
  assertOneError(errorsAfter((a) => (a.photos = [{ ...photo(1), sha256: 'abc' }])), 'photos[0].sha256');
  assertOneError(errorsAfter((a) => (a.photos = [{ ...photo(1), bytes: 0 }])), 'photos[0].bytes');
  assertOneError(errorsAfter((a) => (a.photos = [{ ...photo(1), image_url: 'data:x' }])), 'photos[0].image_url');
  assertOneError(errorsAfter((a) => (a.photos = [{ ...photo(1), source_id: 's9' }])), 'photos[0].source_id');
});

test('complete flags must be boolean when present', () => {
  assert.deepEqual(errorsAfter((a) => (a.fitment_complete = false)), []);
  assertOneError(
    errorsAfter((a) => ((a as { cross_refs_complete: unknown }).cross_refs_complete = 'no')),
    'cross_refs_complete',
  );
});

test('searched must not be empty and entries must be well formed', () => {
  assertOneError(errorsAfter((a) => (a.searched = [])), 'searched');
  assertOneError(
    errorsAfter((a) => ((a.searched[0] as { useful: unknown }).useful = 'yes')),
    'searched[0].useful',
  );
});

test('status done needs a name and cross-refs or fitment', () => {
  assertOneError(
    errorsAfter((a) => {
      a.cross_refs = [];
      a.fitment = [];
    }),
    'status',
  );
});

test('status partial needs a name and no cross-refs or fitment', () => {
  assert.deepEqual(
    errorsAfter((a) => {
      a.status = 'partial';
      a.cross_refs = [];
      a.fitment = [];
    }),
    [],
  );
  assertOneError(errorsAfter((a) => (a.status = 'partial')), 'status');
});

test('not_found file is valid with only searched entries', () => {
  const a = validArticle();
  a.status = 'not_found';
  a.sources = [];
  a.name = { en: null, ru: null, hy: null };
  a.position = null;
  a.brand.country = null;
  a.cross_refs = [];
  a.fitment = [];
  a.searched = [{ what: 'web search: "MEYLE 3003435120"', at: '2026-11-18T13:58:00Z', useful: false }];
  assert.deepEqual(validateArticle(a, PATH), []);

  a.name.en = { value: 'Sensor', source_ids: [] };
  assert.ok(validateArticle(a, PATH).some((e) => e.includes('status')));
});

test('a source brand that is not a string is an error, not a crash', () => {
  // Without the brand, rule 3 no longer verifies the fitment row: a second error.
  const errors = errorsAfter((a) => ((a.sources[0] as { brand: unknown }).brand = null));
  assert.ok(errors.some((e) => e.startsWith('sources[0].brand')), JSON.stringify(errors));
});

test('an article brand without letters or digits is an error, not a crash', () => {
  const errors = errorsAfter((a) => (a.article.brand = '---'));
  assert.ok(errors.some((e) => e.startsWith('article.brand')), JSON.stringify(errors));
});

test('source site must be the url host without www', () => {
  assert.deepEqual(errorsAfter((a) => (a.sources[1]!.url = 'https://autodoc.de/x')), []);
  assertOneError(errorsAfter((a) => (a.sources[1]!.site = 'www.autodoc.de')), 'sources[1].site');
  assertOneError(errorsAfter((a) => (a.sources[1]!.site = 'emex.ru')), 'sources[1].site');
});

test('unknown keys are errors', () => {
  assertOneError(errorsAfter((a) => ((a as unknown as Record<string, unknown>).fitment_complet = false)), 'fitment_complet');
  assertOneError(
    errorsAfter((a) => ((a.fitment[0] as unknown as Record<string, unknown>).year_start = 2001)),
    'fitment[0].year_start',
  );
  assertOneError(
    errorsAfter((a) => ((a.cross_refs[0] as unknown as Record<string, unknown>).verifed = true)),
    'cross_refs[0].verifed',
  );
  assertOneError(errorsAfter((a) => ((a.article as unknown as Record<string, unknown>).oem = 'x')), 'article.oem');
});

test('null-or-value keys must be present', () => {
  assertOneError(errorsAfter((a) => delete (a as Partial<ArticleFile>).position), 'position');
  assertOneError(errorsAfter((a) => delete (a as Partial<ArticleFile>).made_in), 'made_in');
  assertOneError(errorsAfter((a) => delete (a.brand as Partial<ArticleFile['brand']>).country), 'brand.country');
  assertOneError(errorsAfter((a) => delete (a.name as Partial<ArticleFile['name']>).hy), 'name.hy');
});

test('name.hy must be in Armenian script', () => {
  assertOneError(errorsAfter((a) => (a.name.hy = { value: 'kalodka datchik', translated_from: 'en' })), 'name.hy');
});

test('codes must keep at least one letter or digit', () => {
  assertOneError(
    errorsAfter((a) => {
      a.cross_refs[0]!.code = '---';
      a.cross_refs[0]!.code_norm = '';
    }),
    'cross_refs[0].code',
  );
  const errors = errorsAfter((a) => {
    a.article.code_raw = '--';
    a.article.code_norm = '';
  });
  assert.ok(errors.some((e) => e.startsWith('article.code_raw')), JSON.stringify(errors));
});
