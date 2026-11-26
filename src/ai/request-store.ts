// What customers ask for (part_requests) and every code search (search_log).
// Raw material for enrichment: what is asked, what we have, what we miss.
import type { ResultSetHeader } from 'mysql2/promise';
import { normalizeBrand } from '../lib/normalize.ts';
import type { Queryable } from '../search/search-by-code.ts';

export interface RequestFields {
  part: string | null;
  part_as_written: string | null;
  position: string | null;
  make: string | null;
  model: string | null;
  chassis: string | null;
  year: number | null;
  engine: string | null;
  vin: string | null;
  part_code: string | null;
  language: 'hy' | 'ru' | 'en';
  raw_text: string;
}

const UPDATABLE = [
  'part',
  'part_as_written',
  'position',
  'make',
  'model',
  'chassis',
  'year',
  'engine',
  'vin',
  'part_code',
  'language',
] as const;

/**
 * One row per customer request. With a request id of the same conversation the
 * row is updated (non-null fields overwrite, raw text is appended); otherwise
 * a new row is inserted. Returns the row id.
 */
export async function saveRequest(
  db: Queryable,
  conversationId: number,
  chatId: number,
  requestId: number | null,
  f: RequestFields,
): Promise<number> {
  if (requestId !== null) {
    const sets = UPDATABLE.map((col) => `${col} = COALESCE(?, ${col})`).join(', ');
    const [res] = await db.query<ResultSetHeader>(
      `UPDATE part_requests
          SET ${sets}, raw_text = CONCAT(raw_text, '\\n', ?)
        WHERE id = ? AND conversation_id = ?`,
      [...UPDATABLE.map((col) => f[col]), f.raw_text, requestId, conversationId],
    );
    if (res.affectedRows > 0) return requestId;
  }

  const [res] = await db.query<ResultSetHeader>(
    `INSERT INTO part_requests (conversation_id, telegram_chat_id, raw_text, ${UPDATABLE.join(', ')})
     VALUES (?, ?, ?, ${UPDATABLE.map(() => '?').join(', ')})`,
    [conversationId, chatId, f.raw_text, ...UPDATABLE.map((col) => f[col])],
  );
  return res.insertId;
}

/** Stores one code search; returns its id (order buttons carry it). */
export async function logSearch(
  db: Queryable,
  e: {
    chatId: number;
    /** fit: a check_fit call (counted against the search limit like a search). */
    source: 'direct' | 'ai' | 'vehicle' | 'fit';
    query: string;
    codeNorm: string;
    resultsCount: number;
    brand?: string | null;
    /** A vehicle search for the customer's VIN car: that chat_vehicles row. */
    chatVehicleId?: number | null;
  },
): Promise<number> {
  const [res] = await db.query<ResultSetHeader>(
    'INSERT INTO search_log (telegram_chat_id, source, query, code_norm, brand, results_count, chat_vehicle_id) VALUES (?, ?, ?, ?, ?, ?, ?)',
    [
      e.chatId,
      e.source,
      e.query.slice(0, 255),
      e.codeNorm.slice(0, 64),
      e.brand ? normalizeBrand(e.brand).slice(0, 64) : null,
      e.resultsCount,
      e.chatVehicleId ?? null,
    ],
  );
  return res.insertId;
}
