// Cyrillic letters that look like Latin ones. Users (and dealer files) often
// type part codes on a Russian keyboard layout, e.g. "О3002" with Cyrillic О.
const CYRILLIC_TO_LATIN: Record<string, string> = {
  А: 'A', В: 'B', Е: 'E', Ё: 'E', К: 'K', М: 'M', Н: 'H', О: 'O',
  Р: 'P', С: 'C', Т: 'T', У: 'Y', Х: 'X',
};

/**
 * Normalizes a part article/OEM code for matching:
 * uppercase, Cyrillic look-alikes -> Latin, and every character that is not
 * A-Z or 0-9 removed (spaces, dashes, dots, slashes...).
 */
export function normalizeCode(input: string | number): string {
  return String(input)
    .normalize('NFKC')
    .toUpperCase()
    .replace(/[АВЕЁКМНОРСТУХ]/g, (ch) => CYRILLIC_TO_LATIN[ch] ?? ch)
    .replace(/[^A-Z0-9]/g, '');
}

/** Normalizes a brand name: trimmed, single spaces, uppercase. */
export function normalizeBrand(input: string): string {
  return input.normalize('NFKC').trim().replace(/\s+/g, ' ').toUpperCase();
}
