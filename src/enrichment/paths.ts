import { normalizeBrand } from '../lib/normalize.ts';

/** Folder with enrichment results, relative to the project root. */
export const ENRICHMENT_ROOT = 'data/enrichment';

// Russian letters -> Latin, so Cyrillic brands (ГИДРОСИЛА) get a readable
// folder name instead of an empty one.
const CYRILLIC: Record<string, string> = {
  А: 'A', Б: 'B', В: 'V', Г: 'G', Д: 'D', Е: 'E', Ё: 'E', Ж: 'ZH', З: 'Z', И: 'I',
  Й: 'Y', К: 'K', Л: 'L', М: 'M', Н: 'N', О: 'O', П: 'P', Р: 'R', С: 'S', Т: 'T',
  У: 'U', Ф: 'F', Х: 'KH', Ц: 'TS', Ч: 'CH', Ш: 'SH', Щ: 'SHCH', Ъ: '', Ы: 'Y',
  Ь: '', Э: 'E', Ю: 'YU', Я: 'YA',
};

/**
 * Folder name for a brand: the normalized brand, Cyrillic transliterated, with
 * every run of characters that are not A-Z or 0-9 replaced by "_"
 * (HYUNDAI/KIA -> HYUNDAI_KIA). The real brand is stored inside each JSON file.
 */
export function brandDir(brand: string): string {
  const dir = normalizeBrand(brand)
    .replace(/[А-ЯЁ]/g, (ch) => CYRILLIC[ch] ?? ch)
    .replace(/[^A-Z0-9]+/g, '_')
    .replace(/^_|_$/g, '');
  if (dir === '') throw new Error(`Brand "${brand}" gives an empty folder name`);
  return dir;
}

/** JSON file of one article, relative to ENRICHMENT_ROOT. */
export function articleRelPath(brand: string, codeNorm: string): string {
  return `articles/${brandDir(brand)}/${codeNorm}.json`;
}

/** Photo folder of one article, relative to ENRICHMENT_ROOT. */
export function photoRelDir(brand: string, codeNorm: string): string {
  return `photos/${brandDir(brand)}/${codeNorm}`;
}
