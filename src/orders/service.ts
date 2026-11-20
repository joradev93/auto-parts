// The order flow: customer steps, sending the order to the dealer and Jora,
// the dealer's answer, reminders and chat linking. Telegram is reached only
// through `Sender`, so this is tested with a fake one.
import { timingSafeEqual } from 'node:crypto';
import { cardTitle } from '../bot/format.ts';
import type { Lang } from '../bot/texts.ts';
import { searchByCode, type CodeSearchResult, type Queryable } from '../search/search-by-code.ts';
import { applyInput, type Draft, type FlowInput, type FlowStep } from './flow.ts';
import {
  ORDER_TEXTS,
  REMOVE_KEYBOARD,
  STAFF_TEXTS,
  adminOrderText,
  dealerAnswerMarkup,
  dealerOrderText,
  staffMarkup,
  fill,
  isCancelText,
  promptMessage,
  summaryKey,
  type CustomerAction,
  type Markup,
  type AdminCar,
} from './messages.ts';
import * as store from './order-store.ts';
import { carLabel } from '../vin/car-note.ts';
import { getChatVehicleById, getPattern, savePattern } from '../vin/vin-store.ts';
import { canonicalMake } from '../search/search-by-vehicle.ts';
import { modelFamilies } from '../search/model-family.ts';
import type { InlineKeyboard } from 'grammy';
import type { Order, OrderStatus } from './order-store.ts';

export const MAX_SENT_ORDERS_PER_DAY = 10;
const DAY_MS = 24 * 60 * 60_000;

export interface Sender {
  /** Sends a message; throws on a Telegram error. */
  send(chatId: number, text: string, markup?: Markup): Promise<void>;
  /** Sends a search result card (photo or text) with its "Order" button. */
  sendCard(chatId: number, r: CodeSearchResult, lang: Lang, searchLogId: number | null): Promise<void>;
}

/**
 * How to look for other offers: the code (and brand) the customer searched;
 * 'vehicle' for a search by car (it cannot be re-run from the log text, so
 * the customer is asked for the VIN or the code instead).
 */
type AlternativesQuery = { code: string; brand: string | null; searchLogId: number | null } | 'vehicle';

const VIN_WINDOW_MS = 30 * 24 * 60 * 60_000;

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
  /** `searchLogId`: the search the pressed card came from (null for old cards). */
  startOrder(chat: ChatInfo, offerId: number, lang: Lang, searchLogId: number | null): Promise<void>;
  /** False when the message is not for the order flow (no active draft). */
  handleMessage(chat: ChatInfo, input: MessageInput): Promise<boolean>;
  /**
   * Returns the text for the callback answer, if any. `key` comes with Confirm:
   * the summaryKey of the summary whose button was pressed.
   */
  handleButton(chat: ChatInfo, orderId: number, a: CustomerAction, key?: string): Promise<string | undefined>;
  /** `markup`: the buttons left on the pressed message (an admin's "car is right"). */
  answer(
    byChatId: number,
    orderId: number,
    answer: 'accepted' | 'rejected',
  ): Promise<{ callbackText: string; pressedSuffix?: string; markup?: InlineKeyboard }>;
  /** Admin "✅ Машина верная": the order's VIN car becomes the pattern's car (source admin). */
  confirmCar(byChatId: number, orderId: number): Promise<{ callbackText: string; markup?: InlineKeyboard }>;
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

  async function sendAlternatives(chatId: number, lang: Lang, q: AlternativesQuery, excludeOfferId: number): Promise<void> {
    if (q === 'vehicle') {
      await sender.send(chatId, ORDER_TEXTS.vehicleNoAlternatives[lang]);
      return;
    }
    // Without a search of this chat, an analog card could not be tied to the
    // customer's code later: show exact matches only.
    const offers = (await searchByCode(db, q.code, defaultMarkupPercent, q.brand)).filter(
      (r) => r.offerId !== excludeOfferId && (q.searchLogId !== null || r.match === 'exact'),
    );
    if (offers.length === 0) {
      await sender.send(chatId, ORDER_TEXTS.noAlternatives[lang]);
      return;
    }
    for (const r of offers) await sender.sendCard(chatId, r, lang, q.searchLogId);
  }

  async function soldOut(chatId: number, lang: Lang, offerId: number, q: AlternativesQuery | null): Promise<void> {
    await sender.send(chatId, ORDER_TEXTS.soldOut[lang], REMOVE_KEYBOARD);
    if (q) await sendAlternatives(chatId, lang, q, offerId);
  }

  /** The customer's own search of this chat, or null (old card, unknown id, another chat). */
  async function ownSearch(chatId: number, searchLogId: number | null) {
    if (searchLogId === null) return null;
    const log = await store.getSearchLog(db, searchLogId);
    return log && log.chatId === chatId ? { ...log, searchLogId } : null;
  }

  /** Alternatives from the customer's own search, else from the dealer article (exact only). */
  function alternativesFrom(log: Awaited<ReturnType<typeof ownSearch>>, codeNorm: string | null): AlternativesQuery | null {
    if (log?.source === 'vehicle') return 'vehicle';
    if (log) return { code: log.query, brand: log.brand, searchLogId: log.searchLogId };
    return codeNorm ? { code: codeNorm, brand: null, searchLogId: null } : null;
  }

  /** Alternatives for an order: the code the customer searched, else the dealer article. */
  async function orderAlternatives(o: Order): Promise<AlternativesQuery | null> {
    return alternativesFrom(await ownSearch(o.chatId, o.searchLogId), o.codeNorm);
  }

  function pickName(names: { hy: string | null; ru: string | null; en: string | null }, lang: Lang): string | null {
    return names[lang] ?? names.ru ?? names.en;
  }

  /**
   * How the pressed card matched the customer's search: the same search run
   * again, this offer picked out. Not found (or no search) -> exact.
   */
  async function draftSearch(chatId: number, lang: Lang, offerId: number, searchLogId: number | null): Promise<store.DraftSearch | null> {
    const log = await ownSearch(chatId, searchLogId);
    if (!log) return null;
    if (log.source === 'vehicle') {
      // Found by car: the customer wrote no code; the log text says which car.
      const productId = await store.getOfferProductId(db, offerId);
      return {
        searchLogId: log.searchLogId,
        searchedCode: log.query.trim(),
        matchKind: 'vehicle',
        chatVehicleId: log.chatVehicleId,
        customerTitle: productId === null ? null : pickName(await store.getProductNames(db, productId), lang),
      };
    }
    const r = (await searchByCode(db, log.query, defaultMarkupPercent, log.brand)).find((x) => x.offerId === offerId);
    if (!r) return null;
    return {
      searchLogId: log.searchLogId,
      searchedCode: r.match === 'exact' ? log.query.trim() : r.displayCode,
      matchKind: r.match,
      // Exact: our name, else the dealer description (the customer searched this article).
      customerTitle: cardTitle(r, lang),
    };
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
      await soldOut(o.chatId, o.lang, o.offerId, await orderAlternatives(o));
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

  /** The order's VIN car for Jora's message, or null. */
  async function adminCar(o: Order): Promise<AdminCar | null> {
    if (o.chatVehicleId === null) return null;
    const v = await getChatVehicleById(db, o.chatVehicleId);
    return v ? { label: carLabel(v), source: v.source, rejected: v.rejected } : null;
  }

  /** True when the order's VIN car is only the customer's word and no stronger source knows the pattern. */
  async function needsCarConfirm(o: Order): Promise<boolean> {
    if (o.chatVehicleId === null) return false;
    const v = await getChatVehicleById(db, o.chatVehicleId);
    if (!v || (v.source !== 'customer' && v.source !== 'local') || !v.make || !v.model) return false;
    const p = await getPattern(db, v.pattern);
    return !p || p.source === 'vpic_none';
  }

  /**
   * Rule C: a customer-named car is learned for its VIN pattern when another
   * sent order, from another chat and another phone, named the same car.
   */
  // Phones are compared by digits: "+37491…" and "37491…" are one customer.
  const digits = (phone: string) => phone.replace(/\D/g, '');

  async function learnFromCustomers(o: Order): Promise<void> {
    if (o.chatVehicleId === null) return;
    const v = await getChatVehicleById(db, o.chatVehicleId);
    if (!v || v.source !== 'customer' || !v.make || !v.model || v.year === null) return;
    const families = new Set(modelFamilies(v.model));
    const agrees = (await store.getPatternOrders(db, v.pattern)).some(
      (r) =>
        r.orderId !== o.id &&
        r.chatId !== o.chatId &&
        r.phone !== null &&
        digits(r.phone) !== digits(o.phone ?? '') &&
        r.source === 'customer' &&
        r.make !== null &&
        canonicalMake(r.make) === canonicalMake(v.make!) &&
        r.year === v.year &&
        r.model !== null &&
        modelFamilies(r.model).some((f) => families.has(f)),
    );
    if (agrees) await savePattern(db, v.pattern, v, 'customers', now());
  }

  async function notifyNewOrder(o: Order): Promise<void> {
    const dealer = await store.getDealer(db, o.dealerId);
    let delivery: 'notified' | 'not_connected' | 'failed' = 'not_connected';
    if (dealer.chatId !== null) {
      delivery = (await trySend(dealer.chatId, dealerOrderText(o), staffMarkup(o, false, false))) ? 'notified' : 'failed';
    }
    const admins = await store.listAdminChats(db);
    if (admins.length === 0) console.warn(`Order ${o.id}: no admin chat is connected (use the admin link).`);
    const vin = await store.getLatestVin(db, o.chatId, new Date(now().getTime() - VIN_WINDOW_MS));
    const car = await adminCar(o);
    const markup = staffMarkup(o, true, await needsCarConfirm(o));
    for (const admin of admins) await trySend(admin, adminOrderText(o, dealer.code, delivery, vin, car), markup);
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
    await learnFromCustomers(sentOrder).catch((err) => console.error(`Failed to learn the car of order ${o.id}:`, err));
    await notifyNewOrder(sentOrder);
    return undefined;
  }

  return {
    async startOrder(chat, offerId, lang, searchLogId) {
      const t = now();
      if ((await store.countSentSince(db, chat.chatId, new Date(t.getTime() - DAY_MS))) >= MAX_SENT_ORDERS_PER_DAY) {
        await sender.send(chat.chatId, ORDER_TEXTS.dailyLimit[lang]);
        return;
      }
      const offer = await store.getOfferForOrder(db, offerId, defaultMarkupPercent);
      if (!offer) {
        const q = alternativesFrom(await ownSearch(chat.chatId, searchLogId), await store.getOfferCodeNorm(db, offerId));
        await soldOut(chat.chatId, lang, offerId, q);
        return;
      }
      const saved = await store.getCustomer(db, chat.chatId);
      // Not confirmed by a search of this chat: the customer gets no dealer
      // article and no dealer description, only the enrichment name.
      const search = (await draftSearch(chat.chatId, lang, offerId, searchLogId)) ?? {
        searchLogId: null,
        searchedCode: null,
        matchKind: 'exact' as const,
        customerTitle: pickName(await store.getProductNames(db, offer.productId), lang),
      };
      const draft = await store.createDraft(db, chat.chatId, lang, offer, saved, t, search);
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
        await orderAlternatives(order)
          .then((q) => (q ? sendAlternatives(order.chatId, order.lang, q, order.offerId) : undefined))
          .catch((err) => console.error(`Failed to send alternatives for order ${order.id}:`, err));
      }
      if (!isAdmin) {
        const note = fill(answer === 'accepted' ? STAFF_TEXTS.dealerAccepted : STAFF_TEXTS.dealerRejected, { n: order.id });
        for (const admin of admins) await trySend(admin, note);
      }
      const suffix = answer === 'accepted' ? STAFF_TEXTS.acceptedSuffix : STAFF_TEXTS.rejectedSuffix;
      // An admin's message keeps its "car is right" button after the answer.
      const markup = isAdmin ? staffMarkup({ id: order.id, status: answer }, true, await needsCarConfirm(order)) : undefined;
      return { callbackText: suffix, pressedSuffix: suffix, ...(markup ? { markup } : {}) };
    },

    async confirmCar(byChatId, orderId) {
      const admins = await store.listAdminChats(db);
      if (!admins.includes(byChatId)) return { callbackText: STAFF_TEXTS.noAccess };
      const order = await store.getOrder(db, orderId);
      const v = order?.chatVehicleId ? await getChatVehicleById(db, order.chatVehicleId) : null;
      if (!order || !v) return { callbackText: STAFF_TEXTS.notActive };
      await savePattern(db, v.pattern, v, 'admin', now());
      const markup = staffMarkup(order, true, false);
      return { callbackText: STAFF_TEXTS.carConfirmed, ...(markup ? { markup } : {}) };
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
