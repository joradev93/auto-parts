// Storage of orders, customer contacts, admin chats and dealer chat links.
// An order row is created as a draft on the first "Order" tap; its status
// names the step the customer is on, then sent / accepted / rejected.
//
// No function here opens a transaction (BEGIN would commit a caller's open
// transaction). Callers that need one wrap the calls in `withTransaction`.
import type { ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import type { Lang } from '../bot/texts.ts';
import { customerPriceAmd } from '../lib/pricing.ts';
import type { MatchKind, Queryable } from '../search/search-by-code.ts';
import { getChatVehicle } from '../vin/vin-store.ts';

export type DraftStep = 'qty' | 'contact' | 'address' | 'confirm';
export type OrderStatus = DraftStep | 'sent' | 'accepted' | 'rejected' | 'cancelled' | 'expired';

export const DRAFT_STEPS: readonly DraftStep[] = ['qty', 'contact', 'address', 'confirm'];
export const DRAFT_IDLE_MINUTES = 30;
export const REMINDER_AFTER_MINUTES = 30;

/** An offer as it is right now, with the price the customer would pay. */
export interface OfferSnapshot {
  offerId: number;
  dealerId: number;
  productId: number;
  brand: string;
  codeRaw: string;
  codeNorm: string;
  title: string | null;
  stockQty: number;
  dealerPriceAmd: number; // per unit
  markupPercent: number;
  customerPriceAmd: number; // per unit
}

export interface Order extends Omit<OfferSnapshot, 'stockQty'> {
  id: number;
  chatId: number;
  lang: Lang;
  status: OrderStatus;
  qty: number | null;
  phone: string | null;
  address: string | null;
  customerName: string | null;
  customerUsername: string | null;
  sentAt: Date | null;
  answeredByChatId: number | null;
  /** The search the "Order" card came from (null: old card, or another chat's search). */
  searchLogId: number | null;
  /** The code the customer searched, as written. */
  searchedCode: string | null;
  matchKind: MatchKind;
  /** Part name shown to the customer for an analog (never the dealer description). */
  customerTitle: string | null;
  /** The chat's confirmed VIN car when the draft was made (chat_vehicles.id). */
  chatVehicleId: number | null;
}

/**
 * What the customer searched, stored on the draft. searchLogId null = the
 * match is not confirmed by a search of this chat (old or stripped button).
 */
export interface DraftSearch {
  searchLogId: number | null;
  /** Vehicle orders: the VIN car the search was for (null: another car). */
  chatVehicleId?: number | null;
  searchedCode: string | null;
  matchKind: MatchKind;
  customerTitle: string | null;
}

export interface DraftPatch {
  status?: OrderStatus;
  qty?: number | null;
  phone?: string | null;
  address?: string | null;
  dealerPriceAmd?: number;
  markupPercent?: number;
  customerPriceAmd?: number;
}

const PATCH_COLUMNS: Record<keyof DraftPatch, string> = {
  status: 'status',
  qty: 'qty',
  phone: 'phone',
  address: 'address',
  dealerPriceAmd: 'dealer_price_amd',
  markupPercent: 'markup_percent',
  customerPriceAmd: 'customer_price_amd',
};

const DRAFT_STATUS_SQL = `('qty', 'contact', 'address', 'confirm')`;
const minutesBefore = (now: Date, minutes: number) => new Date(now.getTime() - minutes * 60_000);

function toOrder(r: RowDataPacket): Order {
  return {
    id: r.id,
    chatId: Number(r.telegram_chat_id),
    lang: r.lang,
    status: r.status,
    offerId: r.offer_id,
    dealerId: r.dealer_id,
    productId: r.product_id,
    brand: r.brand,
    codeRaw: r.code_raw,
    codeNorm: r.code_norm,
    title: r.title,
    qty: r.qty,
    dealerPriceAmd: r.dealer_price_amd,
    markupPercent: Number(r.markup_percent),
    customerPriceAmd: r.customer_price_amd,
    phone: r.phone,
    address: r.address,
    customerName: r.customer_name,
    customerUsername: r.customer_username,
    sentAt: r.sent_at,
    answeredByChatId: r.answered_by_chat_id === null ? null : Number(r.answered_by_chat_id),
    searchLogId: r.search_log_id ?? null,
    searchedCode: r.searched_code ?? null,
    matchKind: r.match_kind,
    customerTitle: r.customer_title ?? null,
    chatVehicleId: r.chat_vehicle_id ?? null,
  };
}

/** The offer if it can still be ordered: exists, in stock, dealer active. */
export async function getOfferForOrder(
  db: Queryable,
  offerId: number,
  defaultMarkupPercent: number,
): Promise<OfferSnapshot | null> {
  const [rows] = await db.query<RowDataPacket[]>(
    `SELECT o.id, o.dealer_id, o.product_id, o.qty, o.price_amd, d.markup_percent,
            p.brand, p.code_raw, p.code_norm, COALESCE(p.description, o.dealer_title) AS title
       FROM offers o
       JOIN dealers d  ON d.id = o.dealer_id
       JOIN products p ON p.id = o.product_id
      WHERE o.id = ? AND o.qty > 0 AND d.is_active = 1`,
    [offerId],
  );
  const r = rows[0];
  if (!r) return null;
  // mysql2 returns DECIMAL as a string; NULL means "use the default".
  // Rounded to 2 decimals like orders.markup_percent (DECIMAL(5,2)); otherwise a
  // default such as 12.345 never equals the stored draft and Confirm loops.
  const raw = r.markup_percent === null ? defaultMarkupPercent : Number(r.markup_percent);
  const markup = Math.round(raw * 100) / 100;
  return {
    offerId: r.id,
    dealerId: r.dealer_id,
    productId: r.product_id,
    brand: r.brand,
    codeRaw: r.code_raw,
    codeNorm: r.code_norm,
    title: r.title ?? null,
    stockQty: r.qty,
    dealerPriceAmd: r.price_amd,
    markupPercent: markup,
    customerPriceAmd: customerPriceAmd(r.price_amd, markup),
  };
}

export async function getCustomer(db: Queryable, chatId: number): Promise<{ phone: string; address: string } | null> {
  const [rows] = await db.query<RowDataPacket[]>('SELECT phone, address FROM customers WHERE telegram_chat_id = ?', [
    chatId,
  ]);
  const r = rows[0];
  return r ? { phone: r.phone, address: r.address } : null;
}

export async function saveCustomer(db: Queryable, chatId: number, phone: string, address: string, now: Date): Promise<void> {
  await db.query(
    `INSERT INTO customers (telegram_chat_id, phone, address, updated_at) VALUES (?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE phone = VALUES(phone), address = VALUES(address), updated_at = VALUES(updated_at)`,
    [chatId, phone, address, now],
  );
}

export async function getOrder(db: Queryable, orderId: number): Promise<Order | null> {
  const [rows] = await db.query<RowDataPacket[]>('SELECT * FROM orders WHERE id = ?', [orderId]);
  return rows[0] ? toOrder(rows[0]) : null;
}

export async function cancelDrafts(db: Queryable, chatId: number, now: Date): Promise<void> {
  await db.query(
    `UPDATE orders SET status = 'cancelled', last_activity_at = ?
      WHERE telegram_chat_id = ? AND status IN ${DRAFT_STATUS_SQL}`,
    [now, chatId],
  );
}

/** Starts a new draft for the chat; any other draft of the chat is cancelled. */
export async function createDraft(
  db: Queryable,
  chatId: number,
  lang: Lang,
  offer: OfferSnapshot,
  saved: { phone: string; address: string } | null,
  now: Date,
  search: DraftSearch | null = null,
): Promise<Order> {
  await cancelDrafts(db, chatId, now);
  // A vehicle order is linked to the VIN car only when its search was for that
  // car; any other order to the chat's confirmed VIN car.
  const car = await getChatVehicle(db, chatId, now);
  const chatVehicleId = search?.matchKind === 'vehicle' ? (search.chatVehicleId ?? null) : car?.status === 'confirmed' ? car.id : null;
  const [res] = await db.query<ResultSetHeader>(
    `INSERT INTO orders (telegram_chat_id, lang, status, offer_id, dealer_id, product_id, brand, code_raw,
                         code_norm, title, qty, dealer_price_amd, markup_percent, customer_price_amd, phone,
                         address, last_activity_at, created_at, search_log_id, searched_code, match_kind,
                         customer_title, chat_vehicle_id)
     VALUES (?, ?, 'qty', ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      chatId,
      lang,
      offer.offerId,
      offer.dealerId,
      offer.productId,
      offer.brand,
      offer.codeRaw,
      offer.codeNorm,
      offer.title,
      offer.dealerPriceAmd,
      offer.markupPercent,
      offer.customerPriceAmd,
      saved?.phone ?? null,
      saved?.address ?? null,
      now,
      now,
      search?.searchLogId ?? null,
      search?.searchedCode?.slice(0, 64) ?? null,
      search?.matchKind ?? 'exact',
      search?.customerTitle?.slice(0, 512) ?? null,
      chatVehicleId,
    ],
  );
  const order = await getOrder(db, res.insertId);
  if (!order) throw new Error(`Draft ${res.insertId} vanished after insert`);
  return order;
}

/** The chat's draft, or null. A draft idle for DRAFT_IDLE_MINUTES is expired here. */
export async function getActiveDraft(db: Queryable, chatId: number, now: Date): Promise<Order | null> {
  const [rows] = await db.query<RowDataPacket[]>(
    `SELECT * FROM orders WHERE telegram_chat_id = ? AND status IN ${DRAFT_STATUS_SQL} ORDER BY id DESC LIMIT 1`,
    [chatId],
  );
  const r = rows[0];
  if (!r) return null;
  if ((r.last_activity_at as Date).getTime() <= minutesBefore(now, DRAFT_IDLE_MINUTES).getTime()) {
    await db.query(`UPDATE orders SET status = 'expired' WHERE id = ?`, [r.id]);
    return null;
  }
  return toOrder(r);
}

/** Writes the given draft fields and marks the draft as active now. */
export async function updateDraft(db: Queryable, orderId: number, patch: DraftPatch, now: Date): Promise<void> {
  const sets = ['last_activity_at = ?'];
  const params: unknown[] = [now];
  for (const [key, value] of Object.entries(patch) as [keyof DraftPatch, unknown][]) {
    if (value === undefined) continue;
    sets.push(`${PATCH_COLUMNS[key]} = ?`);
    params.push(value);
  }
  await db.query(`UPDATE orders SET ${sets.join(', ')} WHERE id = ?`, [...params, orderId]);
}

/** Orders sent by the chat since the given time (sent, accepted or rejected). */
export async function countSentSince(db: Queryable, chatId: number, since: Date): Promise<number> {
  const [rows] = await db.query<RowDataPacket[]>(
    `SELECT COUNT(*) AS n FROM orders
      WHERE telegram_chat_id = ? AND status IN ('sent', 'accepted', 'rejected') AND sent_at >= ?`,
    [chatId, since],
  );
  return Number(rows[0]!.n);
}

export async function markSent(
  db: Queryable,
  orderId: number,
  customer: { name: string | null; username: string | null },
  now: Date,
): Promise<void> {
  await db.query(
    `UPDATE orders SET status = 'sent', sent_at = ?, last_activity_at = ?, customer_name = ?, customer_username = ?
      WHERE id = ?`,
    [now, now, customer.name, customer.username, orderId],
  );
}

/**
 * First answer wins: only an order in status 'sent' is answered. Then the
 * offer's stock follows the answer: accept takes the ordered quantity (never
 * below 0), reject means the dealer has none. Returns false if the order was
 * not waiting for an answer. Run inside a transaction.
 */
export async function answerOrder(
  db: Queryable,
  orderId: number,
  answer: 'accepted' | 'rejected',
  byChatId: number,
  now: Date,
): Promise<boolean> {
  const [res] = await db.query<ResultSetHeader>(
    `UPDATE orders SET status = ?, answered_at = ?, answered_by_chat_id = ? WHERE id = ? AND status = 'sent'`,
    [answer, now, byChatId, orderId],
  );
  if (res.affectedRows !== 1) return false;
  if (answer === 'accepted') {
    await db.query(
      `UPDATE offers f JOIN orders o ON o.offer_id = f.id
          SET f.qty = GREATEST(CAST(f.qty AS SIGNED) - CAST(o.qty AS SIGNED), 0)
        WHERE o.id = ?`,
      [orderId],
    );
  } else {
    await db.query('UPDATE offers f JOIN orders o ON o.offer_id = f.id SET f.qty = 0 WHERE o.id = ?', [orderId]);
  }
  return true;
}

/** Sent orders without a dealer answer for REMINDER_AFTER_MINUTES, not reminded yet. */
export async function dueReminders(db: Queryable, now: Date): Promise<Order[]> {
  const [rows] = await db.query<RowDataPacket[]>(
    `SELECT * FROM orders WHERE status = 'sent' AND sent_at <= ? AND admin_reminded_at IS NULL ORDER BY id`,
    [minutesBefore(now, REMINDER_AFTER_MINUTES)],
  );
  return rows.map(toOrder);
}

export async function markReminded(db: Queryable, orderId: number, now: Date): Promise<void> {
  await db.query('UPDATE orders SET admin_reminded_at = ? WHERE id = ?', [now, orderId]);
}

export async function getDealer(
  db: Queryable,
  dealerId: number,
): Promise<{ code: string; name: string; chatId: number | null }> {
  const [rows] = await db.query<RowDataPacket[]>('SELECT code, name, telegram_chat_id FROM dealers WHERE id = ?', [
    dealerId,
  ]);
  const r = rows[0];
  if (!r) throw new Error(`Dealer ${dealerId} not found`);
  return { code: r.code, name: r.name, chatId: r.telegram_chat_id === null ? null : Number(r.telegram_chat_id) };
}

export async function listAdminChats(db: Queryable): Promise<number[]> {
  const [rows] = await db.query<RowDataPacket[]>('SELECT telegram_chat_id FROM admins ORDER BY created_at');
  return rows.map((r) => Number(r.telegram_chat_id));
}

export async function addAdmin(db: Queryable, chatId: number, now: Date): Promise<void> {
  await db.query('INSERT IGNORE INTO admins (telegram_chat_id, created_at) VALUES (?, ?)', [chatId, now]);
}

/** Sets a new one-time link token for the dealer. False if there is no such dealer. */
export async function setDealerLinkToken(db: Queryable, dealerCode: string, token: string): Promise<boolean> {
  const [res] = await db.query<ResultSetHeader>('UPDATE dealers SET link_token = ? WHERE code = ?', [token, dealerCode]);
  return res.affectedRows === 1;
}

/**
 * Connects the chat to the dealer that owns the token and uses the token up.
 * The UPDATE checks the token again, so if two chats use it at the same
 * moment only one of them is connected.
 */
export async function linkDealerByToken(db: Queryable, token: string, chatId: number): Promise<{ name: string } | null> {
  const [rows] = await db.query<RowDataPacket[]>('SELECT id, name FROM dealers WHERE link_token = ?', [token]);
  const r = rows[0];
  if (!r) return null;
  const [res] = await db.query<ResultSetHeader>(
    'UPDATE dealers SET telegram_chat_id = ?, link_token = NULL WHERE id = ? AND link_token = ?',
    [chatId, r.id, token],
  );
  return res.affectedRows === 1 ? { name: r.name } : null;
}

/** Normalized part code of an offer, even when it cannot be ordered (for alternatives). */
export async function getOfferCodeNorm(db: Queryable, offerId: number): Promise<string | null> {
  const [rows] = await db.query<RowDataPacket[]>(
    'SELECT p.code_norm FROM offers o JOIN products p ON p.id = o.product_id WHERE o.id = ?',
    [offerId],
  );
  return (rows[0]?.code_norm as string | undefined) ?? null;
}

/** A stored code search (what an "Order" button points to). */
export async function getSearchLog(
  db: Queryable,
  id: number,
): Promise<{ chatId: number; query: string; brand: string | null; source: 'direct' | 'ai' | 'vehicle'; chatVehicleId: number | null } | null> {
  const [rows] = await db.query<RowDataPacket[]>(
    'SELECT telegram_chat_id, query, brand, source, chat_vehicle_id FROM search_log WHERE id = ?',
    [id],
  );
  const r = rows[0];
  return r
    ? { chatId: Number(r.telegram_chat_id), query: r.query, brand: r.brand ?? null, source: r.source, chatVehicleId: r.chat_vehicle_id ?? null }
    : null;
}

/** The newest VIN the chat sent since `since`: decoded by the bot (chat_vehicles) or saved by the AI (part_requests). */
export async function getLatestVin(db: Queryable, chatId: number, since: Date): Promise<string | null> {
  const [rows] = await db.query<RowDataPacket[]>(
    `SELECT vin, created_at FROM part_requests
      WHERE telegram_chat_id = ? AND vin IS NOT NULL AND created_at >= ?
     UNION ALL
     SELECT vin, created_at FROM chat_vehicles
      WHERE telegram_chat_id = ? AND created_at >= ?
     ORDER BY created_at DESC LIMIT 1`,
    [chatId, since, chatId, since],
  );
  return (rows[0]?.vin as string | undefined) ?? null;
}

/** Sent orders whose confirmed VIN car has this pattern, with the car the customer named. */
export async function getPatternOrders(
  db: Queryable,
  pattern: string,
): Promise<{ orderId: number; chatId: number; phone: string | null; make: string | null; model: string | null; year: number | null; source: string }[]> {
  const [rows] = await db.query<RowDataPacket[]>(
    `SELECT o.id, o.telegram_chat_id, o.phone, v.make, v.model, v.year, v.source
       FROM orders o JOIN chat_vehicles v ON v.id = o.chat_vehicle_id
      WHERE v.pattern = ? AND o.status IN ('sent', 'accepted', 'rejected')`,
    [pattern],
  );
  return rows.map((r) => ({
    orderId: r.id as number,
    chatId: Number(r.telegram_chat_id),
    phone: r.phone ?? null,
    make: r.make ?? null,
    model: r.model ?? null,
    year: r.year ?? null,
    source: r.source as string,
  }));
}

export async function getOfferProductId(db: Queryable, offerId: number): Promise<number | null> {
  const [rows] = await db.query<RowDataPacket[]>('SELECT product_id FROM offers WHERE id = ?', [offerId]);
  return (rows[0]?.product_id as number | undefined) ?? null;
}

/** Enrichment names of a product (all null when it is not enriched). */
export async function getProductNames(
  db: Queryable,
  productId: number,
): Promise<{ hy: string | null; ru: string | null; en: string | null }> {
  const [rows] = await db.query<RowDataPacket[]>('SELECT name_hy, name_ru, name_en FROM product_info WHERE product_id = ?', [
    productId,
  ]);
  const r = rows[0];
  return { hy: r?.name_hy ?? null, ru: r?.name_ru ?? null, en: r?.name_en ?? null };
}
