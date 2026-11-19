// VIN rules that need no network: finding a VIN in a message, the check
// digit, the region, the model year and the cache pattern.
// See docs/superpowers/specs/2026-11-19-vin-decoding-design.md.

export type VinRegion = 'north_america' | 'japan' | 'korea' | 'china' | 'europe' | 'other';

const VIN_RE = /^[A-HJ-NPR-Z0-9]{17}$/;

/**
 * The first whitespace token that is a VIN (17 characters without I, O, Q,
 * with at least one letter and one digit; dashes and dots inside are
 * ignored), and the message without it.
 */
export function findVin(text: string): { vin: string; rest: string } | null {
  const tokens = text.split(/\s+/).filter(Boolean);
  for (let i = 0; i < tokens.length; i++) {
    const vin = tokens[i]!.toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (VIN_RE.test(vin) && /[A-Z]/.test(vin) && /\d/.test(vin)) {
      const rest = tokens.filter((_, j) => j !== i).join(' ').trim();
      return { vin, rest };
    }
  }
  return null;
}

// ISO 3779 / 49 CFR 565 transliteration and weights.
const VALUE: Record<string, number> = {
  A: 1, B: 2, C: 3, D: 4, E: 5, F: 6, G: 7, H: 8,
  J: 1, K: 2, L: 3, M: 4, N: 5, P: 7, R: 9,
  S: 2, T: 3, U: 4, V: 5, W: 6, X: 7, Y: 8, Z: 9,
};
const WEIGHTS = [8, 7, 6, 5, 4, 3, 2, 10, 0, 9, 8, 7, 6, 5, 4, 3, 2];

export function checkDigitValid(vin: string): boolean {
  let sum = 0;
  for (let i = 0; i < 17; i++) {
    const ch = vin[i]!;
    const v = /\d/.test(ch) ? Number(ch) : VALUE[ch];
    if (v === undefined) return false;
    sum += v * WEIGHTS[i]!;
  }
  const r = sum % 11;
  return vin[8] === (r === 10 ? 'X' : String(r));
}

/** North America and China must use the check digit; Europe does not. */
export function checkDigitRequired(vin: string): boolean {
  return /^[1-5LH]/.test(vin);
}

export function vinRegion(vin: string): VinRegion {
  const c = vin[0]!;
  if (/[1-5]/.test(c)) return 'north_america';
  if (c === 'J') return 'japan';
  if (c === 'K') return 'korea';
  if (c === 'L' || c === 'H') return 'china';
  if (/[S-Z]/.test(c)) return 'europe';
  return 'other';
}

/** Characters 1-8 and 10-11: same car model/engine/year/plant, no serial. */
export function patternKey(vin: string): string {
  return vin.slice(0, 8) + vin.slice(9, 11);
}

// Year code at position 10, 1980-2009 cycle; +30 for the 2010-2039 cycle.
const YEAR_CODES = 'ABCDEFGHJKLMNPRSTVWXY123456789';

// VW Group makers put the model year at position 10 also in Europe.
const VW_GROUP_WMIS = new Set(['WVW', 'WV1', 'WV2', 'WVG', 'WAU', 'WA1', 'TMB', 'VSS']);

export function modelYear(vin: string, now: Date): number | null {
  const index = YEAR_CODES.indexOf(vin[9]!);
  if (index < 0) return null;
  const old = 1980 + index;
  const maxYear = now.getUTCFullYear() + 1;
  const latest = old + 30 <= maxYear ? old + 30 : old; // the latest cycle year not after next year

  let year: number;
  const region = vinRegion(vin);
  if (region === 'north_america' || (region !== 'china' && checkDigitValid(vin))) {
    // Passenger cars: a letter at position 7 means 2010+, a digit 1980-2009.
    year = /[A-Z]/.test(vin[6]!) ? old + 30 : old;
  } else if (region === 'china') {
    // Chinese cars in Armenia are new: the 2010-2039 cycle only.
    year = old + 30;
  } else if (VW_GROUP_WMIS.has(vin.slice(0, 3))) {
    year = latest;
  } else {
    return null;
  }
  return year > maxYear ? null : year;
}

// Makes written as one block of capitals.
const UPPER_MAKES = new Set(['BMW', 'BYD', 'GMC', 'MG', 'VW', 'GWM', 'NIO']);

/** TOYOTA -> Toyota, MERCEDES-BENZ -> Mercedes-Benz, BMW stays BMW. */
export function displayMake(make: string): string {
  if (UPPER_MAKES.has(make.toUpperCase())) return make.toUpperCase();
  return make.toLowerCase().replace(/(^|[\s-])(\p{L})/gu, (_, sep: string, ch: string) => sep + ch.toUpperCase());
}
