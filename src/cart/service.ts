// The customer's cart: add from a search card, show, + / − / ✖ on a line,
// current prices for checkout, and "Repeat" of a placed order. Telegram is
// reached only through `Sender`, so this is tested with a fake one.
//
// One line per (chat, offer, car): this service keeps that unique (it looks
// the line up before it inserts). A line stays within 1..MAX_QTY, and all
// lines of one offer together stay within the offer's stock. Updates of one
// chat run one after another (the bot runs them in sequence per chat), so no
// transaction is needed here.
import type { InlineKeyboard, Keyboard } from 'grammy';
import { TEXTS, type Lang } from '../bot/texts.ts';
import { MAX_QTY } from '../orders/flow.ts';
import { ORDER_TEXTS, fill } from '../orders/messages.ts';
import { getOfferCodeNorm, getOfferForOrder, getOfferPart, getOrder } from '../orders/order-store.ts';
import type { ChatInfo, Sender } from '../orders/types.ts';
import { searchByCode, type Queryable } from '../search/search-by-code.ts';
import { carLabel } from '../vin/car-note.ts';
import { getChatVehicleById } from '../vin/vin-store.ts';
import * as store from './cart-store.ts';
import { lineSearch, ownSearch, type OwnSearch } from './line-search.ts';
import { cartMessage, mainKeyboard, type CartLineView } from './messages.ts';

export interface CartService {
  /**
   * Card button. Added: a message with the new line count and the reply
   * keyboard (a toast only if that message fails). `added` false: sold out
   * (the customer got alternatives) or a limit (see toast).
   */
  add(chat: ChatInfo, offerId: number, lang: Lang, searchLogId: number | null): Promise<{ added: boolean; toast?: string }>;
  /** Sends a new cart message (an empty cart carries the reply keyboard). */
  show(chat: ChatInfo, lang: Lang): Promise<void>;
  /**
   * A line button: the pressed message is redrawn with the returned text and
   * markup. A removed line also sends a message with the new line count.
   */
  press(
    chat: ChatInfo,
    lang: Lang,
    itemId: number,
    op: 'p' | 'm' | 'x',
  ): Promise<{ toast?: string; text: string; markup: InlineKeyboard | undefined }>;
  /** The cart with current prices (used by checkout). */
  lines(chatId: number, lang: Lang): Promise<CartLineView[]>;
  /** "Repeat": the order's lines back into the cart; returns the reply text. */
  repeat(chat: ChatInfo, lang: Lang, orderId: number): Promise<string>;
  /** The reply keyboard with the current line count. */
  keyboard(chatId: number, lang: Lang): Promise<Keyboard>;
}

export interface CartServiceDeps {
  db: Queryable;
  sender: Sender;
  now: () => Date;
  defaultMarkupPercent: number;
}

/**
 * How to look for other offers: the code (and brand) the customer searched;
 * 'vehicle' for a search by car (it cannot be re-run from the log text, so
 * the customer is asked for the VIN or the code instead).
 */
type AlternativesQuery = { code: string; brand: string | null; searchLogId: number | null } | 'vehicle';

/** Alternatives from the customer's own search, else from the dealer article (exact only). */
function alternativesFrom(log: OwnSearch | null, codeNorm: string | null): AlternativesQuery | null {
  if (log?.source === 'vehicle') return 'vehicle';
  if (log) return { code: log.query, brand: log.brand, searchLogId: log.searchLogId };
  return codeNorm ? { code: codeNorm, brand: null, searchLogId: null } : null;
}

export function createCartService(deps: CartServiceDeps): CartService {
  const { db, sender, now, defaultMarkupPercent } = deps;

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
    await sender.send(chatId, ORDER_TEXTS.soldOut[lang]);
    if (q) await sendAlternatives(chatId, lang, q, offerId);
  }

  /** How many more units of the offer this line may take (0: none). */
  async function room(chatId: number, offerId: number, stockQty: number, lineQty: number): Promise<number> {
    const inCart = await store.offerQtyInCart(db, chatId, offerId);
    return Math.max(0, Math.min(stockQty - inCart, MAX_QTY - lineQty));
  }

  async function lines(chatId: number): Promise<CartLineView[]> {
    const items = await store.listCart(db, chatId, now());
    const labels = new Map<number, string | null>();
    const out: CartLineView[] = [];
    for (const item of items) {
      const offer = await getOfferForOrder(db, item.offerId, defaultMarkupPercent);
      // A line no longer available is still drawn (with "not available").
      const part = offer ?? (await getOfferPart(db, item.offerId));
      if (!part) continue; // offers rows are never deleted (foreign key); kept for safety
      let label: string | null = null;
      if (item.chatVehicleId !== null) {
        if (!labels.has(item.chatVehicleId)) {
          const v = await getChatVehicleById(db, item.chatVehicleId);
          labels.set(item.chatVehicleId, v ? carLabel(v) : null);
        }
        label = labels.get(item.chatVehicleId) ?? null;
      }
      out.push({
        item,
        // What the customer sees comes from the line's own search, never from the offer alone.
        part: {
          brand: part.brand,
          codeRaw: part.codeRaw,
          title: part.title,
          matchKind: item.matchKind,
          searchLogId: item.searchLogId,
          searchedCode: item.searchedCode,
          customerTitle: item.customerTitle,
        },
        carLabel: label,
        unitPriceAmd: offer ? offer.customerPriceAmd : null,
      });
    }
    return out;
  }

  async function keyboard(chatId: number, lang: Lang): Promise<Keyboard> {
    return mainKeyboard(lang, (await store.listCart(db, chatId, now())).length);
  }

  /** The new line count with the reply keyboard; false if Telegram refused. */
  async function sendCount(chatId: number, lang: Lang, text: Record<Lang, string>): Promise<boolean> {
    const count = (await store.listCart(db, chatId, now())).length;
    try {
      await sender.send(chatId, fill(text[lang], { n: count }), mainKeyboard(lang, count));
      return true;
    } catch (err) {
      console.error(`Failed to send the cart count to chat ${chatId}:`, err);
      return false;
    }
  }

  return {
    keyboard,

    async add(chat, offerId, lang, searchLogId) {
      const { chatId } = chat;
      const t = now();
      const offer = await getOfferForOrder(db, offerId, defaultMarkupPercent);
      if (!offer) {
        const q = alternativesFrom(await ownSearch(db, chatId, searchLogId), await getOfferCodeNorm(db, offerId));
        await soldOut(chatId, lang, offerId, q);
        return { added: false };
      }
      const items = await store.listCart(db, chatId, t); // also drops expired lines
      const search = await lineSearch(db, chatId, lang, offerId, searchLogId, t, defaultMarkupPercent);
      const existing = await store.findCartItem(db, chatId, offerId, search.chatVehicleId, search.carText);
      if ((await room(chatId, offerId, offer.stockQty, existing?.qty ?? 0)) === 0) {
        return { added: false, toast: TEXTS.noMoreStock[lang] };
      }
      if (existing) {
        await store.setCartQty(db, chatId, existing.id, existing.qty + 1, t);
      } else {
        if (items.length >= store.CART_MAX_LINES) return { added: false, toast: TEXTS.cartFull[lang] };
        await store.insertCartItem(db, chatId, offerId, search, t);
      }
      if (await sendCount(chatId, lang, TEXTS.addedToCart)) return { added: true };
      return { added: true, toast: fill(TEXTS.addedToCart[lang], { n: (await store.listCart(db, chatId, t)).length }) };
    },

    async show(chat, lang) {
      const msg = cartMessage(await lines(chat.chatId), lang);
      await sender.send(chat.chatId, msg.text, msg.markup ?? mainKeyboard(lang, 0));
    },

    async press(chat, lang, itemId, op) {
      const { chatId } = chat;
      const t = now();
      // Only a line of this chat's current cart; anything else just redraws.
      const item = (await store.listCart(db, chatId, t)).find((i) => i.id === itemId);
      let toast: string | undefined;
      if (item) {
        if (op === 'x' || (op === 'm' && item.qty <= 1)) {
          await store.deleteCartItem(db, chatId, item.id);
          await sendCount(chatId, lang, TEXTS.removedFromCart);
        } else if (op === 'm') {
          await store.setCartQty(db, chatId, item.id, Math.min(item.qty - 1, MAX_QTY), t);
        } else {
          const offer = await getOfferForOrder(db, item.offerId, defaultMarkupPercent);
          if (offer && (await room(chatId, item.offerId, offer.stockQty, item.qty)) > 0) {
            await store.setCartQty(db, chatId, item.id, item.qty + 1, t);
          } else {
            toast = TEXTS.noMoreStock[lang];
          }
        }
      }
      const msg = cartMessage(await lines(chatId), lang);
      return toast ? { toast, ...msg } : msg;
    },

    async lines(chatId) {
      return lines(chatId);
    },

    async repeat(chat, lang, orderId) {
      const { chatId } = chat;
      const t = now();
      const order = await getOrder(db, orderId);
      if (!order || order.chatId !== chatId || order.placedAt === null) return ORDER_TEXTS.stale[lang];
      let count = (await store.listCart(db, chatId, t)).length;
      let added = 0;
      let gone = 0;
      let full = false;
      for (const line of order.lines) {
        const offer = await getOfferForOrder(db, line.offerId, defaultMarkupPercent);
        if (!offer) {
          gone++;
          continue;
        }
        const existing = await store.findCartItem(db, chatId, line.offerId, line.chatVehicleId, line.carText);
        const free = await room(chatId, line.offerId, offer.stockQty, existing?.qty ?? 0);
        // The offer is orderable; no room only means the customer already holds all the stock.
        if (free === 0) continue;
        const qty = Math.min(Math.max(line.qty, 1), free);
        if (existing) {
          await store.setCartQty(db, chatId, existing.id, existing.qty + qty, t);
        } else if (count >= store.CART_MAX_LINES) {
          full = true;
          continue;
        } else {
          // The line keeps its search data and car, so it looks as it did in the order.
          const search: store.LineSearch = {
            searchLogId: line.searchLogId,
            searchedCode: line.searchedCode,
            matchKind: line.matchKind,
            customerTitle: line.customerTitle,
            chatVehicleId: line.chatVehicleId,
            carText: line.carText,
          };
          const id = await store.insertCartItem(db, chatId, line.offerId, search, t);
          if (qty > 1) await store.setCartQty(db, chatId, id, qty, t);
          count++;
        }
        added++;
      }
      const text = gone > 0 ? fill(ORDER_TEXTS.repeatResult[lang], { added, gone }) : fill(ORDER_TEXTS.repeatAdded[lang], { added });
      return full ? `${text}\n${TEXTS.cartFull[lang]}` : text;
    },
  };
}
