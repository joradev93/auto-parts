// Telegram update routing. Search, AI, orders and storage come in as functions,
// so the routing is tested without Telegram, the DB or the Claude API.
import { sequentialize } from '@grammyjs/runner';
import { Bot, GrammyError, type Context, type InlineKeyboard } from 'grammy';
import type { InlineKeyboardButton } from 'grammy/types';
import type { AiTurnHooks, AiTurnResult } from '../ai/turn.ts';
import { NOOP_DATA, mainButton } from '../cart/messages.ts';
import type { CartService } from '../cart/service.ts';
import { ORDER_TEXTS, STAFF_TEXTS, addedCardMarkup, fill } from '../orders/messages.ts';
import type { ChatInfo, MessageInput, OrderService } from '../orders/service.ts';
import type { StaffReply } from '../orders/staff.ts';
import type { CodeSearchResult } from '../search/search-by-code.ts';
import { findVin } from '../vin/vin.ts';
import type { VinService } from '../vin/service.ts';
import { createDraftStreamer } from './draft.ts';
import { codeCandidate, hasDigit, isSingleWord, repliedNote } from './format.ts';
import { fallbackText, splitForTelegram } from './reply.ts';
import { TEXTS, clientLang, type Lang } from './texts.ts';

export interface BotDeps {
  token: string;
  searchByCode: (code: string) => Promise<CodeSearchResult[]>;
  /** Stores a code search; returns its id, which the cards' order buttons carry. */
  logSearch: (e: { chatId: number; source: 'direct'; query: string; codeNorm: string; resultsCount: number }) => Promise<number>;
  /** False when the chat has used up its code searches (see src/search/search-guard.ts). */
  allowSearch: (chatId: number, who: { name: string | null; username: string | null }) => Promise<boolean>;
  /** Sends one search result card (photo or text) with its order button. */
  sendCard: (chatId: number, r: CodeSearchResult, lang: Lang, searchLogId: number | null) => Promise<void>;
  /** One AI turn; `hooks` stream its text into the Telegram draft. */
  runAiTurn: (chatId: number, text: string, hooks?: AiTurnHooks) => Promise<AiTurnResult>;
  /** The AI line for a reply to one of our cards (its part and safe details); null when the message is no card. */
  repliedCard?: (chatId: number, messageId: number, lang: Lang) => Promise<string | null>;
  closeConversations: (chatId: number) => Promise<void>;
  orders: OrderService;
  cart: CartService;
  /** Office phone (SUPPORT_PHONE); null: no /support command. */
  supportPhone: string | null;
  /** VIN decoding, confirm buttons and the AI car note (src/vin/service.ts). */
  vin: VinService;
}

/** Telegram's answer to an edit that changes nothing; the message already shows what we want. */
export function isNotModifiedError(err: unknown): boolean {
  return err instanceof GrammyError && err.description.includes('message is not modified');
}

/** The language a history detail carries in its "Repeat" button (or:<id>:<lang>). */
function detailLang(rows: InlineKeyboardButton[][]): Lang | null {
  for (const b of rows.flat()) {
    const m = 'callback_data' in b ? /^or:\d+:(hy|ru|en)$/.exec(b.callback_data) : null;
    if (m) return m[1] as Lang;
  }
  return null;
}

/** The rows without the "car is right" (vc:) buttons; empty rows are dropped. */
function withoutCarButtons(rows: InlineKeyboardButton[][]): InlineKeyboardButton[][] {
  return rows
    .map((row) => row.filter((b) => !('callback_data' in b && b.callback_data.startsWith('vc:'))))
    .filter((row) => row.length > 0);
}

function chatInfo(ctx: Context): ChatInfo {
  const from = ctx.from;
  const name = [from?.first_name, from?.last_name].filter(Boolean).join(' ').trim();
  return {
    chatId: ctx.chat!.id,
    lang: clientLang(ctx),
    name: name || null,
    username: from?.username ?? null,
  };
}

export function createBot(deps: BotDeps): Bot {
  const bot = new Bot(deps.token);
  const { orders, cart, supportPhone } = deps;

  // Updates of one chat run one after another (the AI history is append-only
  // and must stay in order); different chats run in parallel under the runner.
  bot.use(sequentialize((ctx: Context) => ctx.chat?.id.toString()));

  bot.command('start', async (ctx) => {
    const chatId = ctx.chat.id;
    // Deep links: t.me/<bot>?start=admin_<secret> or dealer_<token>. Private
    // chats only: in a group every member would see and answer orders.
    if (ctx.match && ctx.chat.type === 'private') {
      const linked = await orders.linkFromStart(chatId, ctx.match);
      if (linked) {
        await ctx.reply(linked);
        return;
      }
    }
    try {
      await orders.cancelDrafts(chatId);
      await deps.closeConversations(chatId);
    } catch (err) {
      // The greeting still goes out; drafts and the conversation end by idle timeout.
      console.error(`Failed to reset chat ${chatId} on /start:`, err);
    }
    const lang = clientLang(ctx);
    const keyboard = await cart.keyboard(chatId, lang).catch((err) => {
      console.error(`Failed to build the keyboard for chat ${chatId}:`, err);
      return undefined;
    });
    await ctx.reply(TEXTS.start[lang], keyboard ? { reply_markup: keyboard } : undefined);
  });

  /** A menu command; a failure answers with the order error text. */
  async function menuCommand(ctx: Context, run: () => Promise<void>): Promise<void> {
    try {
      await run();
    } catch (err) {
      console.error(`Failed to handle "${ctx.msg?.text}" in chat ${ctx.chat?.id}:`, err);
      await ctx.reply(ORDER_TEXTS.error[clientLang(ctx)]).catch(() => undefined);
    }
  }

  // The bot menu (src/bot/commands.ts).
  bot.command('cart', (ctx) => menuCommand(ctx, () => cart.show(chatInfo(ctx), clientLang(ctx))));
  bot.command('orders', (ctx) => menuCommand(ctx, () => orders.list(chatInfo(ctx), clientLang(ctx))));
  // Without a phone there is no /support: the text goes to the AI like any other.
  if (supportPhone) {
    bot.command('support', (ctx) =>
      menuCommand(ctx, async () => {
        await ctx.reply(fill(TEXTS.supportReply[clientLang(ctx)], { phone: supportPhone }));
      }),
    );
  }

  // The reply keyboard under the input field (src/cart/messages.ts): a button
  // sends its own text. Checked before the order flow, so pressing one at the
  // address step shows the cart or the orders instead of saving an address.
  bot.on('message:text', async (ctx, next) => {
    const pressed = mainButton(ctx.message.text);
    if (!pressed) return next();
    const chat = { ...chatInfo(ctx), lang: pressed.lang };
    await menuCommand(ctx, () => (pressed.button === 'cart' ? cart.show(chat, pressed.lang) : orders.list(chat, pressed.lang)));
  });

  /**
   * Gives the message to an active order draft. False if there is none. A
   * failure answers with the order error text and counts as handled, so a
   * customer typing an address is not told to send a part code.
   */
  async function toOrderFlow(ctx: Context, input: MessageInput): Promise<boolean> {
    try {
      return await orders.handleMessage(chatInfo(ctx), input);
    } catch (err) {
      console.error(`Order flow failed in chat ${ctx.chat?.id}:`, err);
      await ctx.reply(ORDER_TEXTS.error[clientLang(ctx)]).catch(() => undefined);
      return true;
    }
  }

  /**
   * One AI turn and its answer: a live draft (or the thinking message), text,
   * cards, the alert after vehicle cards, and the fallback text.
   * In a private chat the reply is shown in a Telegram draft while Claude
   * writes it, starting with a "🤔" placeholder. Elsewhere, or
   * if Telegram refuses the draft, a short thinking message stays until the
   * answer and is deleted after it ("typing" alone fades after ~5 s).
   */
  async function aiTurn(ctx: Context, chatId: number, lang: Lang, text: string): Promise<void> {
    await ctx.replyWithChatAction('typing');
    // Any non-zero id unique for this turn in the chat.
    const draftId = ctx.msg?.message_id || (Date.now() % 2 ** 31) + 1;
    const draft = createDraftStreamer((t) => ctx.api.sendMessageDraft(chatId, draftId, t, { can_stop: false }));
    const drafting = ctx.chat?.type === 'private' && (await draft.start());
    const thinking = drafting ? null : await ctx.reply(TEXTS.thinking[lang]).catch(() => null);
    const hooks: AiTurnHooks = drafting ? { onRoundStart: draft.roundStart, onText: draft.text } : {};
    try {
      const turn = await deps.runAiTurn(chatId, text, hooks);
      // No draft update may reach Telegram after the real reply: it would show
      // the answer again under it.
      await draft.stop();
      // Only a turn that went through has the VIN text in its history.
      if (turn.outcome === 'ok') await deps.vin.pendingDelivered(chatId);
      for (const chunk of turn.text ? splitForTelegram(turn.text) : []) {
        await ctx.reply(chunk);
      }
      const cardLang = turn.cards.lang ?? lang;
      for (const o of turn.cards.offers) await deps.sendCard(chatId, o.result, cardLang, o.searchLogId);
      if (turn.cards.vehicle && turn.cards.offers.length > 0) {
        // Found by car, not by code: ask for the VIN or the code to be sure,
        // or, for the customer's VIN car, say that we check it before sending.
        const more = turn.cards.vehicle.more > 0 ? `\n${fill(TEXTS.moreResults[cardLang], { n: turn.cards.vehicle.more })}` : '';
        const alert = turn.cards.vehicle.byVin ? TEXTS.vehicleAlertVin : TEXTS.vehicleAlert;
        await ctx.reply(alert[cardLang] + more);
      }
      const fallback = fallbackText(turn.outcome, lang, turn.text !== null || turn.cards.offers.length > 0);
      if (fallback) await ctx.reply(fallback);
    } finally {
      await draft.stop();
      if (thinking?.message_id) {
        await ctx.api
          .deleteMessage(chatId, thinking.message_id)
          .catch((err) => console.error(`Failed to delete the thinking message in chat ${chatId}:`, err));
      }
    }
  }

  bot.on('message:text', async (ctx) => {
    const lang = clientLang(ctx);
    const chatId = ctx.chat.id;
    const text = ctx.message.text;

    try {
      // A customer in the middle of an order: the text answers its question.
      if (await toOrderFlow(ctx, { kind: 'text', text })) return;

      // A VIN is decoded here, never searched as a part code.
      const found = findVin(text);
      if (found) {
        // Decoding may wait up to 4 s for NHTSA.
        await ctx.replyWithChatAction('typing').catch(() => undefined);
        const reply = await deps.vin.onVin(chatInfo(ctx), found.vin, found.rest);
        if (reply.text) await ctx.reply(reply.text, reply.markup ? { reply_markup: reply.markup } : undefined);
        // The same VIN again for a confirmed car: on with the AI.
        if (reply.runAi) await aiTurn(ctx, chatId, reply.lang ?? lang, await deps.vin.aiText(chatId, '', reply.lang ?? null));
        return;
      }

      // Direct path: a bare code that we have in stock needs no AI.
      const code = codeCandidate(text);
      if (code) {
        // Code searches are limited per chat. A limited chat still reaches the AI
        // with free text ("camry 2008"); only a bare code gets the limit reply.
        const { name, username } = chatInfo(ctx);
        const allowed = !hasDigit(code) || (await deps.allowSearch(chatId, { name, username }));
        if (!allowed && isSingleWord(text)) {
          await ctx.reply(TEXTS.searchLimit[lang]);
          return;
        }
        if (allowed) {
          const results = await deps.searchByCode(code);
          if (results.length > 0) {
            // Only a hit is logged here: a miss goes to the AI, whose search tool
            // logs (and counts) its own search, so one message counts once.
            const searchLogId = await deps.logSearch({ chatId, source: 'direct', query: text, codeNorm: code, resultsCount: results.length });
            for (const r of results) await deps.sendCard(chatId, r, lang, searchLogId);
            return;
          }
        }
      }

      // Everything else is understood by the AI, with the car note of the chat's VIN
      // and, for a reply to one of our messages (a card), what that message showed.
      const replied = ctx.message.reply_to_message;
      const fromUs = replied?.from?.id === ctx.me.id;
      const cardNote = fromUs ? await deps.repliedCard?.(chatId, replied.message_id, lang) : null;
      const note = cardNote ?? (fromUs ? repliedNote(replied.caption ?? replied.text ?? '') : '');
      await aiTurn(ctx, chatId, lang, await deps.vin.aiText(chatId, note + text, undefined, lang));
    } catch (err) {
      console.error(`Failed to handle message in chat ${chatId}:`, err);
      await ctx.reply(TEXTS.aiUnavailable[lang]).catch(() => undefined);
    }
  });

  bot.on('message:contact', async (ctx) => {
    if (await toOrderFlow(ctx, { kind: 'contact', phone: ctx.message.contact.phone_number })) return;
    await ctx.reply(TEXTS.textOnly[clientLang(ctx)]);
  });

  /** Runs a callback; the callback is always answered (with the returned toast), errors reach the chat. */
  async function orderCallback(ctx: Context, run: () => Promise<string | undefined>): Promise<void> {
    let answer: string | undefined;
    try {
      answer = await run();
    } catch (err) {
      console.error(`Failed to handle callback "${ctx.callbackQuery?.data}" in chat ${ctx.chat?.id}:`, err);
      await ctx.reply(ORDER_TEXTS.error[clientLang(ctx)]).catch(() => undefined);
    }
    await ctx.answerCallbackQuery(answer ? { text: answer } : undefined).catch(() => undefined);
  }

  /**
   * Replaces the text and buttons of the pressed message (no markup: no
   * buttons). False when Telegram refused; "not modified" counts as done.
   */
  async function editPressed(ctx: Context, text: string, markup: InlineKeyboard | undefined): Promise<boolean> {
    try {
      await ctx.editMessageText(text, markup ? { reply_markup: markup } : undefined);
      return true;
    } catch (err) {
      if (isNotModifiedError(err)) return true;
      console.error(`Failed to edit the pressed message in chat ${ctx.chat?.id}:`, err);
      return false;
    }
  }

  /** The buttons of the pressed message, row by row. */
  function pressedButtons(ctx: Context): InlineKeyboardButton[][] {
    return ctx.callbackQuery?.message?.reply_markup?.inline_keyboard ?? [];
  }

  // "Is this your car?" buttons under a decoded VIN: v:<chatVehicleId>:y|n.
  bot.callbackQuery(/^v:(\d+):([yn])$/, async (ctx) => {
    const chat = chatInfo(ctx);
    try {
      const reply = await deps.vin.onButton(chat, Number(ctx.match[1]), ctx.match[2] === 'y');
      await ctx.answerCallbackQuery().catch(() => undefined);
      if (!reply) return;
      await ctx.editMessageReplyMarkup().catch((err) => console.error('Failed to remove the VIN buttons:', err));
      if (reply.text) await ctx.reply(reply.text);
      // The language of the text sent with the VIN; none: the AI keeps the conversation language.
      if (reply.runAi) await aiTurn(ctx, chat.chatId, reply.lang ?? chat.lang, await deps.vin.aiText(chat.chatId, '', reply.lang ?? null));
    } catch (err) {
      console.error(`Failed to handle VIN button "${ctx.callbackQuery.data}" in chat ${chat.chatId}:`, err);
      await ctx.answerCallbackQuery().catch(() => undefined);
      await ctx.reply(TEXTS.aiUnavailable[chat.lang]).catch(() => undefined);
    }
  });

  // --- customer: cart ---------------------------------------------------------

  // "Add to cart" under a search card: ca:<offerId>:<lang>[:<searchLogId>].
  // Old cards say order:<offerId>[:<lang>][:<searchLogId>] and add to the cart too.
  bot.callbackQuery(/^(?:ca|order):(\d+)(?::(hy|ru|en))?(?::(\d+))?$/, (ctx) =>
    orderCallback(ctx, async () => {
      const lang = (ctx.match[2] as Lang | undefined) ?? clientLang(ctx);
      const searchLogId = ctx.match[3] === undefined ? null : Number(ctx.match[3]);
      const offerId = Number(ctx.match[1]);
      const res = await cart.add(chatInfo(ctx), offerId, lang, searchLogId);
      if (res.added) {
        // "Add to cart" stays; "In cart · Open" appears below it (works on photo cards too).
        // Old "Order" buttons become the new "Add to cart" button here.
        await ctx.editMessageReplyMarkup({ reply_markup: addedCardMarkup(offerId, lang, searchLogId) }).catch((err) => {
          if (!isNotModifiedError(err)) console.error('Failed to update the card button:', err);
        });
      }
      return res.toast;
    }),
  );

  // "Open" under a card after adding: a new cart message.
  bot.callbackQuery(/^co:(hy|ru|en)$/, (ctx) =>
    orderCallback(ctx, async () => {
      await cart.show(chatInfo(ctx), ctx.match[1] as Lang);
      return undefined;
    }),
  );

  // A cart line's + / − / ✖: c:<lang>:<itemId>:<p|m|x>; the cart message is redrawn.
  bot.callbackQuery(/^c:(hy|ru|en):(\d+):([pmx])$/, (ctx) =>
    orderCallback(ctx, async () => {
      const r = await cart.press(chatInfo(ctx), ctx.match[1] as Lang, Number(ctx.match[2]), ctx.match[3] as 'p' | 'm' | 'x');
      await editPressed(ctx, r.text, r.markup);
      return r.toast;
    }),
  );

  // The line number button of the cart ("1️⃣ · 2 шт"): only stops the spinner.
  bot.callbackQuery(NOOP_DATA, (ctx) => ctx.answerCallbackQuery().catch(() => undefined));

  // "Checkout" under the cart: c:<lang>:go.
  bot.callbackQuery(/^c:(hy|ru|en):go$/, (ctx) => orderCallback(ctx, () => orders.start(chatInfo(ctx), ctx.match[1] as Lang)));

  // Buttons of a checkout draft: o:<id>:<action>; Confirm also carries the
  // summary key (o:<id>:ok:<key>). The old single-order buttons (q1 q2 q4 qo eq)
  // still come from old chats: the service answers them with the "stale" toast.
  bot.callbackQuery(/^o:(\d+):(q1|q2|q4|qo|eq|x|ok|ed|ep|ea|bk)(?::([0-9a-f]{8}))?$/, (ctx) =>
    orderCallback(ctx, () => orders.handleButton(chatInfo(ctx), Number(ctx.match[1]), ctx.match[2]!, ctx.match[3])),
  );

  // --- customer: history ------------------------------------------------------

  // An order of the /orders list: the list message becomes the order's detail.
  bot.callbackQuery(/^oh:(\d+):(hy|ru|en)$/, (ctx) =>
    orderCallback(ctx, async () => {
      const lang = ctx.match[2] as Lang;
      const detail = await orders.show(chatInfo(ctx), lang, Number(ctx.match[1]));
      if (!detail) return ORDER_TEXTS.stale[lang];
      if (!(await editPressed(ctx, detail.text, detail.markup))) {
        await ctx.reply(detail.text, detail.markup ? { reply_markup: detail.markup } : undefined);
      }
      return undefined;
    }),
  );

  // "Cancel" in an unpaid order's detail: oc:<orderId>. The detail is redrawn
  // in its own language, which its "Repeat" button carries (or:<id>:<lang>).
  bot.callbackQuery(/^oc:(\d+)$/, (ctx) =>
    orderCallback(ctx, async () => {
      const orderId = Number(ctx.match[1]);
      const lang = detailLang(pressedButtons(ctx)) ?? clientLang(ctx);
      const chat = { ...chatInfo(ctx), lang };
      const toast = await orders.cancel(chat, orderId);
      if (toast === undefined) {
        const detail = await orders.show(chat, lang, orderId);
        if (detail) await editPressed(ctx, detail.text, detail.markup);
      }
      return toast;
    }),
  );

  // "Repeat": or:<orderId>:<lang>; the order's lines go back into the cart.
  bot.callbackQuery(/^or:(\d+):(hy|ru|en)$/, (ctx) =>
    orderCallback(ctx, async () => {
      const lang = ctx.match[2] as Lang;
      const text = await cart.repeat(chatInfo(ctx), lang, Number(ctx.match[1]));
      await ctx.reply(text, { reply_markup: await cart.keyboard(ctx.chat!.id, lang) });
      return undefined;
    }),
  );

  // --- staff (admin, dealer) --------------------------------------------------

  /**
   * A staff button. The service checks who pressed it (the chat id). Its reply
   * edits only the pressed message: new text and buttons, or, for old dealer
   * messages, the answer appended (editing without reply_markup removes the buttons).
   */
  function staffCallback(ctx: Context, run: () => Promise<StaffReply>, after?: (res: StaffReply) => Promise<void>): Promise<void> {
    return orderCallback(ctx, async () => {
      const res = await run();
      if (res.edit) {
        await editPressed(ctx, res.edit.text, res.edit.markup);
      } else if (res.pressedSuffix) {
        const message = ctx.callbackQuery?.message;
        const original = message && 'text' in message ? message.text : undefined;
        if (original !== undefined) await editPressed(ctx, `${original}\n\n${res.pressedSuffix}`, undefined);
      }
      await after?.(res);
      return res.callbackText;
    });
  }

  // Admin: "Paid" asks (op), "Yes, send" pays (opy), "Back" (opn).
  bot.callbackQuery(/^op([yn]?):(\d+)$/, (ctx) => {
    const step = ctx.match[1] === 'y' ? 'yes' : ctx.match[1] === 'n' ? 'back' : 'ask';
    return staffCallback(ctx, () => orders.pay(ctx.chat!.id, Number(ctx.match[2]), step));
  });

  // Admin: cancel an unpaid order.
  bot.callbackQuery(/^ox:(\d+)$/, (ctx) => staffCallback(ctx, () => orders.adminCancel(ctx.chat!.id, Number(ctx.match[1]))));

  // Dealer or admin: one line in stock (la) or not (lr). Admin: cancel a rejected line (lx).
  bot.callbackQuery(/^l([ar]):(\d+)$/, (ctx) =>
    staffCallback(ctx, () => orders.answerLine(ctx.chat!.id, Number(ctx.match[2]), ctx.match[1] === 'a' ? 'accepted' : 'rejected')),
  );
  bot.callbackQuery(/^lx:(\d+)$/, (ctx) => staffCallback(ctx, () => orders.cancelLine(ctx.chat!.id, Number(ctx.match[1]))));

  // Dealer or admin: every still-sent line of that dealer is in stock.
  bot.callbackQuery(/^da:(\d+):(\d+)$/, (ctx) =>
    staffCallback(ctx, () => orders.acceptDealer(ctx.chat!.id, Number(ctx.match[1]), Number(ctx.match[2]))),
  );

  // Old dealer / admin messages: accept or reject the whole order.
  bot.callbackQuery(/^d([ar]):(\d+)$/, (ctx) =>
    staffCallback(ctx, () => orders.answerOld(ctx.chat!.id, Number(ctx.match[2]), ctx.match[1] === 'a' ? 'accepted' : 'rejected')),
  );

  // Admin: the car the customer named for a VIN is right: vc:<orderId>:<chatVehicleId>.
  // Old messages say vc:<orderId> (the order's only VIN car); they are not
  // stored, so the service cannot redraw them: their button is removed here.
  bot.callbackQuery(/^vc:(\d+)(?::(\d+))?$/, (ctx) => {
    const chatVehicleId = ctx.match[2] === undefined ? null : Number(ctx.match[2]);
    return staffCallback(
      ctx,
      () => orders.confirmCar(ctx.chat!.id, Number(ctx.match[1]), chatVehicleId),
      async (res) => {
        if (chatVehicleId !== null || res.edit || res.callbackText !== STAFF_TEXTS.carConfirmed) return;
        const rows = withoutCarButtons(pressedButtons(ctx));
        await ctx
          .editMessageReplyMarkup(rows.length > 0 ? { reply_markup: { inline_keyboard: rows } } : undefined)
          .catch((err) => console.error('Failed to update the order buttons:', err));
      },
    );
  });

  // Photos, voice, stickers, documents...: an active order repeats its question;
  // otherwise understanding them is a later step.
  bot.on('message', async (ctx) => {
    if (await toOrderFlow(ctx, { kind: 'nonText' })) return;
    await ctx.reply(TEXTS.textOnly[clientLang(ctx)]);
  });

  bot.catch((err) => {
    console.error(`Error while handling update ${err.ctx.update.update_id}:`, err.error);
  });

  return bot;
}
