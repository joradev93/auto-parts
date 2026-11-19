// VIN -> car, free sources only: our rules, our pattern cache, then NHTSA
// vPIC (never for Chinese VINs, except Tesla Shanghai). Paid sources can be
// added later as further steps.
import type { Queryable } from '../search/search-by-code.ts';
import { makeFromWmi } from './wmi.ts';
import { modelYear, patternKey, vinRegion } from './vin.ts';
import { getPattern, savePattern, type CarSource } from './vin-store.ts';
import { decodeWithVpic, type DecodedCar, type FetchFn } from './vpic.ts';

const VPIC_NONE_RETRY_MS = 30 * 24 * 60 * 60_000;

export interface DecodeDeps {
  fetchFn: FetchFn;
  now: () => Date;
}

/** Make and year from our own rules; nothing else is known without a source. */
export function localDecode(vin: string, now: Date): DecodedCar {
  return { make: makeFromWmi(vin), model: null, year: modelYear(vin, now), engine: null, chassis: null, fuel: null, body: null };
}

function vpicKnows(vin: string): boolean {
  return vinRegion(vin) !== 'china' || vin.startsWith('LRW');
}

/**
 * The cache only saves work: a failed write (e.g. a deadlock when two chats
 * decode a new pattern at the same moment) is logged, and the customer still
 * gets the car.
 */
async function cache(db: Queryable, pattern: string, car: DecodedCar, source: 'vpic' | 'vpic_none', now: Date): Promise<void> {
  try {
    await savePattern(db, pattern, car, source, now);
  } catch (err) {
    console.error(`Failed to cache VIN pattern ${pattern}:`, err instanceof Error ? err.message : err);
  }
}

export async function decodeVin(db: Queryable, vin: string, deps: DecodeDeps): Promise<{ car: DecodedCar; source: CarSource }> {
  const now = deps.now();
  const local = localDecode(vin, now);
  const pattern = patternKey(vin);

  const cached = await getPattern(db, pattern);
  if (cached && cached.source !== 'vpic_none') return { car: cached.car, source: cached.source };
  if (cached && now.getTime() - cached.checkedAt.getTime() < VPIC_NONE_RETRY_MS) return { car: local, source: 'local' };
  if (!vpicKnows(vin)) return { car: local, source: 'local' };

  const answer = await decodeWithVpic(vin, deps.fetchFn);
  if (answer === 'error') return { car: local, source: 'local' };
  if (answer === 'none') {
    await cache(db, pattern, local, 'vpic_none', now);
    return { car: local, source: 'local' };
  }
  await cache(db, pattern, answer, 'vpic', now);
  return { car: answer, source: 'vpic' };
}
