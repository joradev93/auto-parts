// The customer's order history: the /orders list, one order's detail and
// the cancel of an unpaid order.
import type { InlineKeyboard } from 'grammy';
import type { Lang } from '../bot/texts.ts';
import { carLabel } from '../vin/car-note.ts';
import { getChatVehicleById } from '../vin/vin-store.ts';
import { historyMessage, orderDetailMessage } from './history-messages.ts';
import { ORDER_TEXTS, STAFF_TEXTS, fill } from './messages.ts';
import * as store from './order-store.ts';
import type { Staff } from './staff.ts';
import type { ChatInfo, OrderServiceDeps } from './types.ts';

/** How many orders /orders shows. */
const HISTORY_LIMIT = 10;

export interface History {
  list(chat: ChatInfo, lang: Lang): Promise<void>;
  /** Null: not this chat's order. */
  show(chat: ChatInfo, lang: Lang, orderId: number): Promise<{ text: string; markup: InlineKeyboard | undefined } | null>;
  /** Cancels the chat's own unpaid order. Returns the callback toast, if any. */
  cancel(chat: ChatInfo, orderId: number): Promise<string | undefined>;
}

export function createHistory(deps: OrderServiceDeps, staff: Pick<Staff, 'redraw'>): History {
  const { db, tx, sender, now, supportPhone } = deps;

  async function show(chat: ChatInfo, lang: Lang, orderId: number) {
    const order = await store.getOrder(db, orderId);
    if (!order || order.chatId !== chat.chatId || order.placedAt === null) return null;
    const cars = new Map<number, string>();
    for (const id of new Set(order.lines.map((l) => l.chatVehicleId))) {
      if (id === null) continue;
      const v = await getChatVehicleById(db, id);
      if (v) cars.set(id, carLabel(v));
    }
    return orderDetailMessage(order, lang, cars, supportPhone);
  }

  return {
    async list(chat, lang) {
      const orders = await store.listPlacedOrders(db, chat.chatId, HISTORY_LIMIT);
      const m = historyMessage(orders, lang);
      await sender.send(chat.chatId, m.text, m.markup);
    },

    show,

    async cancel(chat, orderId) {
      const lang = chat.lang;
      const order = await store.getOrder(db, orderId);
      if (!order || order.chatId !== chat.chatId || order.status !== 'awaiting_payment') return ORDER_TEXTS.stale[lang];
      const done = await tx((t) => store.cancelUnpaid(t, orderId, chat.chatId, now()));
      if (!done) return ORDER_TEXTS.stale[lang];
      // The cancel is committed: a redraw failure must not skip the admin note or show an error.
      await staff
        .redraw(orderId)
        .catch((err) => console.error(`Failed to redraw the messages of the cancelled order ${orderId}:`, err));
      const note = fill(STAFF_TEXTS.customerCancelled, { n: orderId });
      for (const admin of await store.listAdminChats(db)) {
        try {
          await sender.send(admin, note);
        } catch (err) {
          console.error(`Failed to tell admin chat ${admin} about the cancelled order ${orderId}:`, err);
        }
      }
      return undefined;
    },
  };
}
