// Checkout of the cart: "Оформить" -> phone (if unknown) -> address (if
// unknown) -> summary -> Confirm places the order. The step logic is flow.ts;
// this module adds the database, the cart and Telegram (through `Sender`, so
// it is tested with a fake one).
//
// The draft keeps a copy of what its summary showed (summary_shown); the
// Confirm button carries summaryKey over that copy. So Confirm can tell an old
// summary (the key does not match, or the customer changed the cart since)
// from a price or stock change since the summary (the key matches, the offers
// do not). In the second case the cart is fixed and a new summary is shown;
// nothing is placed until the customer confirms what they see.
import { formatAmd } from '../bot/format.ts';
import { TEXTS, type Lang } from '../bot/texts.ts';
import * as cartStore from '../cart/cart-store.ts';
import { cartMessage, type CartLineView } from '../cart/messages.ts';
import type { CartService } from '../cart/service.ts';
import type { Queryable } from '../search/search-by-code.ts';
import { applyInput, promptFor, type Draft, type FlowInput, type FlowStep } from './flow.ts';
import {
  ORDER_TEXTS,
  fill,
  isCancelText,
  promptMessage,
  shownLines,
  summaryKey,
  withSupport,
  type CheckoutAction,
  type Markup,
} from './messages.ts';
import * as store from './order-store.ts';
import type { NewLine, OfferSnapshot, OrderHeader } from './order-store.ts';
import type { ChatInfo, MessageInput, OrderServiceDeps, PlacedNotifier } from './types.ts';

export const MAX_PLACED_ORDERS_PER_DAY = 10;
const DAY_MS = 24 * 60 * 60_000;

export interface Checkout {
  /** "Оформить" (`c:<lang>:go`). Returns the callback toast, if any. */
  start(chat: ChatInfo, lang: Lang): Promise<string | undefined>;
  /** False when the message is not for checkout (no active draft). */
  handleMessage(chat: ChatInfo, input: MessageInput): Promise<boolean>;
  /**
   * A draft button. `a` is a CheckoutAction; any other action (the old
   * single-order buttons q1 q2 q4 qo eq) gets the "stale" toast. `key` comes
   * with Confirm: the summaryKey of the summary whose button was pressed.
   * Returns the callback toast, if any.
   */
  handleButton(chat: ChatInfo, orderId: number, a: CheckoutAction | (string & {}), key?: string): Promise<string | undefined>;
  /** /start: ends the chat's draft; the cart is kept. */
  cancelDrafts(chatId: number): Promise<void>;
}

// A Map, not an object: the action comes from callback data ("toString" must not match).
const BUTTON_INPUT = new Map<string, FlowInput>([
  ['ed', { kind: 'edit' }],
  ['ep', { kind: 'editField', field: 'phone' }],
  ['ea', { kind: 'editField', field: 'address' }],
  ['bk', { kind: 'back' }],
]);

const asDraft = (o: OrderHeader): Draft => ({ status: o.status as Draft['status'], phone: o.phone, address: o.address });

/** What Confirm did inside its transaction; messages are sent after it. */
type ConfirmOutcome =
  | { kind: 'placed'; totalAmd: number }
  | { kind: 'cartChanged' } // the customer changed the cart after the summary
  | { kind: 'offersChanged' } // a price or the stock changed; the cart was fixed
  | { kind: 'limit' }
  | { kind: 'stale' };

export function createCheckout(deps: OrderServiceDeps, cart: CartService, staff: PlacedNotifier): Checkout {
  const { db, tx, sender, now, defaultMarkupPercent, supportPhone } = deps;

  /** Sends and logs a failure instead of throwing; true if sent. */
  async function trySend(chatId: number, text: string, markup?: Markup): Promise<boolean> {
    try {
      await sender.send(chatId, text, markup);
      return true;
    } catch (err) {
      console.error(`Failed to send a checkout message to chat ${chatId}:`, err);
      return false;
    }
  }

  async function overDailyLimit(q: Queryable, chatId: number): Promise<boolean> {
    const since = new Date(now().getTime() - DAY_MS);
    return (await store.countPlacedSince(q, chatId, since)) >= MAX_PLACED_ORDERS_PER_DAY;
  }

  async function cancelDraft(o: OrderHeader): Promise<void> {
    await store.cancelDrafts(db, o.chatId, now());
    await sender.send(o.chatId, ORDER_TEXTS.cancelled[o.lang], await cart.keyboard(o.chatId, o.lang));
  }

  /**
   * Sends the summary of the cart as it is now and stores what it shows.
   * `prefix` goes above it. With no available line left the draft ends and
   * the cart itself is shown (its unavailable lines can only be removed).
   */
  async function sendSummary(o: OrderHeader, prefix: string | null, lines?: CartLineView[]): Promise<void> {
    const current = lines ?? (await cart.lines(o.chatId, o.lang));
    const shown = shownLines(current);
    if (shown.length === 0) {
      await store.cancelDrafts(db, o.chatId, now());
      const msg = cartMessage(current, o.lang, prefix);
      await sender.send(o.chatId, msg.text, msg.markup);
      return;
    }
    await store.updateDraft(db, o.id, { summaryShown: shown }, now());
    const msg = promptMessage('summary', { ...o, summaryShown: shown }, current, prefix);
    await sender.send(o.chatId, msg.text, msg.markup);
  }

  async function applyStep(o: OrderHeader, step: FlowStep): Promise<void> {
    await store.updateDraft(db, o.id, step.draft, now());
    const updated: OrderHeader = { ...o, ...step.draft };
    if (step.phoneAccepted) {
      await sender.send(o.chatId, fill(ORDER_TEXTS.phoneSaved[o.lang], { phone: updated.phone ?? '' }), await cart.keyboard(o.chatId, o.lang));
    }
    if (step.prompt === 'summary') {
      await sendSummary(updated, null);
      return;
    }
    const msg = promptMessage(step.prompt, updated, []);
    await sender.send(o.chatId, msg.text, msg.markup);
  }

  /**
   * Inside the Confirm transaction: re-reads the cart and every shown offer.
   * Places the order only when the cart and the offers are exactly what the
   * summary showed and every line is in stock; otherwise fixes the cart (qty
   * lowered to the stock; a gone offer stays in the cart as unavailable).
   */
  async function placeOrFix(q: Queryable, o: OrderHeader, chat: ChatInfo, shown: store.ShownLine[]): Promise<ConfirmOutcome> {
    const t = now();
    if (await overDailyLimit(q, o.chatId)) return { kind: 'limit' };

    const items = await cartStore.listCart(q, o.chatId, t);
    const byId = new Map(items.map((i) => [i.id, i]));
    for (const s of shown) {
      const item = byId.get(s.cartItemId);
      if (!item || item.offerId !== s.offerId || item.qty !== s.qty) return { kind: 'cartChanged' };
    }
    const offers = new Map<number, OfferSnapshot | null>();
    const offerOf = async (offerId: number) => {
      if (!offers.has(offerId)) offers.set(offerId, await store.getOfferForOrder(q, offerId, defaultMarkupPercent));
      return offers.get(offerId)!;
    };
    // A line not in the summary that can be ordered now was added (or came back) since.
    const shownIds = new Set(shown.map((s) => s.cartItemId));
    for (const item of items) {
      if (!shownIds.has(item.id) && (await offerOf(item.offerId))) return { kind: 'cartChanged' };
    }

    let changed = false;
    // Stock left per offer: lines of one offer (two cars) share its stock, in cart order.
    const left = new Map<number, number>();
    const lines: NewLine[] = [];
    for (const s of shown) {
      const offer = await offerOf(s.offerId);
      if (!offer) {
        changed = true; // stays in the cart, drawn as unavailable
        continue;
      }
      if (offer.customerPriceAmd !== s.customerPriceAmd) changed = true;
      const free = left.get(s.offerId) ?? offer.stockQty;
      const qty = Math.min(s.qty, free);
      left.set(s.offerId, free - qty);
      if (qty < s.qty) {
        changed = true;
        if (qty === 0) await cartStore.deleteCartItem(q, o.chatId, s.cartItemId);
        else await cartStore.setCartQty(q, o.chatId, s.cartItemId, qty, t);
      }
      const { searchLogId, searchedCode, matchKind, customerTitle, chatVehicleId, carText } = byId.get(s.cartItemId)!;
      lines.push({ offer, qty, search: { searchLogId, searchedCode, matchKind, customerTitle, chatVehicleId, carText } });
    }
    if (changed || lines.length === 0) return { kind: 'offersChanged' };

    if (!(await store.placeOrder(q, o.id, lines, { name: chat.name, username: chat.username }, t))) return { kind: 'stale' };
    await store.saveCustomer(q, o.chatId, o.phone!, o.address!, t);
    await cartStore.clearCart(q, o.chatId);
    return { kind: 'placed', totalAmd: lines.reduce((sum, l) => sum + l.offer.customerPriceAmd * l.qty, 0) };
  }

  async function confirm(o: OrderHeader, chat: ChatInfo, key: string | undefined): Promise<string | undefined> {
    const shown = o.summaryShown;
    if (o.status !== 'confirm' || o.phone === null || o.address === null || shown === null || shown.length === 0) {
      return ORDER_TEXTS.stale[o.lang];
    }
    // The pressed summary must be the last one shown.
    if (key !== summaryKey(o, shown)) return ORDER_TEXTS.oldSummary[o.lang];

    const outcome = await tx((q) => placeOrFix(q, o, chat, shown));
    switch (outcome.kind) {
      case 'limit':
        return ORDER_TEXTS.dailyLimit[o.lang];
      case 'stale':
        return ORDER_TEXTS.stale[o.lang];
      case 'cartChanged':
        // The last summary no longer shows the cart: show one that does.
        await sendSummary(o, null);
        return ORDER_TEXTS.oldSummary[o.lang];
      case 'offersChanged':
        await sendSummary(o, ORDER_TEXTS.priceOrStockChanged[o.lang]);
        return undefined;
      case 'placed': {
        const text = fill(ORDER_TEXTS.orderPlaced[o.lang], { n: o.id, total: formatAmd(outcome.totalAmd) });
        // The order is placed: nothing here may stop the staff notice below.
        const keyboard = await cart.keyboard(o.chatId, o.lang).catch(() => undefined);
        await trySend(o.chatId, withSupport(text, o.lang, supportPhone), keyboard);
        await staff.notifyPlaced(o.id).catch((err) => console.error(`Failed to notify the staff of order ${o.id}:`, err));
        return undefined;
      }
    }
  }

  return {
    async start(chat, lang) {
      const { chatId } = chat;
      if (await overDailyLimit(db, chatId)) return ORDER_TEXTS.dailyLimit[lang];
      const lines = await cart.lines(chatId, lang);
      if (lines.length === 0) return TEXTS.cartEmpty[lang];
      if (shownLines(lines).length === 0) return TEXTS.noMoreStock[lang];

      const draft = await store.createCheckoutDraft(db, chatId, lang, await store.getCustomer(db, chatId), now());
      const prompt = promptFor(draft.status as Draft['status']);
      if (prompt === 'summary') {
        await sendSummary(draft, null, lines);
      } else {
        const msg = promptMessage(prompt, draft, lines);
        await sender.send(chatId, msg.text, msg.markup);
      }
      return undefined;
    },

    async handleMessage(chat, input) {
      const draft = await store.getActiveDraft(db, chat.chatId, now());
      const isCancel = input.kind === 'text' && isCancelText(input.text);
      if (!draft) {
        // A leftover contact keyboard from a draft that has ended.
        if (input.kind === 'contact' || isCancel) {
          await sender.send(chat.chatId, ORDER_TEXTS.stale[chat.lang], await cart.keyboard(chat.chatId, chat.lang));
          return true;
        }
        return false;
      }
      if (isCancel) {
        await cancelDraft(draft);
        return true;
      }
      // At the summary a text (a new part code, a VIN, a question) is not an answer: it goes on to search.
      if (draft.status === 'confirm' && (input.kind === 'text' || input.kind === 'nonText')) return false;
      const flowInput: FlowInput = input.kind === 'text' ? { kind: 'text', text: input.text } : input;
      const step = applyInput(asDraft(draft), flowInput);
      // Messages always fit the current step (wrong input repeats the question).
      if (step) await applyStep(draft, step);
      return true;
    },

    async handleButton(chat, orderId, a, key) {
      const draft = await store.getActiveDraft(db, chat.chatId, now());
      if (!draft || draft.id !== orderId) return ORDER_TEXTS.stale[draft?.lang ?? chat.lang];
      if (a === 'x') {
        await cancelDraft(draft);
        return undefined;
      }
      if (a === 'ok') return confirm(draft, chat, key);
      const input = BUTTON_INPUT.get(a);
      if (!input) return ORDER_TEXTS.stale[draft.lang];
      const step = applyInput(asDraft(draft), input);
      if (!step) return ORDER_TEXTS.stale[draft.lang];
      await applyStep(draft, step);
      return undefined;
    },

    async cancelDrafts(chatId) {
      await store.cancelDrafts(db, chatId, now());
    },
  };
}
