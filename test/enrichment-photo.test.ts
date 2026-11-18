import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { downloadPhoto } from '../src/enrichment/photo.ts';

const DIR = 'photos/MEYLE/3003435120';

function fakeFetch(body: Uint8Array<ArrayBuffer>, contentType: string, status = 200): typeof fetch {
  return (async () => new Response(body, { status, headers: { 'content-type': contentType } })) as typeof fetch;
}

async function tempRoot(): Promise<string> {
  return mkdtemp(join(tmpdir(), 'enrich-photo-'));
}

async function filesIn(root: string): Promise<string[]> {
  try {
    return (await readdir(join(root, DIR))).sort();
  } catch {
    return [];
  }
}

test('saves the image and returns file, sha256, bytes', async () => {
  const root = await tempRoot();
  const bytes = new Uint8Array([1, 2, 3]);
  const result = await downloadPhoto('https://x.com/a.jpg', 'MEYLE', '3003435120', root, fakeFetch(bytes, 'image/jpeg'));
  assert.deepEqual(result, {
    file: `${DIR}/1.jpg`,
    sha256: createHash('sha256').update(bytes).digest('hex'),
    bytes: 3,
  });
  assert.deepEqual([...(await readFile(join(root, result.file)))], [1, 2, 3]);
});

test('numbers photos after existing ones', async () => {
  const root = await tempRoot();
  await mkdir(join(root, DIR), { recursive: true });
  await writeFile(join(root, DIR, '1.jpg'), 'a');
  await writeFile(join(root, DIR, '2.png'), 'b');
  const result = await downloadPhoto(
    'https://x.com/a',
    'MEYLE',
    '3003435120',
    root,
    fakeFetch(new Uint8Array([9]), 'image/webp; charset=binary'),
  );
  assert.equal(result.file, `${DIR}/3.webp`);
});

test('refuses a fourth photo', async () => {
  const root = await tempRoot();
  await mkdir(join(root, DIR), { recursive: true });
  for (const n of [1, 2, 3]) await writeFile(join(root, DIR, `${n}.jpg`), 'a');
  await assert.rejects(
    downloadPhoto('https://x.com/a.jpg', 'MEYLE', '3003435120', root, fakeFetch(new Uint8Array([1]), 'image/jpeg')),
    /3 photos/,
  );
  assert.equal((await filesIn(root)).length, 3);
});

test('rejects non-image content type', async () => {
  const root = await tempRoot();
  await assert.rejects(
    downloadPhoto('https://x.com/a.jpg', 'MEYLE', '3003435120', root, fakeFetch(new Uint8Array([60]), 'text/html')),
    /not an image/,
  );
  assert.deepEqual(await filesIn(root), []);
});

test('rejects files over 5 MB', async () => {
  const root = await tempRoot();
  const big = new Uint8Array(5 * 1024 * 1024 + 1);
  await assert.rejects(
    downloadPhoto('https://x.com/a.jpg', 'MEYLE', '3003435120', root, fakeFetch(big, 'image/jpeg')),
    /5 MB/,
  );
  assert.deepEqual(await filesIn(root), []);
});

test('rejects non-http urls', async () => {
  const root = await tempRoot();
  await assert.rejects(
    downloadPhoto('file:///etc/passwd', 'MEYLE', '3003435120', root, fakeFetch(new Uint8Array([1]), 'image/jpeg')),
    /http/,
  );
});

test('rejects non-2xx', async () => {
  const root = await tempRoot();
  await assert.rejects(
    downloadPhoto('https://x.com/a.jpg', 'MEYLE', '3003435120', root, fakeFetch(new Uint8Array([1]), 'image/jpeg', 404)),
    /404/,
  );
  assert.deepEqual(await filesIn(root), []);
});
