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

/** Markup for dealers without their own dealers.markup_percent. */
export const defaultMarkupPercent = parseMarkupPercent(process.env.DEFAULT_MARKUP_PERCENT);
