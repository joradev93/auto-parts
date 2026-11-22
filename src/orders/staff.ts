// The staff side of an order: Jora's "💰 Оплачено" / "❌ Отменить", dealer
// answers per line (and Jora answering for a dealer), line cancel, "✅ Машина
// верная", reminders and chat linking. Telegram is reached only through
// `Sender`, so this is tested with a fake one.
//
// Every state change runs in one transaction: the conditional store UPDATE
// (markPaid, cancelUnpaid, answerLine, cancelLine) and then settleOrder, so two
// presses at the same moment change the order and tell the customer once.
// The order is read for rendering only after the transaction has committed.
// Messages, redraws and customer notices go out after it; a failed send or
// edit is logged and never throws.
//
// Every staff message of an order is stored in order_messages and redrawn from
// the order in the DB after every change.
import { timingSafeEqual } from 'node:crypto';
import type { InlineKeyboard } from 'grammy';
import { canonicalMake } from '../search/search-by-vehicle.ts';
import { modelFamilies } from '../search/model-family.ts';
import { carLabel } from '../vin/car-note.ts';
import { getChatVehicleById, getPattern, savePattern, type ChatVehicle } from '../vin/vin-store.ts';
import { ORDER_TEXTS, STAFF_TEXTS, fill, withSupport, type AdminCar, type Markup } from './messages.ts';
import * as store from './order-store.ts';
import type { FullOrder, LineStatus, OrderHeader, OrderLine, OrderStatus } from './order-store.ts';
import { partsCount } from './history-messages.ts';
import { adminOrderMessages, dealerOrderMessage, type AdminView, type Delivery } from './staff-messages.ts';
import type { OrderServiceDeps, PlacedNotifier } from './types.ts';

const S = STAFF_TEXTS;

/** What the bot does with the pressed button's callback. */
export interface StaffReply {
  /** Text of the callback answer (a short toast; may be empty). */
  callbackText: string;
  /** Appended to the pressed message's text (old dealer messages without order_messages rows). */
  pressedSuffix?: string;
  /** New text and buttons for the pressed message only. */
  edit?: { text: string; markup: InlineKeyboard | undefined };
}

export interface Staff extends PlacedNotifier {
  /** Admin messages of a newly placed order, stored in order_messages. */
  notifyPlaced(orderId: number): Promise<void>;
  /** "💰 Оплачено" (`op`) asks, "Да, отправить" (`opy`) pays, "Назад" (`opn`) goes back. Admin only. */
  pay(byChatId: number, orderId: number, step: 'ask' | 'yes' | 'back'): Promise<StaffReply>;
  /** "❌ Отменить" (`ox`): cancels an order before payment. Admin only. */
  adminCancel(byChatId: number, orderId: number): Promise<StaffReply>;
  /** `la` / `lr`: the line's dealer or an admin; an admin may also accept a rejected line. */
  answerLine(byChatId: number, lineId: number, answer: 'accepted' | 'rejected'): Promise<StaffReply>;
  /** "✅ Всё есть" (`da:<order>:<dealer>`): accepts every still-sent line of that dealer. */
  acceptDealer(byChatId: number, orderId: number, dealerId: number): Promise<StaffReply>;
  /** Old `da:<order>` / `dr:<order>` messages: answers every sent line (a dealer: only its own). */
  answerOld(byChatId: number, orderId: number, answer: 'accepted' | 'rejected'): Promise<StaffReply>;
  /** "🚫 Отменить позицию" (`lx`): cancels a rejected line. Admin only. */
  cancelLine(byChatId: number, lineId: number): Promise<StaffReply>;
  /** "✅ Машина верная" (`vc`): the car becomes the pattern's car (source admin). Null: the order's only VIN car. */
  confirmCar(byChatId: number, orderId: number, chatVehicleId: number | null): Promise<StaffReply>;
  /** Edits every stored message of the order to its current state; edit errors are logged. */
  redraw(orderId: number): Promise<void>;
  sendReminders(): Promise<void>;
  /** Reply text when the /start payload links an admin or dealer chat, else null. */
  linkFromStart(chatId: number, payload: string): Promise<string | null>;
}

/** How far back the chat's VIN is looked up for the admin message. */
const VIN_WINDOW_MS = 30 * 24 * 60 * 60_000;

type Settled = 'confirmed' | 'cancelled' | null;

const unique = <T>(xs: T[]): T[] => [...new Set(xs)];

// Phones are compared by digits: "+37491…" and "37491…" are one customer.
const digits = (phone: string) => phone.replace(/\D/g, '');

function secretMatches(given: string, expected: string): boolean {
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Why an order button no longer applies. */
function orderAlreadyText(status: OrderStatus | undefined): string {
  if (status === 'paid' || status === 'confirmed') return S.alreadyPaid;
  if (status === 'cancelled') return S.alreadyCancelled;
  return S.notActive;
}

/** Why a line button no longer applies. */
function lineAlreadyText(status: LineStatus | undefined): string {
  if (status === 'accepted') return S.lineAlreadyAccepted;
  if (status === 'rejected') return S.lineAlreadyRejected;
  if (status === 'cancelled') return S.lineAlreadyCancelled;
  return S.notActive;
}

/** Why an old `da:` / `dr:` button changed nothing, from the lines it covers. */
function oldAlreadyText(lines: OrderLine[]): string {
  if (lines.length > 0 && lines.every((l) => l.status === 'accepted')) return S.alreadyAccepted;
  if (lines.some((l) => l.status === 'rejected') && lines.every((l) => l.status === 'accepted' || l.status === 'rejected')) {
    return S.alreadyRejected;
  }
  return S.notActive;
}

export function createStaff(deps: OrderServiceDeps): Staff {
  const { db, tx, sender, now, supportPhone } = deps;

  /** Sends and logs a failure instead of throwing; the message id, or null. */
  async function trySend(chatId: number, text: string, markup?: Markup): Promise<number | null> {
    try {
      return await sender.send(chatId, text, markup);
    } catch (err) {
      console.error(`Failed to send an order message to chat ${chatId}:`, err);
      return null;
    }
  }

  async function tryEdit(chatId: number, messageId: number, text: string, markup: InlineKeyboard | undefined): Promise<void> {
    try {
      await sender.edit(chatId, messageId, text, markup);
    } catch (err) {
      console.error(`Failed to edit order message ${messageId} in chat ${chatId}:`, err);
    }
  }

  async function storeMessage(m: Parameters<typeof store.addOrderMessage>[1]): Promise<void> {
    await store.addOrderMessage(db, m).catch((err) => console.error(`Failed to store message of order ${m.orderId}:`, err));
  }

  const isAdmin = async (chatId: number) => (await store.listAdminChats(db)).includes(chatId);
  const isDealerChat = async (dealerId: number, chatId: number) => (await store.getDealer(db, dealerId)).chatId === chatId;

  /** True when the VIN car is only the customer's word and no stronger source knows the pattern. */
  async function needsCarConfirm(v: ChatVehicle): Promise<boolean> {
    if ((v.source !== 'customer' && v.source !== 'local') || !v.make || !v.model) return false;
    const p = await getPattern(db, v.pattern);
    return !p || p.source === 'vpic_none';
  }

  /**
   * What the admin message shows besides the order. A dealer's delivery is
   * derived after payment: its message is stored -> notified; no chat -> not
   * connected; else the send failed.
   */
  async function adminView(o: FullOrder, askPay: boolean, messages?: Awaited<ReturnType<typeof store.listOrderMessages>>): Promise<AdminView> {
    const msgs = o.paidAt === null ? [] : (messages ?? (await store.listOrderMessages(db, o.id)));
    const notified = new Set(msgs.filter((m) => m.role === 'dealer').map((m) => m.dealerId));
    const dealers: AdminView['dealers'] = new Map();
    for (const dealerId of unique(o.lines.map((l) => l.dealerId))) {
      const d = await store.getDealer(db, dealerId);
      let delivery: Delivery | null = null;
      if (o.paidAt !== null) delivery = notified.has(dealerId) ? 'notified' : d.chatId === null ? 'not_connected' : 'failed';
      dealers.set(dealerId, { code: d.code, delivery });
    }
    const cars = new Map<number, AdminCar>();
    const carsToConfirm: number[] = [];
    for (const id of unique(o.lines.flatMap((l) => (l.chatVehicleId === null ? [] : [l.chatVehicleId])))) {
      const v = await getChatVehicleById(db, id);
      if (!v) continue;
      cars.set(id, { label: carLabel(v), source: v.source, rejected: v.rejected });
      if (await needsCarConfirm(v)) carsToConfirm.push(id);
    }
    const since = new Date((o.placedAt ?? now()).getTime() - VIN_WINDOW_MS);
    const vin = await store.getLatestVin(db, o.chatId, since);
    return { dealers, vin, cars, carsToConfirm, askPay };
  }

  /** Customer notice about the whole order; a paid order gets the support line. */
  async function tellCustomer(o: FullOrder, key: 'orderPaid' | 'orderConfirmed' | 'orderCancelled'): Promise<void> {
    // A confirmed order says how many parts are coming: the accepted lines.
    const accepted = o.lines.filter((l) => l.status === 'accepted').reduce((sum, l) => sum + l.qty, 0);
    const text = fill(ORDER_TEXTS[key][o.lang], { n: o.id, parts: partsCount(accepted, o.lang) });
    await trySend(o.chatId, o.paidAt ? withSupport(text, o.lang, supportPhone) : text);
  }

  /**
   * Rule C: a customer-named car is learned for its VIN pattern when another
   * paid order, from another chat and another phone, named the same car.
   * Runs per line car at payment.
   */
  async function learnFromCustomers(o: FullOrder): Promise<void> {
    const ids = unique(o.lines.flatMap((l) => (l.status === 'cancelled' || l.chatVehicleId === null ? [] : [l.chatVehicleId])));
    for (const id of ids) {
      const v = await getChatVehicleById(db, id);
      if (!v || v.source !== 'customer' || !v.make || !v.model || v.year === null) continue;
      const make = canonicalMake(v.make);
      const families = new Set(modelFamilies(v.model));
      const agrees = (await store.getPatternOrders(db, v.pattern)).some(
        (r) =>
          r.orderId !== o.id &&
          r.chatId !== o.chatId &&
          r.phone !== null &&
          digits(r.phone) !== digits(o.phone ?? '') &&
          r.source === 'customer' &&
          r.make !== null &&
          canonicalMake(r.make) === make &&
          r.year === v.year &&
          r.model !== null &&
          modelFamilies(r.model).some((f) => families.has(f)),
      );
      if (agrees) await savePattern(db, v.pattern, v, 'customers', now());
    }
  }

  async function redraw(orderId: number): Promise<void> {
    const o = await store.getOrder(db, orderId);
    if (!o) return;
    const msgs = await store.listOrderMessages(db, orderId);
    const adminRows = msgs.filter((m) => m.role === 'admin');
    if (adminRows.length > 0) {
      const parts = adminOrderMessages(o, await adminView(o, false, msgs));
      for (const chatId of unique(adminRows.map((m) => m.chatId))) {
        const rows = adminRows.filter((m) => m.chatId === chatId);
        for (let i = 0; i < Math.max(rows.length, parts.length); i++) {
          const row = rows[i];
          const part = parts[i];
          if (row && part) {
            await tryEdit(chatId, row.messageId, part.text, part.markup);
          } else if (part) {
            // The order needs one more part than before: send it and keep it.
            const messageId = await trySend(chatId, part.text, part.markup);
            if (messageId !== null) await storeMessage({ orderId, chatId, messageId, role: 'admin', dealerId: null });
          } else if (row) {
            await tryEdit(chatId, row.messageId, fill(S.continuedAbove, { n: orderId }), undefined);
          }
        }
      }
    }
    for (const m of msgs) {
      if (m.role !== 'dealer' || m.dealerId === null) continue;
      const msg = dealerOrderMessage(o, m.dealerId);
      await tryEdit(m.chatId, m.messageId, msg.text, msg.markup);
    }
  }

  const safeRedraw = (orderId: number) =>
    redraw(orderId).catch((err) => console.error(`Failed to redraw the messages of order ${orderId}:`, err));

  /**
   * After a committed change: redraw, tell the admins what a dealer answered
   * (`note`), tell the customer when the order settled.
   */
  async function afterChange(
    orderId: number,
    settled: Settled,
    note: { positions: number[]; answer: 'accepted' | 'rejected' } | null,
  ): Promise<void> {
    await safeRedraw(orderId);
    if (note) {
      const text = fill(S.lineAnswered, {
        n: orderId,
        p: note.positions.join(', '),
        answer: note.answer === 'accepted' ? S.answerInStock : S.answerOutOfStock,
      });
      for (const admin of await store.listAdminChats(db)) await trySend(admin, text);
    }
    if (settled) {
      const o = await store.getOrder(db, orderId);
      if (o) await tellCustomer(o, settled === 'confirmed' ? 'orderConfirmed' : 'orderCancelled');
    }
  }

  /** Answers the given lines (only from `from`) and settles the order, in one transaction. */
  async function answerLines(
    orderId: number,
    lines: OrderLine[],
    answer: 'accepted' | 'rejected',
    from: LineStatus[],
    byChatId: number,
  ): Promise<{ changed: OrderLine[]; settled: Settled }> {
    if (lines.length === 0) return { changed: [], settled: null };
    return tx(async (q) => {
      const changed: OrderLine[] = [];
      for (const l of lines) {
        if (await store.answerLine(q, l.id, answer, from, byChatId, now())) changed.push(l);
      }
      const settled = changed.length > 0 ? await store.settleOrder(q, orderId, now()) : null;
      return { changed, settled };
    });
  }

  return {
    async notifyPlaced(orderId) {
      const o = await store.getOrder(db, orderId);
      if (!o) return;
      const admins = await store.listAdminChats(db);
      if (admins.length === 0) console.warn(`Order ${orderId}: no admin chat is connected (use the admin link).`);
      const parts = adminOrderMessages(o, await adminView(o, false));
      for (const chatId of admins) {
        for (const part of parts) {
          const messageId = await trySend(chatId, part.text, part.markup);
          if (messageId !== null) await storeMessage({ orderId, chatId, messageId, role: 'admin', dealerId: null });
        }
      }
    },

    async pay(byChatId, orderId, step) {
      if (!(await isAdmin(byChatId))) return { callbackText: S.noAccess };
      const o = await store.getOrder(db, orderId);
      if (!o) return { callbackText: S.notActive };
      if (step !== 'yes') {
        if (o.status !== 'awaiting_payment') return { callbackText: orderAlreadyText(o.status) };
        const last = adminOrderMessages(o, await adminView(o, step === 'ask')).at(-1)!;
        return { callbackText: '', edit: { text: last.text, markup: last.markup } };
      }

      // Nothing can settle here: every line has just become 'sent'.
      const t = now();
      if (!(await tx((q) => store.markPaid(q, orderId, byChatId, t)))) {
        return { callbackText: orderAlreadyText((await store.getOrder(db, orderId))?.status) };
      }
      const paid = await store.getOrder(db, orderId);
      if (!paid) return { callbackText: S.notActive };
      for (const dealerId of unique(paid.lines.map((l) => l.dealerId))) {
        const dealer = await store.getDealer(db, dealerId);
        if (dealer.chatId === null) continue; // Jora's message says "not connected"
        const msg = dealerOrderMessage(paid, dealerId);
        const messageId = await trySend(dealer.chatId, msg.text, msg.markup);
        if (messageId !== null) await storeMessage({ orderId, chatId: dealer.chatId, messageId, role: 'dealer', dealerId });
      }
      await tellCustomer(paid, 'orderPaid');
      // Before the redraw: a learned car loses its "Машина верная" button.
      await learnFromCustomers(paid).catch((err) => console.error(`Failed to learn the cars of order ${orderId}:`, err));
      await safeRedraw(orderId);
      return { callbackText: S.paidMark };
    },

    async adminCancel(byChatId, orderId) {
      if (!(await isAdmin(byChatId))) return { callbackText: S.noAccess };
      const t = now();
      if (!(await tx((q) => store.cancelUnpaid(q, orderId, byChatId, t)))) {
        return { callbackText: orderAlreadyText((await store.getOrder(db, orderId))?.status) };
      }
      const o = await store.getOrder(db, orderId);
      if (o) await tellCustomer(o, 'orderCancelled');
      await safeRedraw(orderId);
      return { callbackText: S.cancelledMark };
    },

    async answerLine(byChatId, lineId, answer) {
      const line = await store.getLine(db, lineId);
      if (!line) return { callbackText: S.notActive };
      const admin = await isAdmin(byChatId);
      if (!admin && !(await isDealerChat(line.dealerId, byChatId))) return { callbackText: S.noAccess };
      // Only an admin may take back a reject ("✅ Всё-таки есть").
      const from: LineStatus[] = admin && answer === 'accepted' ? ['sent', 'rejected'] : ['sent'];
      const { changed, settled } = await answerLines(line.orderId, [line], answer, from, byChatId);
      if (changed.length === 0) return { callbackText: lineAlreadyText((await store.getLine(db, lineId))?.status) };
      await afterChange(line.orderId, settled, admin ? null : { positions: [line.position], answer });
      return { callbackText: answer === 'accepted' ? S.lineAcceptedMark : S.lineRejectedMark };
    },

    async acceptDealer(byChatId, orderId, dealerId) {
      const o = await store.getOrder(db, orderId);
      const own = o?.lines.filter((l) => l.dealerId === dealerId) ?? [];
      if (own.length === 0) return { callbackText: S.notActive };
      const admin = await isAdmin(byChatId);
      if (!admin && !(await isDealerChat(dealerId, byChatId))) return { callbackText: S.noAccess };
      const sent = own.filter((l) => l.status === 'sent');
      const { changed, settled } = await answerLines(orderId, sent, 'accepted', ['sent'], byChatId);
      if (changed.length === 0) return { callbackText: S.allAnswered };
      await afterChange(orderId, settled, admin ? null : { positions: changed.map((l) => l.position), answer: 'accepted' });
      return { callbackText: S.lineAcceptedMark };
    },

    async answerOld(byChatId, orderId, answer) {
      const o = await store.getOrder(db, orderId);
      if (!o || o.lines.length === 0) return { callbackText: S.notActive };
      const admin = await isAdmin(byChatId);
      let lines = o.lines;
      if (!admin) {
        const own = new Set<number>();
        for (const dealerId of unique(lines.map((l) => l.dealerId))) {
          if (await isDealerChat(dealerId, byChatId)) own.add(dealerId);
        }
        lines = lines.filter((l) => own.has(l.dealerId));
        if (lines.length === 0) return { callbackText: S.noAccess };
      }
      const sent = lines.filter((l) => l.status === 'sent');
      const { changed, settled } = await answerLines(orderId, sent, answer, ['sent'], byChatId);
      if (changed.length === 0) {
        const ids = new Set(lines.map((l) => l.id));
        const current = (await store.getOrder(db, orderId))?.lines.filter((l) => ids.has(l.id)) ?? [];
        return { callbackText: oldAlreadyText(current) };
      }
      await afterChange(orderId, settled, admin ? null : { positions: changed.map((l) => l.position), answer });
      const suffix = answer === 'accepted' ? S.acceptedSuffix : S.rejectedSuffix;
      return { callbackText: suffix, pressedSuffix: suffix };
    },

    async cancelLine(byChatId, lineId) {
      if (!(await isAdmin(byChatId))) return { callbackText: S.noAccess };
      const line = await store.getLine(db, lineId);
      if (!line) return { callbackText: S.notActive };
      const t = now();
      const { changed, settled } = await tx(async (q) => {
        const changed = await store.cancelLine(q, lineId, t);
        return { changed, settled: changed ? await store.settleOrder(q, line.orderId, t) : null };
      });
      if (!changed) {
        const status = (await store.getLine(db, lineId))?.status;
        return { callbackText: status === 'sent' || status === 'pending' ? S.cancelOnlyRejected : lineAlreadyText(status) };
      }
      await afterChange(line.orderId, settled, null);
      return { callbackText: fill(S.lineCancelledNote, { n: line.orderId, p: line.position }) };
    },

    async confirmCar(byChatId, orderId, chatVehicleId) {
      if (!(await isAdmin(byChatId))) return { callbackText: S.noAccess };
      const o = await store.getOrder(db, orderId);
      const carIds = unique(o?.lines.flatMap((l) => (l.chatVehicleId === null ? [] : [l.chatVehicleId])) ?? []);
      // The old button (no car id) names the order's only VIN car.
      const id = chatVehicleId ?? (carIds.length === 1 ? carIds[0]! : null);
      if (!o || id === null || !carIds.includes(id)) return { callbackText: S.notActive };
      const v = await getChatVehicleById(db, id);
      if (!v) return { callbackText: S.notActive };
      await savePattern(db, v.pattern, v, 'admin', now());
      await safeRedraw(orderId);
      return { callbackText: S.carConfirmed };
    },

    redraw,

    async sendReminders() {
      const due = await store.dueDealerReminders(db, now());
      if (due.length === 0) return;
      const admins = await store.listAdminChats(db);
      // Keep the reminders until someone can receive them.
      if (admins.length === 0) return;
      for (const { orderId, dealerId } of due) {
        const dealer = await store.getDealer(db, dealerId);
        const text = fill(S.reminder, { n: orderId, dealer: dealer.code });
        for (const admin of admins) await trySend(admin, text);
        await store.markDealerReminded(db, orderId, dealerId, now());
      }
    },

    async linkFromStart(chatId, payload) {
      if (payload.startsWith('admin_')) {
        const secret = deps.adminLinkSecret;
        if (!secret || !secretMatches(payload.slice('admin_'.length), secret)) return null;
        await store.addAdmin(db, chatId, now());
        return S.adminLinked;
      }
      if (payload.startsWith('dealer_')) {
        const token = payload.slice('dealer_'.length);
        if (!/^[A-Za-z0-9]{1,32}$/.test(token)) return null;
        const dealer = await store.linkDealerByToken(db, token, chatId);
        return dealer ? fill(S.dealerLinked, { name: dealer.name }) : null;
      }
      return null;
    },
  };
}
