// The cart message: numbered lines with the car and current prices, the total,
// and one button row per line ([➖] [1️⃣ · 2 шт] [➕] [🗑]) plus "Оформить". Pure: cart lines in, text
// and keyboard out; every press redraws the pressed message from the cart.
//
// Callback data: `c:<lang>:<itemId>:<p|m|x>` (plus / minus / remove),
// `c:<lang>:go` (checkout) and `c:n` (the line number button: does nothing).
//
// Also the reply keyboard under the input field: "🛒 Cart (N)" and "📦 My
// orders". Telegram changes it only with a new message, so every message that
// changes the line count (and every plain message of the cart and checkout)
// carries it.
import { InlineKeyboard, Keyboard } from 'grammy';
import { formatAmd } from '../bot/format.ts';
import { TEXTS, type Lang } from '../bot/texts.ts';
import { fill, fitText, lineBlock, type PartView } from '../orders/messages.ts';
import type { CartItem } from './cart-store.ts';

/** One cart line as the customer sees it now. */
export interface CartLineView {
  item: CartItem;
  part: PartView;
  /** The VIN car of the line (chat_vehicles), when known. */
  carLabel: string | null;
  /** Current price per unit (offer + markup); null = the offer is gone or out of stock. */
  unitPriceAmd: number | null;
}

/** Sum of the available lines at their current prices. */
export function cartTotal(lines: CartLineView[]): number {
  return lines.reduce((sum, l) => sum + (l.unitPriceAmd === null ? 0 : l.unitPriceAmd * l.item.qty), 0);
}

/**
 * The numbered lines and the total, shared by the cart and the checkout
 * summary. A line that is not available says so and is not in the total.
 */
export function cartBody(lines: CartLineView[], lang: Lang, max: number): string[] {
  const blocks = lines.map((l, i) => {
    const last =
      l.unitPriceAmd === null
        ? TEXTS.notAvailable[lang]
        : `${l.item.qty} × ${formatAmd(l.unitPriceAmd)} = ${formatAmd(l.unitPriceAmd * l.item.qty)}`;
    return lineBlock(i + 1, l.part, { label: l.carLabel, text: l.item.carText }, last, max);
  });
  return [...blocks, fill(TEXTS.cartTotal[lang], { total: formatAmd(cartTotal(lines)) })];
}

/** Callback data of the line number button, which does nothing. */
export const NOOP_DATA = 'c:n';

const KEYCAPS = ['0️⃣', '1️⃣', '2️⃣', '3️⃣', '4️⃣', '5️⃣', '6️⃣', '7️⃣', '8️⃣', '9️⃣'];

/** 3 -> "3️⃣", 12 -> "1️⃣2️⃣". */
function keycap(n: number): string {
  return [...String(n)].map((d) => KEYCAPS[Number(d)]).join('');
}

/** `prefix` (a notice) goes above the cart, inside the length budget. */
export function cartMessage(
  lines: CartLineView[],
  lang: Lang,
  prefix: string | null = null,
): { text: string; markup: InlineKeyboard | undefined } {
  const above = prefix ? `${prefix}\n\n` : '';
  if (lines.length === 0) return { text: `${above}${TEXTS.cartEmpty[lang]}`, markup: undefined };
  const text = fitText((max) => `${above}${[TEXTS.cartTitle[lang], ...cartBody(lines, lang, max)].join('\n')}`);
  const kb = new InlineKeyboard();
  lines.forEach((l, i) => {
    const data = (op: 'p' | 'm' | 'x') => `c:${lang}:${l.item.id}:${op}`;
    const label = `${keycap(i + 1)} · ${l.unitPriceAmd === null ? TEXTS.notAvailable[lang] : `${l.item.qty} ${TEXTS.pieces[lang]}`}`;
    if (i > 0) kb.row();
    // An unavailable line can only be removed.
    if (l.unitPriceAmd === null) {
      kb.text(label, NOOP_DATA).text('🗑', data('x'));
    } else {
      kb.text('➖', data('m')).text(label, NOOP_DATA).text('➕', data('p')).text('🗑', data('x'));
    }
  });
  if (lines.some((l) => l.unitPriceAmd !== null)) kb.row().text(TEXTS.checkoutButton[lang], `c:${lang}:go`).success();
  return { text, markup: kb };
}

const LANGS: Lang[] = ['hy', 'ru', 'en'];

/** "🛒 Cart (3)"; no number for an empty cart. */
function cartKeyText(lang: Lang, count: number): string {
  return count > 0 ? `${TEXTS.cartTitle[lang]} (${count})` : TEXTS.cartTitle[lang];
}

/** The reply keyboard under the input field; `count` = lines in the cart. */
export function mainKeyboard(lang: Lang, count: number): Keyboard {
  return new Keyboard().text(cartKeyText(lang, count)).text(TEXTS.ordersButton[lang]).resized().persistent();
}

/**
 * Which reply keyboard button sent this text, and in which language, with any
 * count (the customer may press an old keyboard). Null for any other text.
 */
export function mainButton(text: string): { button: 'cart' | 'orders'; lang: Lang } | null {
  const t = text.trim();
  for (const lang of LANGS) {
    const title = TEXTS.cartTitle[lang];
    if (t === title || (t.startsWith(`${title} (`) && /^\(\d+\)$/.test(t.slice(title.length + 1)))) return { button: 'cart', lang };
    if (t === TEXTS.ordersButton[lang]) return { button: 'orders', lang };
  }
  return null;
}
