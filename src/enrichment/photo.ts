import { createHash } from 'node:crypto';
import { mkdir, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { photoRelDir } from './paths.ts';

const MAX_BYTES = 5 * 1024 * 1024;
const MAX_PHOTOS = 3;
const EXTENSIONS: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
};

export interface SavedPhoto {
  file: string; // relative to root
  sha256: string;
  bytes: number;
}

/**
 * Downloads one image into root/photos/<BRAND_DIR>/<codeNorm>/<n>.<ext>, n =
 * highest existing number + 1. Throws (and writes nothing) when the URL is
 * not http(s), the answer is not 2xx, the content is not a jpeg/png/webp
 * image, it is over 5 MB, or the article already has 3 photos.
 */
export async function downloadPhoto(
  url: string,
  brand: string,
  codeNorm: string,
  root: string,
  fetchFn: typeof fetch = fetch,
): Promise<SavedPhoto> {
  if (!/^https?:\/\//i.test(url)) throw new Error(`Only http(s) URLs can be downloaded: ${url}`);

  const relDir = photoRelDir(brand, codeNorm);
  const absDir = join(root, relDir);
  const existing = await readdir(absDir).catch(() => [] as string[]);
  const numbers = existing.map((f) => Number(/^(\d+)\./.exec(f)?.[1])).filter((n) => Number.isInteger(n));
  if (numbers.length >= MAX_PHOTOS) throw new Error(`Article already has ${MAX_PHOTOS} photos in ${relDir}`);

  const res = await fetchFn(url, { redirect: 'follow' });
  if (!res.ok) throw new Error(`Download failed: HTTP ${res.status} for ${url}`);
  const contentType = (res.headers.get('content-type') ?? '').split(';')[0]!.trim().toLowerCase();
  const ext = EXTENSIONS[contentType];
  if (!ext) throw new Error(`Response is not an image (content-type "${contentType}"): ${url}`);
  const data = Buffer.from(await res.arrayBuffer());
  if (data.length > MAX_BYTES) throw new Error(`Image is over 5 MB (${data.length} bytes): ${url}`);
  if (data.length === 0) throw new Error(`Image is empty: ${url}`);

  const n = Math.max(0, ...numbers) + 1;
  const file = `${relDir}/${n}.${ext}`;
  await mkdir(absDir, { recursive: true });
  await writeFile(join(root, file), data, { flag: 'wx' });
  return { file, sha256: createHash('sha256').update(data).digest('hex'), bytes: data.length };
}
