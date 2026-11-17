// Telegram update routing. Search, AI and storage come in as functions, so the
// routing is tested without Telegram, the DB or the Claude API.
import { sequentialize } from '@grammyjs/runner';
import { Bot, InlineKeyboard, type Context } from 'grammy';
import type { AiTurnResult } from '../ai/turn.ts';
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
}

async function sendCards(ctx: Context, offers: CodeSearchResult[], lang: Lang): Promise<void> {
  // One card per offer, in price order.
  for (const r of offers) {
    await ctx.reply(formatCard(r, lang), {
      reply_markup: new InlineKeyboard().text(TEXTS.orderButton[lang], `order:${r.offerId}`),
    });
  }
}

export function createBot(deps: BotDeps): Bot {
  const bot = new Bot(deps.token);

  // Updates of one chat run one after another (the AI history is append-only
  // and must stay in order); different chats run in parallel under the runner.
  bot.use(sequentialize((ctx: Context) => ctx.chat?.id.toString()));

  bot.command('start', async (ctx) => {
    try {
      await deps.closeConversations(ctx.chat.id);
    } catch (err) {
      // The greeting still goes out; the old conversation ends by idle timeout.
      console.error(`Failed to close conversations for chat ${ctx.chat.id}:`, err);
    }
    await ctx.reply(TEXTS.start[clientLang(ctx)]);
  });

  bot.on('message:text', async (ctx) => {
    const lang = clientLang(ctx);
    const chatId = ctx.chat.id;
    const text = ctx.message.text;

    try {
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

  // Order flow is build step 4; for now the button only answers with a notice.
  bot.callbackQuery(/^order:\d+$/, (ctx) => ctx.answerCallbackQuery({ text: TEXTS.orderSoon[clientLang(ctx)] }));

  // Photos, voice, stickers, documents...: understanding them is a later step.
  bot.on('message', (ctx) => ctx.reply(TEXTS.textOnly[clientLang(ctx)]));

  bot.catch((err) => {
    console.error(`Error while handling update ${err.ctx.update.update_id}:`, err.error);
  });

  return bot;
}
