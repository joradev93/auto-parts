// Storage of orders, customer contacts, admin chats and dealer chat links.
// An order is a header row in `orders` plus one `order_lines` row per part.
// The header is created as a checkout draft on "Оформить"; its status names
// the step the customer is on, then awaiting_payment / paid / confirmed /
// cancelled. Each line goes pending -> sent -> accepted / rejected / cancelled.
//
// Every state change is a conditional UPDATE (`WHERE id = ? AND status IN …`)
// that reports whether it changed the row, so the first press wins when two
// chats press at the same moment.
//
// No function here opens a transaction (BEGIN would commit a caller's open
// transaction). Callers that need one wrap the calls in `withTransaction`.
import type { ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import type { Lang } from '../bot/texts.ts';
import type { LineSearch } from '../cart/cart-store.ts';
import { customerPriceAmd } from '../lib/pricing.ts';
import type { Queryable } from '../search/search-by-code.ts';

export type DraftStep = 'contact' | 'address' | 'confirm';
export type OrderStatus = DraftStep | 'awaiting_payment' | 'paid' | 'confirmed' | 'cancelled' | 'expired';
export type LineStatus = 'pending' | 'sent' | 'accepted' | 'rejected' | 'cancelled';

export const DRAFT_STEPS: readonly DraftStep[] = ['contact', 'address', 'confirm'];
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

/** One cart line as the checkout summary showed it. */
export interface ShownLine {
  cartItemId: number;
  offerId: number;
  qty: number;
  customerPriceAmd: number; // per unit
}

export interface OrderHeader {
  id: number;
  chatId: number;
  lang: Lang;
  status: OrderStatus;
  phone: string | null;
  address: string | null;
  customerName: string | null;
  customerUsername: string | null;
  placedAt: Date | null;
  paidAt: Date | null;
  paidByChatId: number | null;
  cancelledAt: Date | null;
  /** What the checkout summary showed (null: no summary yet). */
  summaryShown: ShownLine[] | null;
}

export interface OrderLine extends Omit<OfferSnapshot, 'stockQty'>, LineSearch {
  id: number;
  orderId: number;
  /** 1, 2, 3… within the order, as shown. */
  position: number;
  qty: number;
  status: LineStatus;
  answeredAt: Date | null;
  answeredByChatId: number | null;
  remindedAt: Date | null;
}

export interface FullOrder extends OrderHeader {
  /** Ordered by position. */
  lines: OrderLine[];
}

export interface NewLine {
  offer: OfferSnapshot;
  qty: number;
  search: LineSearch;
}

const DRAFT_STATUS_SQL = `('contact', 'address', 'confirm')`;
const minutesBefore = (now: Date, minutes: number) => new Date(now.getTime() - minutes * 60_000);
const chatIdOrNull = (v: unknown) => (v === null || v === undefined ? null : Number(v));

/** The first checkout step still missing: phone, then address, else the summary. */
function nextStep(phone: string | null, address: string | null): DraftStep {
  if (!phone) return 'contact';
  if (!address) return 'address';
  return 'confirm';
}

function toHeader(r: RowDataPacket): OrderHeader {
  return {
    id: r.id,
    chatId: Number(r.telegram_chat_id),
    lang: r.lang,
    status: r.status,
    phone: r.phone ?? null,
    address: r.address ?? null,
    customerName: r.customer_name ?? null,
    customerUsername: r.customer_username ?? null,
    placedAt: r.placed_at ?? null,
    paidAt: r.paid_at ?? null,
    paidByChatId: chatIdOrNull(r.paid_by_chat_id),
    cancelledAt: r.cancelled_at ?? null,
    summaryShown: (r.summary_shown as ShownLine[] | null) ?? null,
  };
}

function toLine(r: RowDataPacket): OrderLine {
  return {
    id: r.id,
    orderId: r.order_id,
    position: r.position,
    status: r.status,
    offerId: r.offer_id,
    dealerId: r.dealer_id,
    productId: r.product_id,
    brand: r.brand,
    codeRaw: r.code_raw,
    codeNorm: r.code_norm,
    title: r.title ?? null,
    qty: r.qty,
    dealerPriceAmd: r.dealer_price_amd,
    markupPercent: Number(r.markup_percent),
    customerPriceAmd: r.customer_price_amd,
    searchLogId: r.search_log_id ?? null,
    searchedCode: r.searched_code ?? null,
    matchKind: r.match_kind,
    customerTitle: r.customer_title ?? null,
    chatVehicleId: r.chat_vehicle_id ?? null,
    carText: r.car_text ?? null,
    answeredAt: r.answered_at ?? null,
    answeredByChatId: chatIdOrNull(r.answered_by_chat_id),
    remindedAt: r.reminded_at ?? null,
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
  // Rounded to 2 decimals like order_lines.markup_percent (DECIMAL(5,2)); otherwise a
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

async function getHeader(db: Queryable, orderId: number): Promise<OrderHeader | null> {
  const [rows] = await db.query<RowDataPacket[]>('SELECT * FROM orders WHERE id = ?', [orderId]);
  return rows[0] ? toHeader(rows[0]) : null;
}

/** The order with its lines (by position), or null. */
export async function getOrder(db: Queryable, orderId: number): Promise<FullOrder | null> {
  const header = await getHeader(db, orderId);
  if (!header) return null;
  const [rows] = await db.query<RowDataPacket[]>('SELECT * FROM order_lines WHERE order_id = ? ORDER BY position', [orderId]);
  return { ...header, lines: rows.map(toLine) };
}

export async function getLine(db: Queryable, lineId: number): Promise<OrderLine | null> {
  const [rows] = await db.query<RowDataPacket[]>('SELECT * FROM order_lines WHERE id = ?', [lineId]);
  return rows[0] ? toLine(rows[0]) : null;
}

/** The chat's placed orders (not drafts), newest first, with their lines. */
export async function listPlacedOrders(db: Queryable, chatId: number, limit: number): Promise<FullOrder[]> {
  const [heads] = await db.query<RowDataPacket[]>(
    `SELECT * FROM orders WHERE telegram_chat_id = ? AND placed_at IS NOT NULL
      ORDER BY placed_at DESC, id DESC LIMIT ?`,
    [chatId, limit],
  );
  if (heads.length === 0) return [];
  const [lineRows] = await db.query<RowDataPacket[]>(
    'SELECT * FROM order_lines WHERE order_id IN (?) ORDER BY order_id, position',
    [heads.map((h) => h.id)],
  );
  const lines = lineRows.map(toLine);
  return heads.map((h) => ({ ...toHeader(h), lines: lines.filter((l) => l.orderId === h.id) }));
}

export async function cancelDrafts(db: Queryable, chatId: number, now: Date): Promise<void> {
  await db.query(
    `UPDATE orders SET status = 'cancelled', last_activity_at = ?
      WHERE telegram_chat_id = ? AND status IN ${DRAFT_STATUS_SQL}`,
    [now, chatId],
  );
}

/**
 * Starts a checkout draft for the chat; any other draft of the chat is
 * cancelled. Phone and address come from the saved customer; the draft starts
 * at the first step still missing.
 */
export async function createCheckoutDraft(
  db: Queryable,
  chatId: number,
  lang: Lang,
  saved: { phone: string; address: string } | null,
  now: Date,
): Promise<OrderHeader> {
  await cancelDrafts(db, chatId, now);
  const phone = saved?.phone || null;
  const address = saved?.address || null;
  const [res] = await db.query<ResultSetHeader>(
    `INSERT INTO orders (telegram_chat_id, lang, status, phone, address, last_activity_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [chatId, lang, nextStep(phone, address), phone, address, now, now],
  );
  const header = await getHeader(db, res.insertId);
  if (!header) throw new Error(`Draft ${res.insertId} vanished after insert`);
  return header;
}

/** The chat's draft, or null. A draft idle for DRAFT_IDLE_MINUTES is expired here. */
export async function getActiveDraft(db: Queryable, chatId: number, now: Date): Promise<OrderHeader | null> {
  const [rows] = await db.query<RowDataPacket[]>(
    `SELECT * FROM orders WHERE telegram_chat_id = ? AND status IN ${DRAFT_STATUS_SQL} ORDER BY id DESC LIMIT 1`,
    [chatId],
  );
  const r = rows[0];
  if (!r) return null;
  if ((r.last_activity_at as Date).getTime() <= minutesBefore(now, DRAFT_IDLE_MINUTES).getTime()) {
    await db.query(`UPDATE orders SET status = 'expired' WHERE id = ? AND status IN ${DRAFT_STATUS_SQL}`, [r.id]);
    return null;
  }
  return toHeader(r);
}

/** Writes the given draft fields and marks the draft as active now. Only a draft is changed. */
export async function updateDraft(
  db: Queryable,
  orderId: number,
  patch: { status?: DraftStep; phone?: string | null; address?: string | null; summaryShown?: ShownLine[] | null },
  now: Date,
): Promise<void> {
  const sets = ['last_activity_at = ?'];
  const params: unknown[] = [now];
  if (patch.status !== undefined) {
    sets.push('status = ?');
    params.push(patch.status);
  }
  if (patch.phone !== undefined) {
    sets.push('phone = ?');
    params.push(patch.phone);
  }
  if (patch.address !== undefined) {
    sets.push('address = ?');
    params.push(patch.address);
  }
  if (patch.summaryShown !== undefined) {
    sets.push('summary_shown = ?');
    params.push(patch.summaryShown === null ? null : JSON.stringify(patch.summaryShown));
  }
  await db.query(`UPDATE orders SET ${sets.join(', ')} WHERE id = ? AND status IN ${DRAFT_STATUS_SQL}`, [...params, orderId]);
}

/**
 * Places the draft: only a draft at the 'confirm' step, so a second Confirm
 * returns false and adds no lines. Lines get positions 1..n in the given
 * order, status 'pending'. Run inside a transaction.
 */
export async function placeOrder(
  db: Queryable,
  orderId: number,
  lines: NewLine[],
  customer: { name: string | null; username: string | null },
  now: Date,
): Promise<boolean> {
  if (lines.length === 0) throw new Error(`Order ${orderId}: cannot place an order without lines`);
  const [res] = await db.query<ResultSetHeader>(
    `UPDATE orders SET status = 'awaiting_payment', placed_at = ?, last_activity_at = ?,
                       customer_name = ?, customer_username = ?
      WHERE id = ? AND status = 'confirm'`,
    [now, now, customer.name, customer.username, orderId],
  );
  if (res.affectedRows !== 1) return false;
  const values = lines.map((l, i) => [
    orderId,
    i + 1,
    'pending',
    l.offer.offerId,
    l.offer.dealerId,
    l.offer.productId,
    l.offer.brand,
    l.offer.codeRaw,
    l.offer.codeNorm,
    l.offer.title,
    l.qty,
    l.offer.dealerPriceAmd,
    l.offer.markupPercent,
    l.offer.customerPriceAmd,
    l.search.searchLogId,
    l.search.searchedCode?.slice(0, 64) ?? null,
    l.search.matchKind,
    l.search.customerTitle?.slice(0, 512) ?? null,
    l.search.chatVehicleId,
    l.search.carText?.slice(0, 255) ?? null,
  ]);
  await db.query(
    `INSERT INTO order_lines (order_id, position, status, offer_id, dealer_id, product_id, brand, code_raw, code_norm,
                              title, qty, dealer_price_amd, markup_percent, customer_price_amd, search_log_id,
                              searched_code, match_kind, customer_title, chat_vehicle_id, car_text)
     VALUES ?`,
    [values],
  );
  return true;
}

/** Orders the chat placed since the given time (any status after placing, cancelled too). */
export async function countPlacedSince(db: Queryable, chatId: number, since: Date): Promise<number> {
  const [rows] = await db.query<RowDataPacket[]>(
    'SELECT COUNT(*) AS n FROM orders WHERE telegram_chat_id = ? AND placed_at >= ?',
    [chatId, since],
  );
  return Number(rows[0]!.n);
}

/** Jora took the money: awaiting_payment -> paid, every pending line -> sent. First press wins. */
export async function markPaid(db: Queryable, orderId: number, byChatId: number, now: Date): Promise<boolean> {
  const [res] = await db.query<ResultSetHeader>(
    `UPDATE orders SET status = 'paid', paid_at = ?, paid_by_chat_id = ?, last_activity_at = ?
      WHERE id = ? AND status = 'awaiting_payment'`,
    [now, byChatId, now, orderId],
  );
  if (res.affectedRows !== 1) return false;
  await db.query(`UPDATE order_lines SET status = 'sent' WHERE order_id = ? AND status = 'pending'`, [orderId]);
  return true;
}

/** Cancels an order before payment, with its lines. False once it is paid (or not placed). */
export async function cancelUnpaid(db: Queryable, orderId: number, byChatId: number, now: Date): Promise<boolean> {
  const [res] = await db.query<ResultSetHeader>(
    `UPDATE orders SET status = 'cancelled', cancelled_at = ?, cancelled_by_chat_id = ?, last_activity_at = ?
      WHERE id = ? AND status = 'awaiting_payment'`,
    [now, byChatId, now, orderId],
  );
  if (res.affectedRows !== 1) return false;
  await db.query(
    `UPDATE order_lines SET status = 'cancelled', cancelled_at = ? WHERE order_id = ? AND status <> 'cancelled'`,
    [now, orderId],
  );
  return true;
}

/**
 * Locks the order row of a line (inside a transaction), so that answers to
 * lines of the same order run one after another and the later one sees the
 * earlier one when it settles the order. Only the order row is locked here:
 * every path takes the order lock before any line lock (order -> lines ->
 * offers), otherwise two answers to one order can deadlock.
 */
async function lockOrderOfLine(db: Queryable, lineId: number): Promise<void> {
  const [rows] = await db.query<RowDataPacket[]>('SELECT order_id FROM order_lines WHERE id = ?', [lineId]);
  if (!rows[0]) return;
  await db.query('SELECT id FROM orders WHERE id = ? FOR UPDATE', [rows[0].order_id]);
}

/**
 * Answers one line, only if its status is in `from` (dealer: ['sent'];
 * admin may also accept a rejected line). Then the offer's stock follows the
 * answer: accept takes the line quantity (never below 0), reject means the
 * dealer has none. Returns false if the line was not in `from`. Run inside a
 * transaction.
 */
export async function answerLine(
  db: Queryable,
  lineId: number,
  answer: 'accepted' | 'rejected',
  from: LineStatus[],
  byChatId: number,
  now: Date,
): Promise<boolean> {
  if (from.length === 0) return false;
  await lockOrderOfLine(db, lineId);
  const [res] = await db.query<ResultSetHeader>(
    `UPDATE order_lines SET status = ?, answered_at = ?, answered_by_chat_id = ? WHERE id = ? AND status IN (?)`,
    [answer, now, byChatId, lineId, from],
  );
  if (res.affectedRows !== 1) return false;
  if (answer === 'accepted') {
    await db.query(
      `UPDATE offers f JOIN order_lines l ON l.offer_id = f.id
          SET f.qty = GREATEST(CAST(f.qty AS SIGNED) - CAST(l.qty AS SIGNED), 0)
        WHERE l.id = ?`,
      [lineId],
    );
  } else {
    await db.query('UPDATE offers f JOIN order_lines l ON l.offer_id = f.id SET f.qty = 0 WHERE l.id = ?', [lineId]);
  }
  return true;
}

/** Jora cancels a line the dealer rejected (he refunds by hand). Only from 'rejected'. */
export async function cancelLine(db: Queryable, lineId: number, now: Date): Promise<boolean> {
  await lockOrderOfLine(db, lineId);
  const [res] = await db.query<ResultSetHeader>(
    `UPDATE order_lines SET status = 'cancelled', cancelled_at = ? WHERE id = ? AND status = 'rejected'`,
    [now, lineId],
  );
  return res.affectedRows === 1;
}

/**
 * Closes a paid order when its lines allow it: 'confirmed' when no line is
 * pending, sent or rejected and at least one is accepted; 'cancelled' when
 * every line is cancelled. Returns the new status, or null when nothing
 * changed (not paid, lines still open, or already settled). Run in the same
 * transaction as the line change.
 */
export async function settleOrder(db: Queryable, orderId: number, now: Date): Promise<'confirmed' | 'cancelled' | null> {
  // Locking reads see the latest committed lines, not the transaction's snapshot.
  const [heads] = await db.query<RowDataPacket[]>('SELECT status FROM orders WHERE id = ? FOR UPDATE', [orderId]);
  if (heads[0]?.status !== 'paid') return null;
  const [rows] = await db.query<RowDataPacket[]>('SELECT status FROM order_lines WHERE order_id = ? FOR UPDATE', [orderId]);
  const statuses = rows.map((r) => r.status as LineStatus);
  if (statuses.length === 0) return null;
  let next: 'confirmed' | 'cancelled' | null = null;
  if (statuses.every((s) => s === 'cancelled')) next = 'cancelled';
  else if (statuses.every((s) => s === 'accepted' || s === 'cancelled')) next = 'confirmed';
  if (!next) return null;
  const [res] = await db.query<ResultSetHeader>(
    `UPDATE orders SET status = ?, cancelled_at = IF(? = 'cancelled', ?, cancelled_at), last_activity_at = ?
      WHERE id = ? AND status = 'paid'`,
    [next, next, now, now, orderId],
  );
  return res.affectedRows === 1 ? next : null;
}

export async function addOrderMessage(
  db: Queryable,
  m: { orderId: number; chatId: number; messageId: number; role: 'dealer' | 'admin'; dealerId: number | null },
): Promise<void> {
  await db.query('INSERT INTO order_messages (order_id, chat_id, message_id, role, dealer_id) VALUES (?, ?, ?, ?, ?)', [
    m.orderId,
    m.chatId,
    m.messageId,
    m.role,
    m.dealerId,
  ]);
}

/** Every dealer and admin message of the order, in the order they were stored. */
export async function listOrderMessages(
  db: Queryable,
  orderId: number,
): Promise<{ chatId: number; messageId: number; role: 'dealer' | 'admin'; dealerId: number | null }[]> {
  const [rows] = await db.query<RowDataPacket[]>(
    'SELECT chat_id, message_id, role, dealer_id FROM order_messages WHERE order_id = ? ORDER BY id',
    [orderId],
  );
  return rows.map((r) => ({
    chatId: Number(r.chat_id),
    messageId: Number(r.message_id),
    role: r.role,
    dealerId: r.dealer_id ?? null,
  }));
}

export async function findOrderMessage(db: Queryable, chatId: number, messageId: number): Promise<{ orderId: number } | null> {
  const [rows] = await db.query<RowDataPacket[]>('SELECT order_id FROM order_messages WHERE chat_id = ? AND message_id = ?', [
    chatId,
    messageId,
  ]);
  return rows[0] ? { orderId: rows[0].order_id as number } : null;
}

/**
 * (order, dealer) pairs that need one reminder to Jora: the dealer still has
 * a 'sent' line REMINDER_AFTER_MINUTES after payment and was not reminded.
 */
export async function dueDealerReminders(db: Queryable, now: Date): Promise<{ orderId: number; dealerId: number }[]> {
  const [rows] = await db.query<RowDataPacket[]>(
    `SELECT DISTINCT l.order_id, l.dealer_id
       FROM order_lines l JOIN orders o ON o.id = l.order_id
      WHERE o.status = 'paid' AND o.paid_at <= ? AND l.status = 'sent' AND l.reminded_at IS NULL
      ORDER BY l.order_id, l.dealer_id`,
    [minutesBefore(now, REMINDER_AFTER_MINUTES)],
  );
  return rows.map((r) => ({ orderId: r.order_id as number, dealerId: r.dealer_id as number }));
}

export async function markDealerReminded(db: Queryable, orderId: number, dealerId: number, now: Date): Promise<void> {
  await db.query('UPDATE order_lines SET reminded_at = ? WHERE order_id = ? AND dealer_id = ? AND reminded_at IS NULL', [
    now,
    orderId,
    dealerId,
  ]);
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

/**
 * Brand, article and title of an offer, even when it cannot be ordered (a cart
 * line that is no longer available is still drawn).
 */
export async function getOfferPart(
  db: Queryable,
  offerId: number,
): Promise<{ brand: string; codeRaw: string; title: string | null } | null> {
  const [rows] = await db.query<RowDataPacket[]>(
    `SELECT p.brand, p.code_raw, COALESCE(p.description, o.dealer_title) AS title
       FROM offers o JOIN products p ON p.id = o.product_id
      WHERE o.id = ?`,
    [offerId],
  );
  const r = rows[0];
  return r ? { brand: r.brand, codeRaw: r.code_raw, title: r.title ?? null } : null;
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

/**
 * Lines with a VIN car of this pattern in real orders (paid or confirmed,
 * line not cancelled), one row per line, with the car the customer named.
 */
export async function getPatternOrders(
  db: Queryable,
  pattern: string,
): Promise<{ orderId: number; chatId: number; phone: string | null; make: string | null; model: string | null; year: number | null; source: string }[]> {
  const [rows] = await db.query<RowDataPacket[]>(
    `SELECT o.id, o.telegram_chat_id, o.phone, v.make, v.model, v.year, v.source
       FROM orders o
       JOIN order_lines l   ON l.order_id = o.id
       JOIN chat_vehicles v ON v.id = l.chat_vehicle_id
      WHERE v.pattern = ? AND o.status IN ('paid', 'confirmed') AND l.status <> 'cancelled'
      ORDER BY l.id`,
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
