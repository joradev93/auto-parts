// The order flow: customer steps, sending the order to the dealer and Jora,
// the dealer's answer, reminders and chat linking. Telegram is reached only
// through `Sender`, so this is tested with a fake one.
import { timingSafeEqual } from 'node:crypto';
import { formatCard } from '../bot/format.ts';
import type { Lang } from '../bot/texts.ts';
import { searchByCode, type Queryable } from '../search/search-by-code.ts';
import { applyInput, type Draft, type FlowInput, type FlowStep } from './flow.ts';
import {
  ORDER_TEXTS,
  REMOVE_KEYBOARD,
  STAFF_TEXTS,
  adminOrderText,
  cardMarkup,
  dealerAnswerMarkup,
  dealerOrderText,
  fill,
  isCancelText,
  promptMessage,
  summaryKey,
  type CustomerAction,
  type Markup,
} from './messages.ts';
import * as store from './order-store.ts';
import type { Order, OrderStatus } from './order-store.ts';

export const MAX_SENT_ORDERS_PER_DAY = 10;
const DAY_MS = 24 * 60 * 60_000;

export interface Sender {
  /** Sends a message; throws on a Telegram error. */
  send(chatId: number, text: string, markup?: Markup): Promise<void>;
}

export interface ChatInfo {
  chatId: number;
  lang: Lang; // used only when there is no order yet
  name: string | null;
  username: string | null;
}

export type MessageInput = { kind: 'text'; text: string } | { kind: 'contact'; phone: string } | { kind: 'nonText' };

export interface OrderServiceDeps {
  db: Queryable;
  tx: <T>(fn: (db: Queryable) => Promise<T>) => Promise<T>;
  sender: Sender;
  now: () => Date;
  defaultMarkupPercent: number;
  adminLinkSecret: string | null;
}

export interface OrderService {
  startOrder(chat: ChatInfo, offerId: number, lang: Lang): Promise<void>;
  /** False when the message is not for the order flow (no active draft). */
  handleMessage(chat: ChatInfo, input: MessageInput): Promise<boolean>;
  /**
   * Returns the text for the callback answer, if any. `key` comes with Confirm:
   * the summaryKey of the summary whose button was pressed.
   */
  handleButton(chat: ChatInfo, orderId: number, a: CustomerAction, key?: string): Promise<string | undefined>;
  answer(byChatId: number, orderId: number, answer: 'accepted' | 'rejected'): Promise<{ callbackText: string; pressedSuffix?: string }>;
  cancelDrafts(chatId: number): Promise<void>;
  /** Reply text when the /start payload links an admin or dealer chat, else null. */
  linkFromStart(chatId: number, payload: string): Promise<string | null>;
  sendReminders(): Promise<void>;
}

const BUTTON_INPUT: Partial<Record<CustomerAction, FlowInput>> = {
  q1: { kind: 'qtyButton', qty: 1 },
  q2: { kind: 'qtyButton', qty: 2 },
  q4: { kind: 'qtyButton', qty: 4 },
  qo: { kind: 'qtyOther' },
  ed: { kind: 'edit' },
  eq: { kind: 'editField', field: 'qty' },
  ep: { kind: 'editField', field: 'phone' },
  ea: { kind: 'editField', field: 'address' },
  bk: { kind: 'back' },
};

const asDraft = (o: Order): Draft => ({ status: o.status as Draft['status'], qty: o.qty, phone: o.phone, address: o.address });

function alreadyText(status: OrderStatus | undefined): string {
  if (status === 'accepted') return STAFF_TEXTS.alreadyAccepted;
  if (status === 'rejected') return STAFF_TEXTS.alreadyRejected;
  return STAFF_TEXTS.notActive;
}

function secretMatches(given: string, expected: string): boolean {
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export function createOrderService(deps: OrderServiceDeps): OrderService {
  const { db, tx, sender, now, defaultMarkupPercent } = deps;

  /** Sends and logs a failure instead of throwing; true if sent. */
  async function trySend(chatId: number, text: string, markup?: Markup): Promise<boolean> {
    try {
      await sender.send(chatId, text, markup);
      return true;
    } catch (err) {
      console.error(`Failed to send an order message to chat ${chatId}:`, err);
      return false;
    }
  }

  async function sendAlternatives(chatId: number, lang: Lang, codeNorm: string, excludeOfferId: number): Promise<void> {
    const offers = (await searchByCode(db, codeNorm, defaultMarkupPercent)).filter((r) => r.offerId !== excludeOfferId);
    if (offers.length === 0) {
      await sender.send(chatId, ORDER_TEXTS.noAlternatives[lang]);
      return;
    }
    for (const r of offers) await sender.send(chatId, formatCard(r, lang), cardMarkup(r.offerId, lang));
  }

  async function soldOut(chatId: number, lang: Lang, offerId: number, codeNorm: string | null): Promise<void> {
    await sender.send(chatId, ORDER_TEXTS.soldOut[lang], REMOVE_KEYBOARD);
    if (codeNorm) await sendAlternatives(chatId, lang, codeNorm, offerId);
  }

  async function cancelDraft(o: Order): Promise<void> {
    await store.updateDraft(db, o.id, { status: 'cancelled' }, now());
    await sender.send(o.chatId, ORDER_TEXTS.cancelled[o.lang], REMOVE_KEYBOARD);
  }

  /** The draft's offer as it is now; if it is gone, the draft ends with alternatives. */
  async function liveOffer(o: Order): Promise<store.OfferSnapshot | null> {
    const offer = await store.getOfferForOrder(db, o.offerId, defaultMarkupPercent);
    if (!offer) {
      await store.updateDraft(db, o.id, { status: 'cancelled' }, now());
      await soldOut(o.chatId, o.lang, o.offerId, o.codeNorm);
    }
    return offer;
  }

  async function applyStep(o: Order, step: FlowStep): Promise<void> {
    await store.updateDraft(db, o.id, step.draft, now());
    const updated: Order = { ...o, ...step.draft };
    if (step.phoneAccepted) {
      await sender.send(o.chatId, fill(ORDER_TEXTS.phoneSaved[o.lang], { phone: updated.phone ?? '' }), REMOVE_KEYBOARD);
    }
    const msg = promptMessage(step.prompt, updated);
    await sender.send(o.chatId, msg.text, msg.markup);
  }

  async function notifyNewOrder(o: Order): Promise<void> {
    const dealer = await store.getDealer(db, o.dealerId);
    let delivery: 'notified' | 'not_connected' | 'failed' = 'not_connected';
    if (dealer.chatId !== null) {
      delivery = (await trySend(dealer.chatId, dealerOrderText(o), dealerAnswerMarkup(o.id))) ? 'notified' : 'failed';
    }
    const admins = await store.listAdminChats(db);
    if (admins.length === 0) console.warn(`Order ${o.id}: no admin chat is connected (use the admin link).`);
    for (const admin of admins) await trySend(admin, adminOrderText(o, dealer.code, delivery), dealerAnswerMarkup(o.id));
  }

  async function confirm(o: Order, chat: ChatInfo, key: string | undefined): Promise<string | undefined> {
    if (o.status !== 'confirm' || o.qty === null || o.phone === null || o.address === null) {
      return ORDER_TEXTS.stale[o.lang];
    }
    // The pressed summary must show what the draft holds now.
    if (key !== summaryKey(o)) return ORDER_TEXTS.oldSummary[o.lang];
    const offer = await liveOffer(o);
    if (!offer) return undefined;

    if (offer.stockQty < o.qty) {
      const step: FlowStep = { draft: { ...asDraft(o), status: 'qty', qty: null }, prompt: 'qtyTooMany', phoneAccepted: false };
      await applyStep(o, step);
      return undefined;
    }

    if (
      offer.customerPriceAmd !== o.customerPriceAmd ||
      offer.dealerPriceAmd !== o.dealerPriceAmd ||
      offer.markupPercent !== o.markupPercent
    ) {
      // The customer always confirms the price they will pay.
      const prices = {
        dealerPriceAmd: offer.dealerPriceAmd,
        markupPercent: offer.markupPercent,
        customerPriceAmd: offer.customerPriceAmd,
      };
      await store.updateDraft(db, o.id, prices, now());
      const msg = promptMessage('summary', { ...o, ...prices });
      await sender.send(o.chatId, `${ORDER_TEXTS.priceChanged[o.lang]}\n\n${msg.text}`, msg.markup);
      return undefined;
    }

    const t = now();
    const { phone, address } = o;
    await tx(async (q) => {
      await store.markSent(q, o.id, { name: chat.name, username: chat.username }, t);
      await store.saveCustomer(q, o.chatId, phone, address, t);
    });
    const sentOrder = await store.getOrder(db, o.id);
    if (!sentOrder) throw new Error(`Order ${o.id} vanished after sending`);
    await trySend(o.chatId, fill(ORDER_TEXTS.received[o.lang], { n: o.id }), REMOVE_KEYBOARD);
    await notifyNewOrder(sentOrder);
    return undefined;
  }

  return {
    async startOrder(chat, offerId, lang) {
      const t = now();
      if ((await store.countSentSince(db, chat.chatId, new Date(t.getTime() - DAY_MS))) >= MAX_SENT_ORDERS_PER_DAY) {
        await sender.send(chat.chatId, ORDER_TEXTS.dailyLimit[lang]);
        return;
      }
      const offer = await store.getOfferForOrder(db, offerId, defaultMarkupPercent);
      if (!offer) {
        await soldOut(chat.chatId, lang, offerId, await store.getOfferCodeNorm(db, offerId));
        return;
      }
      const saved = await store.getCustomer(db, chat.chatId);
      const draft = await store.createDraft(db, chat.chatId, lang, offer, saved, t);
      const msg = promptMessage('askQty', draft);
      await sender.send(chat.chatId, msg.text, msg.markup);
    },

    async handleMessage(chat, input) {
      const draft = await store.getActiveDraft(db, chat.chatId, now());
      const isCancel = input.kind === 'text' && isCancelText(input.text);
      if (!draft) {
        // A leftover contact keyboard from a draft that has ended.
        if (input.kind === 'contact' || isCancel) {
          await sender.send(chat.chatId, ORDER_TEXTS.stale[chat.lang], REMOVE_KEYBOARD);
          return true;
        }
        return false;
      }
      if (isCancel) {
        await cancelDraft(draft);
        return true;
      }
      const offer = await liveOffer(draft);
      if (!offer) return true;
      const flowInput: FlowInput = input.kind === 'text' ? { kind: 'text', text: input.text } : input;
      const step = applyInput(asDraft(draft), flowInput, offer.stockQty);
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

      const input = BUTTON_INPUT[a];
      if (!input) return ORDER_TEXTS.stale[draft.lang];
      const offer = await liveOffer(draft);
      if (!offer) return undefined;
      const step = applyInput(asDraft(draft), input, offer.stockQty);
      if (!step) return ORDER_TEXTS.stale[draft.lang];
      await applyStep(draft, step);
      return undefined;
    },

    async answer(byChatId, orderId, answer) {
      const order = await store.getOrder(db, orderId);
      if (!order) return { callbackText: STAFF_TEXTS.notActive };
      const admins = await store.listAdminChats(db);
      const isAdmin = admins.includes(byChatId);
      const dealer = await store.getDealer(db, order.dealerId);
      if (!isAdmin && dealer.chatId !== byChatId) return { callbackText: STAFF_TEXTS.noAccess };
      if (order.status !== 'sent') return { callbackText: alreadyText(order.status) };

      const changed = await tx((q) => store.answerOrder(q, orderId, answer, byChatId, now()));
      if (!changed) return { callbackText: alreadyText((await store.getOrder(db, orderId))?.status) };

      if (answer === 'accepted') {
        await trySend(order.chatId, fill(ORDER_TEXTS.accepted[order.lang], { n: order.id }));
      } else if (await trySend(order.chatId, fill(ORDER_TEXTS.rejected[order.lang], { n: order.id }))) {
        await sendAlternatives(order.chatId, order.lang, order.codeNorm, order.offerId).catch((err) =>
          console.error(`Failed to send alternatives for order ${order.id}:`, err),
        );
      }
      if (!isAdmin) {
        const note = fill(answer === 'accepted' ? STAFF_TEXTS.dealerAccepted : STAFF_TEXTS.dealerRejected, { n: order.id });
        for (const admin of admins) await trySend(admin, note);
      }
      const suffix = answer === 'accepted' ? STAFF_TEXTS.acceptedSuffix : STAFF_TEXTS.rejectedSuffix;
      return { callbackText: suffix, pressedSuffix: suffix };
    },

    async cancelDrafts(chatId) {
      await store.cancelDrafts(db, chatId, now());
    },

    async linkFromStart(chatId, payload) {
      if (payload.startsWith('admin_')) {
        const secret = deps.adminLinkSecret;
        if (!secret || !secretMatches(payload.slice('admin_'.length), secret)) return null;
        await store.addAdmin(db, chatId, now());
        return STAFF_TEXTS.adminLinked;
      }
      if (payload.startsWith('dealer_')) {
        const token = payload.slice('dealer_'.length);
        if (!/^[A-Za-z0-9]{1,32}$/.test(token)) return null;
        const dealer = await store.linkDealerByToken(db, token, chatId);
        return dealer ? fill(STAFF_TEXTS.dealerLinked, { name: dealer.name }) : null;
      }
      return null;
    },

    async sendReminders() {
      const due = await store.dueReminders(db, now());
      if (due.length === 0) return;
      const admins = await store.listAdminChats(db);
      // Keep the reminders until someone can receive them.
      if (admins.length === 0) return;
      for (const o of due) {
        for (const admin of admins) await trySend(admin, fill(STAFF_TEXTS.reminder, { n: o.id }), dealerAnswerMarkup(o.id));
        await store.markReminded(db, o.id, now());
      }
    },
  };
}
