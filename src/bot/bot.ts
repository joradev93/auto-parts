// Telegram update routing. Search, AI, orders and storage come in as functions,
// so the routing is tested without Telegram, the DB or the Claude API.
import { sequentialize } from '@grammyjs/runner';
import { Bot, type Context } from 'grammy';
import type { AiTurnResult } from '../ai/turn.ts';
import { ORDER_TEXTS, fill, type CustomerAction } from '../orders/messages.ts';
import type { ChatInfo, MessageInput, OrderService } from '../orders/service.ts';
import type { CodeSearchResult } from '../search/search-by-code.ts';
import { codeCandidate, hasDigit, isSingleWord } from './format.ts';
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
  runAiTurn: (chatId: number, text: string) => Promise<AiTurnResult>;
  closeConversations: (chatId: number) => Promise<void>;
  orders: OrderService;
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
  const { orders } = deps;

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
    await ctx.reply(TEXTS.start[clientLang(ctx)]);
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

  bot.on('message:text', async (ctx) => {
    const lang = clientLang(ctx);
    const chatId = ctx.chat.id;
    const text = ctx.message.text;

    try {
      // A customer in the middle of an order: the text answers its question.
      if (await toOrderFlow(ctx, { kind: 'text', text })) return;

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

      // Everything else is understood by the AI. It can take a few seconds:
      // "typing" fades after ~5 s, so a short message stays until the answer.
      await ctx.replyWithChatAction('typing');
      const thinking = await ctx.reply(TEXTS.thinking[lang]).catch(() => null);
      try {
        const turn = await deps.runAiTurn(chatId, text);
        for (const chunk of turn.text ? splitForTelegram(turn.text) : []) {
          await ctx.reply(chunk);
        }
        const cardLang = turn.cards.lang ?? lang;
        for (const o of turn.cards.offers) await deps.sendCard(chatId, o.result, cardLang, o.searchLogId);
        if (turn.cards.vehicle && turn.cards.offers.length > 0) {
          // Found by car, not by code: ask for the VIN or the code to be sure.
          const more = turn.cards.vehicle.more > 0 ? `\n${fill(TEXTS.moreResults[cardLang], { n: turn.cards.vehicle.more })}` : '';
          await ctx.reply(TEXTS.vehicleAlert[cardLang] + more);
        }
        const fallback = fallbackText(turn.outcome, lang, turn.text !== null || turn.cards.offers.length > 0);
        if (fallback) await ctx.reply(fallback);
      } finally {
        if (thinking?.message_id) {
          await ctx.api
            .deleteMessage(chatId, thinking.message_id)
            .catch((err) => console.error(`Failed to delete the thinking message in chat ${chatId}:`, err));
        }
      }
    } catch (err) {
      console.error(`Failed to handle message in chat ${chatId}:`, err);
      await ctx.reply(TEXTS.aiUnavailable[lang]).catch(() => undefined);
    }
  });

  bot.on('message:contact', async (ctx) => {
    if (await toOrderFlow(ctx, { kind: 'contact', phone: ctx.message.contact.phone_number })) return;
    await ctx.reply(TEXTS.textOnly[clientLang(ctx)]);
  });

  /** Runs an order callback; the callback is always answered, errors reach the customer. */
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

  // "Order" under a search card: order:<offerId>:<lang>:<searchLogId>.
  // Old cards have no language and/or no search part.
  bot.callbackQuery(/^order:(\d+)(?::(hy|ru|en))?(?::(\d+))?$/, (ctx) =>
    orderCallback(ctx, async () => {
      const lang = (ctx.match[2] as Lang | undefined) ?? clientLang(ctx);
      const searchLogId = ctx.match[3] === undefined ? null : Number(ctx.match[3]);
      await orders.startOrder(chatInfo(ctx), Number(ctx.match[1]), lang, searchLogId);
      return undefined;
    }),
  );

  // Buttons of an order draft (quantity, confirm, edit, cancel).
  // Confirm also carries the summary key: o:<id>:ok:<key>.
  bot.callbackQuery(/^o:(\d+):(q1|q2|q4|qo|x|ok|ed|eq|ep|ea|bk)(?::([0-9a-f]{8}))?$/, (ctx) =>
    orderCallback(ctx, () => orders.handleButton(chatInfo(ctx), Number(ctx.match[1]), ctx.match[2] as CustomerAction, ctx.match[3])),
  );

  // Dealer / admin answer: accept or out of stock.
  bot.callbackQuery(/^d([ar]):(\d+)$/, (ctx) =>
    orderCallback(ctx, async () => {
      const res = await orders.answer(ctx.chat!.id, Number(ctx.match[2]), ctx.match[1] === 'a' ? 'accepted' : 'rejected');
      const message = ctx.callbackQuery.message;
      const original = message && 'text' in message ? message.text : undefined;
      if (res.pressedSuffix && original !== undefined) {
        // Editing without reply_markup also removes the buttons.
        await ctx
          .editMessageText(`${original}\n\n${res.pressedSuffix}`)
          .catch((err) => console.error('Failed to edit the answered order message:', err));
      }
      return res.callbackText;
    }),
  );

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
