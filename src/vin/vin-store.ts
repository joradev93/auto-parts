// Storage of decoded VIN patterns (shared, no personal data) and of the VINs
// each chat sent (chat_vehicles, personal data). No function here opens a
// transaction. See docs/superpowers/specs/2026-11-19-vin-decoding-design.md.
import type { ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import type { Queryable } from '../search/search-by-code.ts';
import type { DecodedCar } from './vpic.ts';

export type PatternSource = 'vpic' | 'admin' | 'customers' | 'vpic_none';
export type CarSource = 'vpic' | 'admin' | 'customers' | 'customer' | 'local';
/**
 * need_model: the model is unknown, or the customer said the decoded car is wrong.
 * dropped: the customer asked to forget the car (the AI tool clear_car).
 */
export type ChatVehicleStatus = 'asked' | 'confirmed' | 'need_model' | 'dropped';

export interface ChatVehicle extends DecodedCar {
  id: number;
  chatId: number;
  vin: string;
  pattern: string;
  source: CarSource;
  status: ChatVehicleStatus;
  pendingText: string | null;
  pendingUsed: boolean;
  rejected: string | null;
  createdAt: Date;
}

const CHAT_VEHICLE_WINDOW_MS = 24 * 60 * 60_000;

const carOf = (r: RowDataPacket): DecodedCar => ({
  make: r.make ?? null,
  model: r.model ?? null,
  year: r.year ?? null,
  engine: r.engine ?? null,
  chassis: r.chassis ?? null,
  fuel: r.fuel ?? null,
  body: r.body ?? null,
});

const cut = (v: string | null, max: number) => (v === null ? null : v.slice(0, max));
const carParams = (c: DecodedCar) => [
  cut(c.make, 64),
  cut(c.model, 128),
  c.year,
  cut(c.engine, 64),
  cut(c.chassis, 255),
  cut(c.fuel, 64),
  cut(c.body, 64),
];

export async function getPattern(
  db: Queryable,
  pattern: string,
): Promise<{ car: DecodedCar; source: PatternSource; checkedAt: Date } | null> {
  const [rows] = await db.query<RowDataPacket[]>('SELECT * FROM vin_patterns WHERE pattern = ?', [pattern]);
  const r = rows[0];
  return r ? { car: carOf(r), source: r.source as PatternSource, checkedAt: r.checked_at as Date } : null;
}

/** Sources a new answer may replace: admin replaces all; customers never replace vpic or admin. */
const MAY_REPLACE: Record<PatternSource, PatternSource[]> = {
  admin: ['vpic', 'admin', 'customers', 'vpic_none'],
  vpic: ['vpic', 'customers', 'vpic_none'],
  vpic_none: ['vpic_none'], // "vPIC does not know" never erases a known car
  customers: ['customers', 'vpic_none'],
};

/** Saves a decoded car for a pattern unless a stronger source is stored. True if written. */
export async function savePattern(db: Queryable, pattern: string, car: DecodedCar, source: PatternSource, now: Date): Promise<boolean> {
  const [res] = await db.query<ResultSetHeader>(
    // The new row is a derived table `new` (VALUES() in ON DUPLICATE KEY UPDATE is deprecated).
    `INSERT INTO vin_patterns (pattern, make, model, year, engine, chassis, fuel, body, source, checked_at)
     SELECT * FROM (
       SELECT ? AS pattern, ? AS make, ? AS model, ? AS year, ? AS engine, ? AS chassis, ? AS fuel, ? AS body,
              ? AS source, ? AS checked_at
     ) AS new
      WHERE NOT EXISTS (SELECT 1 FROM vin_patterns WHERE pattern = ? AND source NOT IN (?))
     ON DUPLICATE KEY UPDATE make = new.make, model = new.model, year = new.year, engine = new.engine,
       chassis = new.chassis, fuel = new.fuel, body = new.body, source = new.source, checked_at = new.checked_at`,
    [pattern, ...carParams(car), source, now, pattern, MAY_REPLACE[source]],
  );
  return res.affectedRows > 0;
}

function toChatVehicle(r: RowDataPacket): ChatVehicle {
  return {
    ...carOf(r),
    id: r.id as number,
    chatId: Number(r.telegram_chat_id),
    vin: r.vin as string,
    pattern: r.pattern as string,
    source: r.source as CarSource,
    status: r.status as ChatVehicleStatus,
    pendingText: r.pending_text ?? null,
    pendingUsed: Boolean(r.pending_used),
    rejected: r.rejected ?? null,
    createdAt: r.created_at as Date,
  };
}

export async function createChatVehicle(
  db: Queryable,
  row: Omit<ChatVehicle, 'id' | 'createdAt' | 'pendingUsed'>,
  now: Date,
): Promise<number> {
  const [res] = await db.query<ResultSetHeader>(
    `INSERT INTO chat_vehicles (telegram_chat_id, vin, pattern, make, model, year, engine, chassis, fuel, body,
       source, status, pending_text, rejected, created_at, confirmed_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      row.chatId,
      row.vin,
      row.pattern,
      ...carParams(row),
      row.source,
      row.status,
      row.pendingText,
      cut(row.rejected, 255),
      now,
      row.status === 'confirmed' ? now : null,
    ],
  );
  return res.insertId;
}

/**
 * The chat's newest VIN row of the last 24 hours, whatever its status, or null
 * when that row was dropped (older rows are not used again either).
 */
export async function getChatVehicle(db: Queryable, chatId: number, now: Date): Promise<ChatVehicle | null> {
  const [rows] = await db.query<RowDataPacket[]>(
    // No upper bound: DATETIME rounds to the second, so a row made a moment ago can look newer than `now`.
    `SELECT * FROM chat_vehicles WHERE telegram_chat_id = ? AND created_at > ?
      ORDER BY created_at DESC, id DESC LIMIT 1`,
    [chatId, new Date(now.getTime() - CHAT_VEHICLE_WINDOW_MS)],
  );
  return rows[0] && rows[0].status !== 'dropped' ? toChatVehicle(rows[0]) : null;
}

export async function getChatVehicleById(db: Queryable, id: number): Promise<ChatVehicle | null> {
  const [rows] = await db.query<RowDataPacket[]>('SELECT * FROM chat_vehicles WHERE id = ?', [id]);
  return rows[0] ? toChatVehicle(rows[0]) : null;
}

type ChatVehiclePatch = Partial<
  Pick<ChatVehicle, 'make' | 'model' | 'year' | 'engine' | 'chassis' | 'source' | 'status' | 'pendingText' | 'pendingUsed' | 'rejected'>
>;

const COLUMNS: Record<keyof ChatVehiclePatch, string> = {
  make: 'make',
  model: 'model',
  year: 'year',
  engine: 'engine',
  chassis: 'chassis',
  source: 'source',
  status: 'status',
  pendingText: 'pending_text',
  pendingUsed: 'pending_used',
  rejected: 'rejected',
};
const MAX_LENGTH: Partial<Record<keyof ChatVehiclePatch, number>> = { make: 64, model: 128, engine: 64, chassis: 255, rejected: 255 };

export async function updateChatVehicle(db: Queryable, id: number, patch: ChatVehiclePatch, now: Date): Promise<void> {
  const sets: string[] = [];
  const params: unknown[] = [];
  for (const [key, value] of Object.entries(patch) as [keyof ChatVehiclePatch, unknown][]) {
    if (value === undefined) continue;
    sets.push(`${COLUMNS[key]} = ?`);
    const max = MAX_LENGTH[key];
    params.push(typeof value === 'boolean' ? Number(value) : typeof value === 'string' && max ? value.slice(0, max) : value);
  }
  if (patch.status === 'confirmed') {
    sets.push('confirmed_at = ?');
    params.push(now);
  }
  if (sets.length === 0) return;
  await db.query(`UPDATE chat_vehicles SET ${sets.join(', ')} WHERE id = ?`, [...params, id]);
}

/** VIN rows of the chat since the start of the UTC day. */
export async function countChatVehiclesToday(db: Queryable, chatId: number, now: Date): Promise<number> {
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const [rows] = await db.query<RowDataPacket[]>(
    'SELECT COUNT(*) AS n FROM chat_vehicles WHERE telegram_chat_id = ? AND created_at >= ?',
    [chatId, start],
  );
  return Number(rows[0]?.n ?? 0);
}
