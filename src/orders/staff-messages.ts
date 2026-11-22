// Messages of a placed order for the staff: one message per admin chat (Jora)
// and one per dealer. Pure rendering: the staff service sends them and redraws
// them from the order in the DB after every change.
//
// Staff see the real dealer article (brand, code and description). A dealer
// message holds only that dealer's lines and its own price: never the phone,
// address, customer name or @username, the customer price or markup, the VIN,
// what the customer searched, or another dealer's lines.
import { InlineKeyboard } from 'grammy';
import { formatAmd } from '../bot/format.ts';
import { countedLines } from './history-messages.ts';
import { CAR_SOURCE, MAX_MESSAGE_LENGTH, STAFF_TEXTS, cutText, rejectedLine, safeSlice, searchedLine, type AdminCar } from './messages.ts';
import type { FullOrder, LineStatus, OrderLine, OrderStatus } from './order-store.ts';

/** How the dealer got its message at payment time. */
export type Delivery = 'notified' | 'not_connected' | 'failed';

/** What the admin message shows besides the order itself. */
export interface AdminView {
  /** Code and delivery of each dealer of the order; delivery is null before payment. */
  dealers: Map<number, { code: string; delivery: Delivery | null }>;
  vin: string | null;
  /** The cars of the lines, by chat_vehicles.id. */
  cars: Map<number, AdminCar>;
  /** chat_vehicles ids that get a "✅ Машина верная" button. */
  carsToConfirm: number[];
  /** Right after "💰 Оплачено": ask to confirm before the dealers get the order. */
  askPay: boolean;
}

export interface StaffMessage {
  text: string;
  markup: InlineKeyboard | undefined;
}

const S = STAFF_TEXTS;

const DELIVERY: Record<Delivery, string> = {
  notified: 'ծանուցված է',
  not_connected: '⚠️ միացված չէ բոտին',
  failed: '⚠️ չհաջողվեց ուղարկել',
};

const ORDER_MARK: Partial<Record<OrderStatus, string>> = {
  awaiting_payment: S.awaitingPaymentMark,
  paid: S.paidMark,
  confirmed: S.confirmedMark,
  cancelled: S.cancelledMark,
};

const DEALER_ORDER_STATE: Partial<Record<OrderStatus, string>> = {
  paid: 'վճարված',
  confirmed: 'հաստատված',
  cancelled: 'չեղարկված',
};

const LINE_MARK: Record<LineStatus, string | null> = {
  pending: null,
  sent: S.lineSentMark,
  accepted: S.lineAcceptedMark,
  rejected: S.lineRejectedMark,
  cancelled: S.lineCancelledMark,
};

/** Description lengths tried for the dealer message, longest first; 0 drops it. */
const TITLE_BUDGETS = [Infinity, 200, 100, 50, 0];
/** Longest car label on a "✅ Машина верная" button. */
const BUTTON_CAR_MAX = 30;

const cut = cutText;

/** "15 000 ֏" for one piece, "12 000 ֏ × 2 = 24 000 ֏" for more. */
const lineTotal = (unit: number, qty: number) =>
  qty === 1 ? formatAmd(unit) : `${formatAmd(unit)} × ${qty} = ${formatAmd(unit * qty)}`;

const sum = (lines: OrderLine[], price: (l: OrderLine) => number) => lines.reduce((s, l) => s + price(l) * l.qty, 0);

/** "1. MEYLE 3003435120 — Датчик износа колодок задний" (the real dealer article). */
function articleLine(l: OrderLine, max: number): string {
  const title = l.title && max > 0 ? ` — ${cut(l.title, max)}` : '';
  return `${l.position}. ${l.brand} ${l.codeRaw}${title}`;
}

const indent = (lines: string[]) => lines.map((s) => `   ${s}`);

/** Lines grouped by dealer, groups in the order of their first position. */
function byDealer(lines: OrderLine[]): { dealerId: number; lines: OrderLine[] }[] {
  const groups = new Map<number, OrderLine[]>();
  for (const l of [...lines].sort((a, b) => a.position - b.position)) {
    groups.set(l.dealerId, [...(groups.get(l.dealerId) ?? []), l]);
  }
  return [...groups].map(([dealerId, ls]) => ({ dealerId, lines: ls }));
}

/** Starts a new button row unless the last one is still empty (no empty rows in Telegram). */
const nextRow = (kb: InlineKeyboard) => (kb.inline_keyboard.at(-1)?.length ? kb.row() : kb);

/** Answer buttons of one line: ✅ / ❌ while the dealer has not answered. */
function sentLineRow(kb: InlineKeyboard, l: OrderLine): void {
  nextRow(kb).text(`${l.position} ✅`, `la:${l.id}`).success().text(`${l.position} ❌`, `lr:${l.id}`).danger();
}

// --- dealer -------------------------------------------------------------------

function dealerText(o: FullOrder, lines: OrderLine[], max: number): string {
  const state = DEALER_ORDER_STATE[o.status];
  const blocks = lines.map((l) => {
    const mark = l.status === 'sent' ? null : LINE_MARK[l.status];
    return [
      articleLine(l, max),
      ...indent([`Քանակ՝ ${l.qty} · Ձեր գինը՝ ${lineTotal(l.dealerPriceAmd, l.qty)}`, ...(mark ? [mark] : [])]),
    ].join('\n');
  });
  return [
    `🆕 Պատվեր №${o.id}${state ? ` (${state})` : ''}`,
    ...blocks,
    `Ընդամենը՝ ${formatAmd(sum(countedLines({ lines }), (l) => l.dealerPriceAmd))}`,
    ...(lines.some((l) => l.status === 'sent') ? ['Առկա՞ են։'] : []),
  ].join('\n');
}

/**
 * The order for one dealer: its own lines (the order's positions) and its own
 * price. "Всё есть" and per-line ✅ / ❌ while a line waits for the answer.
 */
export function dealerOrderMessage(o: FullOrder, dealerId: number): StaffMessage {
  const lines = o.lines.filter((l) => l.dealerId === dealerId).sort((a, b) => a.position - b.position);
  let text = '';
  for (const max of TITLE_BUDGETS) {
    text = dealerText(o, lines, max);
    if (text.length <= MAX_MESSAGE_LENGTH) break;
  }
  const sent = lines.filter((l) => l.status === 'sent');
  if (sent.length === 0) return { text, markup: undefined };
  const kb = new InlineKeyboard().text(S.allInStock, `da:${o.id}:${dealerId}`).success();
  for (const l of sent) sentLineRow(kb, l);
  return { text, markup: kb };
}

// --- admin --------------------------------------------------------------------

/** The car lines of one order line, as in the single-order admin message. */
function carLines(l: OrderLine, car: AdminCar | null): string[] {
  if (car && l.matchKind !== 'vehicle') return [`🚗 Ըստ VIN-ի՝ ${car.label} (${CAR_SOURCE[car.source]})`, ...rejectedLine(car)];
  if (!car && l.carText) return [`🚗 Հաճախորդը գրել է՝ «${l.carText}»`];
  return [];
}

function adminLineBlock(l: OrderLine, v: AdminView): string {
  const car = l.chatVehicleId === null ? null : (v.cars.get(l.chatVehicleId) ?? null);
  const mark = LINE_MARK[l.status];
  return [
    articleLine(l, Infinity),
    ...indent([
      ...searchedLine(l, car),
      ...carLines(l, car),
      `Քանակ՝ ${l.qty}`,
      `Վաճառողի գինը՝ ${lineTotal(l.dealerPriceAmd, l.qty)}`,
      `Գինը հաճախորդի համար՝ ${lineTotal(l.customerPriceAmd, l.qty)} (հավելագին ${l.markupPercent}%)`,
      ...(mark ? [mark] : []),
    ]),
  ].join('\n');
}

function dealerTitle(dealerId: number, v: AdminView): string {
  const d = v.dealers.get(dealerId);
  const delivery = d?.delivery ? ` — ${DELIVERY[d.delivery]}` : '';
  return `Վաճառող ${d?.code ?? `#${dealerId}`}${delivery}`;
}

function adminMarkup(o: FullOrder, groups: { lines: OrderLine[] }[], v: AdminView): InlineKeyboard | undefined {
  if (o.status === 'awaiting_payment' && v.askPay) {
    return new InlineKeyboard().text(S.askPayYes, `opy:${o.id}`).success().text(S.back, `opn:${o.id}`);
  }
  const kb = new InlineKeyboard();
  if (o.status === 'awaiting_payment') {
    kb.text(S.paidButton, `op:${o.id}`).success().text(S.cancelOrderButton, `ox:${o.id}`).danger();
  }
  for (const l of groups.flatMap((g) => g.lines)) {
    if (l.status === 'sent') sentLineRow(kb, l);
    if (l.status === 'rejected') {
      nextRow(kb)
        .text(`${l.position} ${S.stillInStock}`, `la:${l.id}`)
        .success()
        .text(`${l.position} ${S.cancelLine}`, `lx:${l.id}`)
        .danger();
    }
  }
  const several = v.carsToConfirm.length > 1;
  for (const id of v.carsToConfirm) {
    const label = v.cars.get(id)?.label;
    const text = several && label ? `${S.carConfirmButton}: ${cut(label, BUTTON_CAR_MAX)}` : S.carConfirmButton;
    nextRow(kb).text(text, `vc:${o.id}:${id}`).success();
  }
  return kb.inline_keyboard.flat().length > 0 ? kb : undefined;
}

/** A piece of the admin text; `group` is repeated when a dealer group continues in the next part. */
interface Piece {
  text: string;
  group: string | null;
}

/** Packs the pieces into texts of at most 4096 characters, joined by new lines. */
function pack(pieces: Piece[], continued: string): string[] {
  const parts: string[] = [];
  let cur = '';
  for (const p of pieces) {
    if (cur === '') cur = p.text;
    else if (cur.length + 1 + p.text.length <= MAX_MESSAGE_LENGTH) cur += `\n${p.text}`;
    else {
      parts.push(cur);
      const head = p.group ? `${continued}\n\n${p.group}` : continued;
      // A piece never comes near the limit (DB column sizes); the cut only keeps the rule absolute.
      cur = safeSlice(`${head}\n${p.text}`, MAX_MESSAGE_LENGTH);
    }
  }
  parts.push(cur);
  return parts;
}

/**
 * The order for an admin: lines grouped by dealer with the real article, the
 * "Клиент искал" / car lines, dealer and customer prices, both totals and the
 * customer's contacts. Split into several messages when it is longer than one
 * Telegram message; the keyboard goes on the last one.
 */
export function adminOrderMessages(o: FullOrder, v: AdminView): StaffMessage[] {
  const mark = ORDER_MARK[o.status];
  const client = [o.customerName ?? '—', ...(o.customerUsername ? [`@${o.customerUsername}`] : [])].join(' ');
  const head = [
    `🆕 Պատվեր №${o.id}${mark ? ` · ${mark}` : ''}`,
    `Հաճախորդ՝ ${client}`,
    `Հեռախոս՝ ${o.phone ?? ''}`,
    `Հասցե՝ ${o.address ?? ''}`,
    ...(v.vin ? [`VIN: ${v.vin}`] : []),
  ].join('\n');

  const groups = byDealer(o.lines);
  const pieces: Piece[] = [{ text: head, group: null }];
  for (const g of groups) {
    const title = dealerTitle(g.dealerId, v);
    g.lines.forEach((l, i) => {
      const block = adminLineBlock(l, v);
      pieces.push(i === 0 ? { text: `\n${title}\n${block}`, group: null } : { text: block, group: title });
    });
  }
  const counted = countedLines(o);
  const totals = [
    '',
    `Ընդամենը վաճառողներին՝ ${formatAmd(sum(counted, (l) => l.dealerPriceAmd))}`,
    `Ընդամենը հաճախորդից՝ ${formatAmd(sum(counted, (l) => l.customerPriceAmd))}`,
    ...(o.status === 'awaiting_payment' && v.askPay ? ['', S.askPay] : []),
  ].join('\n');
  pieces.push({ text: totals, group: null });

  const texts = pack(pieces, `Պատվեր №${o.id} (շարունակություն)`);
  const markup = adminMarkup(o, groups, v);
  return texts.map((text, i) => ({ text, markup: i === texts.length - 1 ? markup : undefined }));
}
