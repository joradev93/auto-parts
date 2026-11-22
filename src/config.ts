function required(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Missing required env variable ${name} (see .env.example)`);
  }
  return value;
}

export const dbConfig = {
  host: process.env.DB_HOST ?? '127.0.0.1',
  port: Number(process.env.DB_PORT ?? 3306),
  user: process.env.DB_USER ?? 'zapchast',
  password: process.env.DB_PASSWORD ?? '',
  database: process.env.DB_NAME ?? 'zapchast',
};

export function botToken(): string {
  return required('BOT_TOKEN');
}

const DEFAULT_MARKUP_FALLBACK = 15;

/** Parses DEFAULT_MARKUP_PERCENT; empty or unset means 15. */
export function parseMarkupPercent(raw: string | undefined): number {
  if (raw === undefined || raw.trim() === '') return DEFAULT_MARKUP_FALLBACK;
  const value = Number(raw);
  if (!Number.isFinite(value) || value < 0) {
    throw new Error(`Invalid DEFAULT_MARKUP_PERCENT "${raw}": expected a number >= 0`);
  }
  return value;
}

export interface SearchLimits {
  perHour: number;
  perDay: number;
}

function positiveInt(env: Record<string, string | undefined>, name: string, fallback: number): number {
  const raw = env[name];
  if (raw === undefined || raw.trim() === '') return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value <= 0) throw new Error(`Invalid ${name} "${raw}": expected a whole number > 0`);
  return value;
}

/** Code searches allowed per chat (admins are not limited). Defaults: 10 per hour, 30 per day. */
export function parseSearchLimits(env: Record<string, string | undefined>): SearchLimits {
  return {
    perHour: positiveInt(env, 'SEARCH_LIMIT_PER_HOUR', 10),
    perDay: positiveInt(env, 'SEARCH_LIMIT_PER_DAY', 30),
  };
}

const SUPPORT_PHONE_PATTERN = /^\+?[\d\s\-()]{6,30}$/;

/** Office phone shown to customers; unset or blank means no support line. */
export function parseSupportPhone(env: Record<string, string | undefined>): string | null {
  const raw = env.SUPPORT_PHONE?.trim();
  if (!raw) return null;
  if (!SUPPORT_PHONE_PATTERN.test(raw)) {
    throw new Error(`Invalid SUPPORT_PHONE "${raw}": expected a phone number like +374 10 123456`);
  }
  return raw;
}

/** Markup for dealers without their own dealers.markup_percent. */
export const defaultMarkupPercent = parseMarkupPercent(process.env.DEFAULT_MARKUP_PERCENT);
