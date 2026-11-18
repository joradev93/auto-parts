import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { checkFiles, checkPhotoFiles } from '../src/enrichment/check-files.ts';
import type { ArticleFile } from '../src/enrichment/types.ts';

function notFoundArticle(): ArticleFile {
  return {
    schema_version: 1,
    article: { brand: 'GAZ', code_raw: '66-16-3502040', code_norm: '66163502040', dealer: 'AUTOGO', dealer_description_ru: null },
    status: 'not_found',
    researched_at: '2026-11-18T14:05:00Z',
    researched_by: 'claude-code/claude-opus-5-5',
    sources: [],
    name: { en: null, ru: null, hy: null },
    position: null,
    brand: { name: 'GAZ', is_car_maker: true, country: null },
    made_in: null,
    cross_refs: [],
    fitment: [],
    photos: [],
    notes: [],
    searched: [{ what: 'web search: "66-16-3502040"', at: '2026-11-18T13:58:00Z', useful: false }],
  };
}

const BYTES = Buffer.from([1, 2, 3]);
const SHA = createHash('sha256').update(BYTES).digest('hex');

test('photo sha256 and size must match', async () => {
  const root = await mkdtemp(join(tmpdir(), 'enrich-'));
  await mkdir(join(root, 'photos/GAZ/66163502040'), { recursive: true });
  await writeFile(join(root, 'photos/GAZ/66163502040/1.jpg'), BYTES);

  const a = notFoundArticle();
  a.photos = [{ file: 'photos/GAZ/66163502040/1.jpg', image_url: 'https://x.ru/1.jpg', source_id: 's1', sha256: SHA, bytes: 3 }];
  assert.deepEqual(await checkPhotoFiles(a, root), []);

  a.photos[0]!.sha256 = 'b'.repeat(64);
  assert.equal((await checkPhotoFiles(a, root)).length, 1);

  a.photos[0]!.sha256 = SHA;
  a.photos[0]!.file = 'photos/GAZ/66163502040/2.jpg';
  const errors = await checkPhotoFiles(a, root);
  assert.ok(errors.some((e) => e.includes('file not found')), 'missing file is an error');
  assert.ok(errors.some((e) => e.includes('1.jpg is not listed')), '1.jpg is now an unlisted file');
});

test('checkFiles reports parse errors and continues', async () => {
  const root = await mkdtemp(join(tmpdir(), 'enrich-'));
  await mkdir(join(root, 'articles/GAZ'), { recursive: true });
  await writeFile(join(root, 'articles/GAZ/66163502040.json'), JSON.stringify(notFoundArticle(), null, 2));
  await writeFile(join(root, 'articles/GAZ/BROKEN.json'), '{"schema_version": 1,');

  const results = await checkFiles(root);
  assert.equal(results.length, 2);
  const broken = results.find((r) => r.file === 'articles/GAZ/BROKEN.json');
  const good = results.find((r) => r.file === 'articles/GAZ/66163502040.json');
  assert.ok(broken && broken.errors.length === 1 && broken.errors[0]!.includes('JSON'), JSON.stringify(broken));
  assert.deepEqual(good?.errors, []);
});

test('checkFiles checks only the given files', async () => {
  const root = await mkdtemp(join(tmpdir(), 'enrich-'));
  await mkdir(join(root, 'articles/GAZ'), { recursive: true });
  await writeFile(join(root, 'articles/GAZ/66163502040.json'), JSON.stringify(notFoundArticle()));
  await writeFile(join(root, 'articles/GAZ/BROKEN.json'), '{');

  const results = await checkFiles(root, ['articles/GAZ/66163502040.json']);
  assert.deepEqual(results, [{ file: 'articles/GAZ/66163502040.json', errors: [] }]);
});

test('checkFiles on a missing folder returns nothing', async () => {
  const root = await mkdtemp(join(tmpdir(), 'enrich-'));
  assert.deepEqual(await checkFiles(root), []);
});

test('checkFiles survives a file that would crash the rules', async () => {
  const root = await mkdtemp(join(tmpdir(), 'enrich-'));
  await mkdir(join(root, 'articles/GAZ'), { recursive: true });
  await writeFile(join(root, 'articles/GAZ/66163502040.json'), JSON.stringify(notFoundArticle()));
  const bad = { ...notFoundArticle(), article: { ...notFoundArticle().article, brand: '***' } };
  await writeFile(join(root, 'articles/GAZ/BAD.json'), JSON.stringify(bad));

  const results = await checkFiles(root);
  assert.equal(results.length, 2);
  assert.ok(results.find((r) => r.file === 'articles/GAZ/BAD.json')!.errors.length > 0);
  assert.deepEqual(results.find((r) => r.file === 'articles/GAZ/66163502040.json')!.errors, []);
});

test('photo files not listed in the JSON are reported', async () => {
  const root = await mkdtemp(join(tmpdir(), 'enrich-'));
  await mkdir(join(root, 'photos/GAZ/66163502040'), { recursive: true });
  await writeFile(join(root, 'photos/GAZ/66163502040/1.jpg'), BYTES);
  await writeFile(join(root, 'photos/GAZ/66163502040/2.jpg'), BYTES);

  const a = notFoundArticle();
  a.photos = [{ file: 'photos/GAZ/66163502040/1.jpg', image_url: 'https://x.ru/1.jpg', source_id: 's1', sha256: SHA, bytes: 3 }];
  const errors = await checkPhotoFiles(a, root);
  assert.equal(errors.length, 1);
  assert.ok(errors[0]!.includes('2.jpg'), errors[0]);
});
