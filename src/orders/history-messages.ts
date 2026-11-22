// The customer's order history (/orders) and the detail of one order. Pure:
// orders in, text and keyboard out. Part lines follow the same leak rules as
// the cart (customerPartLine). A rejected line is shown as "checking", never
// "out of stock": Jora talks to the customer first.
//
// Callback data: `oh:<orderId>:<lang>` (open), `or:<orderId>:<lang>` (repeat),
// `oc:<orderId>` (cancel an unpaid order).
import { InlineKeyboard } from 'grammy';
import { formatAmd } from '../bot/format.ts';
import { TEXTS, type Lang } from '../bot/texts.ts';
import { ORDER_TEXTS, fill, fitText, lineBlock, withSupport } from './messages.ts';
import type { FullOrder, LineStatus, OrderLine } from './order-store.ts';

export type CustomerOrderState = 'awaitingPayment' | 'atDealers' | 'confirmed' | 'cancelled';

const STATE_TEXT = {
  awaitingPayment: ORDER_TEXTS.stateAwaitingPayment,
  atDealers: ORDER_TEXTS.stateAtDealers,
  confirmed: ORDER_TEXTS.stateConfirmed,
  cancelled: ORDER_TEXTS.stateCancelled,
} satisfies Record<CustomerOrderState, Record<Lang, string>>;

const LINE_TEXT = {
  pending: ORDER_TEXTS.lineWaiting,
  sent: ORDER_TEXTS.lineAtDealer,
  accepted: ORDER_TEXTS.lineAccepted,
  rejected: ORDER_TEXTS.lineChecking,
  cancelled: ORDER_TEXTS.lineCancelled,
} satisfies Record<LineStatus, Record<Lang, string>>;

/** Order history buttons per row. */
const HISTORY_ROW = 5;

/** The order's state in the customer's words. Drafts are not shown in the history. */
export function customerOrderState(o: FullOrder): CustomerOrderState {
  switch (o.status) {
    case 'paid':
      return 'atDealers';
    case 'confirmed':
      return 'confirmed';
    case 'cancelled':
    case 'expired':
      return 'cancelled';
    default:
      return 'awaitingPayment';
  }
}

/** "20.11" in Yerevan time. */
function shortDate(d: Date): string {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Yerevan', day: '2-digit', month: '2-digit' }).formatToParts(d);
  const part = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  return `${part('day')}.${part('month')}`;
}

/**
 * Lines that make up the order now: cancelled lines are left out, unless every
 * line is cancelled (then the order shows what it was).
 */
export function countedLines(o: Pick<FullOrder, 'lines'>): OrderLine[] {
  const live = o.lines.filter((l) => l.status !== 'cancelled');
  return live.length > 0 ? live : o.lines;
}

const orderTotal = (lines: OrderLine[]) => lines.reduce((sum, l) => sum + l.customerPriceAmd * l.qty, 0);

/** "3 детали" with the plural form of the language. */
export function partsCount(n: number, lang: Lang): string {
  const form = new Intl.PluralRules(lang).select(n);
  const text = form === 'one' ? ORDER_TEXTS.partsOne : form === 'few' ? ORDER_TEXTS.partsFew : ORDER_TEXTS.partsMany;
  return fill(text[lang], { n });
}

const dateOf = (o: FullOrder) => (o.placedAt ? [shortDate(o.placedAt)] : []);

/** The list of the chat's placed orders (newest first, as given), with a button per order. */
export function historyMessage(orders: FullOrder[], lang: Lang): { text: string; markup: InlineKeyboard | undefined } {
  if (orders.length === 0) return { text: ORDER_TEXTS.historyEmpty[lang], markup: undefined };
  const rows = orders.map((o) => {
    const lines = countedLines(o);
    const qty = lines.reduce((sum, l) => sum + l.qty, 0);
    const state = STATE_TEXT[customerOrderState(o)][lang];
    return [`№${o.id}`, ...dateOf(o), partsCount(qty, lang), formatAmd(orderTotal(lines)), state].join(' · ');
  });
  const kb = new InlineKeyboard();
  orders.forEach((o, i) => {
    if (i > 0 && i % HISTORY_ROW === 0) kb.row();
    kb.text(`№${o.id}`, `oh:${o.id}:${lang}`);
  });
  return { text: [ORDER_TEXTS.historyTitle[lang], ...rows].join('\n'), markup: kb };
}

/**
 * One order: its lines with car and state, the total at the order's prices,
 * [🔁 Repeat], and [❌ Cancel] while it waits for payment. A paid order cannot
 * be changed in the bot: it shows the support line instead.
 * `cars`: chat_vehicles.id -> car label.
 */
export function orderDetailMessage(
  o: FullOrder,
  lang: Lang,
  cars: Map<number, string>,
  supportPhone: string | null,
): { text: string; markup: InlineKeyboard | undefined } {
  const head = [fill(ORDER_TEXTS.orderTitle[lang], { n: o.id }), ...dateOf(o), STATE_TEXT[customerOrderState(o)][lang]].join(' · ');
  const total = fill(TEXTS.cartTotal[lang], { total: formatAmd(orderTotal(countedLines(o))) });
  const render = (max: number) => {
    const blocks = o.lines.map((l) => {
      const label = l.chatVehicleId === null ? null : (cars.get(l.chatVehicleId) ?? null);
      const last = `${l.qty} × ${formatAmd(l.customerPriceAmd)} = ${formatAmd(l.customerPriceAmd * l.qty)} · ${LINE_TEXT[l.status][lang]}`;
      return lineBlock(l.position, l, { label, text: l.carText }, last, max);
    });
    const text = [head, ...blocks, total].join('\n');
    return o.paidAt !== null ? withSupport(text, lang, supportPhone) : text;
  };
  const kb = new InlineKeyboard().text(ORDER_TEXTS.repeatButton[lang], `or:${o.id}:${lang}`);
  if (o.status === 'awaiting_payment') kb.text(ORDER_TEXTS.cancelOrderButton[lang], `oc:${o.id}`).danger();
  return { text: fitText(render), markup: kb };
}
