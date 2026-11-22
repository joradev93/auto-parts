// Storage of the customer's cart (table cart_items). One line per
// (chat, offer, car); keeping that unique is the cart service's job
// (it looks the line up with findCartItem before it inserts).
//
// No function here opens a transaction (BEGIN would commit a caller's open
// transaction). Callers that need one wrap the calls in `withTransaction`.
import type { ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import type { MatchKind, Queryable } from '../search/search-by-code.ts';

export const CART_MAX_LINES = 20;
export const CART_TTL_DAYS = 30;

/** What the customer searched and which car the line is for. */
export interface LineSearch {
  searchLogId: number | null;
  /** The code the customer searched, as written. */
  searchedCode: string | null;
  matchKind: MatchKind;
  /** Part name shown to the customer for an analog (never the dealer description). */
  customerTitle: string | null;
  /** The chat's confirmed VIN car (chat_vehicles.id). */
  chatVehicleId: number | null;
  /** The customer's own words when there is no VIN car. */
  carText: string | null;
}

export interface CartItem extends LineSearch {
  id: number;
  chatId: number;
  offerId: number;
  qty: number;
  addedAt: Date;
  updatedAt: Date;
}

function toCartItem(r: RowDataPacket): CartItem {
  return {
    id: r.id,
    chatId: Number(r.telegram_chat_id),
    offerId: r.offer_id,
    qty: r.qty,
    searchLogId: r.search_log_id ?? null,
    searchedCode: r.searched_code ?? null,
    matchKind: r.match_kind,
    customerTitle: r.customer_title ?? null,
    chatVehicleId: r.chat_vehicle_id ?? null,
    carText: r.car_text ?? null,
    addedAt: r.added_at,
    updatedAt: r.updated_at,
  };
}

/** The chat's cart, oldest line first. Items not updated for CART_TTL_DAYS are deleted first. */
export async function listCart(db: Queryable, chatId: number, now: Date): Promise<CartItem[]> {
  const cutoff = new Date(now.getTime() - CART_TTL_DAYS * 86_400_000);
  await db.query('DELETE FROM cart_items WHERE telegram_chat_id = ? AND updated_at < ?', [chatId, cutoff]);
  const [rows] = await db.query<RowDataPacket[]>('SELECT * FROM cart_items WHERE telegram_chat_id = ? ORDER BY id', [chatId]);
  return rows.map(toCartItem);
}

/** The line of this offer for this car (NULL-safe: no car matches no car). */
export async function findCartItem(
  db: Queryable,
  chatId: number,
  offerId: number,
  chatVehicleId: number | null,
  carText: string | null,
): Promise<CartItem | null> {
  const [rows] = await db.query<RowDataPacket[]>(
    `SELECT * FROM cart_items
      WHERE telegram_chat_id = ? AND offer_id = ? AND chat_vehicle_id <=> ? AND car_text <=> ?
      ORDER BY id LIMIT 1`,
    [chatId, offerId, chatVehicleId, carText],
  );
  return rows[0] ? toCartItem(rows[0]) : null;
}

/** Adds a line with quantity 1 and returns its id. */
export async function insertCartItem(db: Queryable, chatId: number, offerId: number, search: LineSearch, now: Date): Promise<number> {
  const [res] = await db.query<ResultSetHeader>(
    `INSERT INTO cart_items (telegram_chat_id, offer_id, qty, search_log_id, searched_code, match_kind,
                             customer_title, chat_vehicle_id, car_text, added_at, updated_at)
     VALUES (?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      chatId,
      offerId,
      search.searchLogId,
      search.searchedCode?.slice(0, 64) ?? null,
      search.matchKind,
      search.customerTitle?.slice(0, 512) ?? null,
      search.chatVehicleId,
      search.carText?.slice(0, 255) ?? null,
      now,
      now,
    ],
  );
  return res.insertId;
}

/** Sets the quantity of the chat's line. False: it is not this chat's item. */
export async function setCartQty(db: Queryable, chatId: number, itemId: number, qty: number, now: Date): Promise<boolean> {
  const [res] = await db.query<ResultSetHeader>(
    'UPDATE cart_items SET qty = ?, updated_at = ? WHERE id = ? AND telegram_chat_id = ?',
    [qty, now, itemId, chatId],
  );
  return res.affectedRows === 1;
}

export async function deleteCartItem(db: Queryable, chatId: number, itemId: number): Promise<boolean> {
  const [res] = await db.query<ResultSetHeader>('DELETE FROM cart_items WHERE id = ? AND telegram_chat_id = ?', [itemId, chatId]);
  return res.affectedRows === 1;
}

export async function clearCart(db: Queryable, chatId: number): Promise<void> {
  await db.query('DELETE FROM cart_items WHERE telegram_chat_id = ?', [chatId]);
}

/** Total quantity of the offer over all lines of the chat's cart. */
export async function offerQtyInCart(db: Queryable, chatId: number, offerId: number): Promise<number> {
  const [rows] = await db.query<RowDataPacket[]>(
    'SELECT COALESCE(SUM(qty), 0) AS n FROM cart_items WHERE telegram_chat_id = ? AND offer_id = ?',
    [chatId, offerId],
  );
  return Number(rows[0]!.n);
}
