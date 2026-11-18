import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';
import { photoRelDir } from './paths.ts';
import type { ArticleFile } from './types.ts';
import { validateArticle } from './validate.ts';

export interface FileCheck {
  file: string; // relative to root, with "/" separators
  errors: string[];
}

/** Every photo file exists under `root` and its sha256 and size match. */
export async function checkPhotoFiles(article: ArticleFile, root: string): Promise<string[]> {
  const errors: string[] = [];
  for (const [i, photo] of article.photos.entries()) {
    let data: Buffer;
    try {
      data = await readFile(join(root, photo.file));
    } catch {
      errors.push(`photos[${i}].file: file not found: ${photo.file}`);
      continue;
    }
    if (data.length !== photo.bytes) errors.push(`photos[${i}].bytes: file has ${data.length} bytes`);
    const sha = createHash('sha256').update(data).digest('hex');
    if (sha !== photo.sha256) errors.push(`photos[${i}].sha256: file has sha256 ${sha}`);
  }

  // A photo downloaded and then rejected (wrong part) must not stay unseen.
  const relDir = photoRelDir(article.article.brand, article.article.code_norm);
  const listed = new Set(article.photos.map((p) => p.file));
  const onDisk = await readdir(join(root, relDir)).catch(() => [] as string[]);
  for (const name of onDisk.sort()) {
    if (!listed.has(`${relDir}/${name}`)) errors.push(`photos: ${relDir}/${name} is not listed in the file; delete it or add it`);
  }
  return errors;
}

/** Absolute paths of every *.json file under `dir` (none if it does not exist). */
export async function listJsonFiles(dir: string): Promise<string[]> {
  let entries;
  try {
    entries = await readdir(dir, { recursive: true, withFileTypes: true });
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw e;
  }
  return entries.filter((e) => e.isFile() && e.name.endsWith('.json')).map((e) => join(e.parentPath, e.name));
}

/**
 * Validates enrichment JSON files under `root` (default: every *.json in
 * root/articles). A file that cannot be read or parsed gets one error and the
 * others are still checked.
 */
export async function checkFiles(root: string, relPaths?: string[]): Promise<FileCheck[]> {
  const absPaths = relPaths ? relPaths.map((p) => join(root, p)) : await listJsonFiles(join(root, 'articles'));
  const results: FileCheck[] = [];
  for (const abs of absPaths.sort()) {
    const file = relative(root, abs).split(sep).join('/');
    let data: unknown;
    try {
      data = JSON.parse(await readFile(abs, 'utf8'));
    } catch (e) {
      results.push({ file, errors: [`(file): cannot read JSON: ${(e as Error).message}`] });
      continue;
    }
    try {
      const errors = validateArticle(data, file);
      if (errors.length === 0) errors.push(...(await checkPhotoFiles(data as ArticleFile, root)));
      results.push({ file, errors });
    } catch (e) {
      // A rule that crashes on odd data must not hide the other files.
      results.push({ file, errors: [`(file): check crashed: ${(e as Error).message}`] });
    }
  }
  return results;
}
