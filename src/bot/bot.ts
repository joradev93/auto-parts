// Telegram update routing. Search, AI, orders and storage come in as functions,
// so the routing is tested without Telegram, the DB or the Claude API.
import { sequentialize } from '@grammyjs/runner';
import { Bot, type Context } from 'grammy';
import type { AiTurnResult } from '../ai/turn.ts';
import { ORDER_TEXTS, cardMarkup, type CustomerAction } from '../orders/messages.ts';
import type { ChatInfo, MessageInput, OrderService } from '../orders/service.ts';
import type { CodeSearchResult } from '../search/search-by-code.ts';
import { codeCandidate, formatCard, hasDigit } from './format.ts';
import { fallbackText, splitForTelegram } from './reply.ts';
import { TEXTS, clientLang, type Lang } from './texts.ts';

export interface BotDeps {
  token: string;
  searchByCode: (code: string) => Promise<CodeSearchResult[]>;
  logSearch: (e: { chatId: number; source: 'direct'; query: string; codeNorm: string; resultsCount: number }) => Promise<void>;
  runAiTurn: (chatId: number, text: string) => Promise<AiTurnResult>;
  closeConversations: (chatId: number) => Promise<void>;
  orders: OrderService;
}

async function sendCards(ctx: Context, offers: CodeSearchResult[], lang: Lang): Promise<void> {
  // One card per offer, in price order. The order button carries the language.
  for (const r of offers) {
    await ctx.reply(formatCard(r, lang), { reply_markup: cardMarkup(r.offerId, lang) });
  }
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
        const results = await deps.searchByCode(code);
        if (results.length > 0 || hasDigit(code)) {
          await deps.logSearch({ chatId, source: 'direct', query: text, codeNorm: code, resultsCount: results.length });
        }
        if (results.length > 0) {
          await sendCards(ctx, results, lang);
          return;
        }
      }

      // Everything else is understood by the AI.
      await ctx.replyWithChatAction('typing');
      const turn = await deps.runAiTurn(chatId, text);

      for (const chunk of turn.text ? splitForTelegram(turn.text) : []) {
        await ctx.reply(chunk);
      }
      await sendCards(ctx, turn.cards.offers, turn.cards.lang ?? lang);
      const fallback = fallbackText(turn.outcome, lang, turn.text !== null || turn.cards.offers.length > 0);
      if (fallback) await ctx.reply(fallback);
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

  // "Order" under a search card. Old cards have no language part.
  bot.callbackQuery(/^order:(\d+)(?::(hy|ru|en))?$/, (ctx) =>
    orderCallback(ctx, async () => {
      const lang = (ctx.match[2] as Lang | undefined) ?? clientLang(ctx);
      await orders.startOrder(chatInfo(ctx), Number(ctx.match[1]), lang);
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
