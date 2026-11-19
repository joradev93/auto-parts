// NHTSA vPIC (free US government VIN decoder). Only the bare VIN is sent.
// An answer is used only when it names a model and has no real error: for
// non-US-market VINs vPIC gives no model and often a wrong year.

/** A car decoded from a VIN; every field may be unknown. */
export interface DecodedCar {
  make: string | null;
  model: string | null;
  year: number | null;
  engine: string | null;
  /** Chassis codes, comma separated ("ASV50, GSV50"); Toyota/Lexus only. */
  chassis: string | null;
  fuel: string | null;
  body: string | null;
}

export type FetchFn = (
  url: string,
  init: { signal: AbortSignal; headers: Record<string, string> },
) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

const VPIC_URL = 'https://vpic.nhtsa.dot.gov/api/vehicles/DecodeVinValues/';
// 0 = decoded clean, 1 = check digit wrong (the rest is still decoded).
const ACCEPTED_ERROR_CODES = new Set(['0', '1']);

const text = (v: unknown): string | null => {
  if (typeof v !== 'string') return null;
  const t = v.trim();
  return t === '' ? null : t;
};

/** "ASV50L/GSV50L/AVV50L" -> "ASV50, GSV50, AVV50" (the US "L" suffix removed). */
export function vpicChassis(series: string): string | null {
  const codes = series
    .split(/[/,]/)
    .map((s) => s.trim())
    .filter(Boolean)
    .map((code) => (code.length >= 5 && /\dL$/.test(code) ? code.slice(0, -1) : code));
  return codes.length > 0 ? codes.join(', ') : null;
}

const masked = (vin: string) => `${vin.slice(0, 11)}******`;

/** The car for a VIN, 'none' when vPIC does not know the model, 'error' when it did not answer. */
export async function decodeWithVpic(vin: string, fetchFn: FetchFn, timeoutMs = 4000): Promise<DecodedCar | 'none' | 'error'> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchFn(`${VPIC_URL}${encodeURIComponent(vin)}?format=json`, {
      signal: controller.signal,
      headers: { 'User-Agent': 'vin-decoder/1.0', Accept: 'application/json' },
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const body = (await res.json()) as { Results?: Record<string, unknown>[] };
    const r = body?.Results?.[0];
    if (!r) throw new Error('no Results in the answer');

    const model = text(r.Model);
    const codes = (text(r.ErrorCode) ?? '').split(',').map((c) => c.trim());
    if (!model || !codes.every((c) => ACCEPTED_ERROR_CODES.has(c))) return 'none';

    const displacement = Number(text(r.DisplacementL));
    const year = Number(text(r.ModelYear));
    return {
      make: text(r.Make)?.toUpperCase() ?? null,
      model,
      year: Number.isInteger(year) && year > 0 ? year : null,
      engine: text(r.EngineModel) ?? (displacement > 0 ? `${displacement.toFixed(1)}L` : null),
      chassis: vpicChassis(text(r.Series) ?? ''),
      fuel: text(r.FuelTypePrimary),
      body: text(r.BodyClass),
    };
  } catch (err) {
    console.error(`vPIC decode failed for ${masked(vin)}:`, err instanceof Error ? err.message : err);
    return 'error';
  } finally {
    clearTimeout(timer);
  }
}
