import { Bot, InlineKeyboard, type Context } from 'grammy';
import { createAnthropicClient } from '../ai/client.ts';
import { parseAiConfig } from '../ai/config.ts';
import { closeConversations } from '../ai/conversation-store.ts';
import { logSearch } from '../ai/request-store.ts';
import { runAiTurn } from '../ai/turn.ts';
import { botToken, defaultMarkupPercent } from '../config.ts';
import { pool } from '../db.ts';
import { searchByCode, type CodeSearchResult } from '../search/search-by-code.ts';
import { codeCandidate, formatCard, hasDigit } from './format.ts';
import { fallbackText, splitForTelegram } from './reply.ts';
import { TEXTS, clientLang, type Lang } from './texts.ts';

// Fail fast on bad AI settings (bot only; migrate/import do not need them).
const aiConfig = parseAiConfig(process.env);
const anthropic = createAnthropicClient(process.env);

const bot = new Bot(botToken());

async function sendCards(ctx: Context, offers: CodeSearchResult[], lang: Lang): Promise<void> {
  // One card per offer, in price order.
  for (const r of offers) {
    await ctx.reply(formatCard(r, lang), {
      reply_markup: new InlineKeyboard().text(TEXTS.orderButton[lang], `order:${r.offerId}`),
    });
  }
}

bot.command('start', async (ctx) => {
  try {
    await closeConversations(pool, ctx.chat.id, new Date());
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
      const results = await searchByCode(pool, code, defaultMarkupPercent);
      if (results.length > 0 || hasDigit(code)) {
        await logSearch(pool, { chatId, source: 'direct', query: text, codeNorm: code, resultsCount: results.length });
      }
      if (results.length > 0) {
        await sendCards(ctx, results, lang);
        return;
      }
    }

    // Everything else is understood by the AI.
    await ctx.replyWithChatAction('typing');
    const conn = await pool.getConnection();
    let turn;
    try {
      turn = await runAiTurn(
        { api: anthropic.messages, conn, config: aiConfig, defaultMarkupPercent, now: () => new Date() },
        chatId,
        text,
      );
    } finally {
      conn.release();
    }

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

const stop = async () => {
  await bot.stop();
  await pool.end();
};
process.once('SIGINT', stop);
process.once('SIGTERM', stop);

await bot.start({
  onStart: (me) => console.log(`Bot @${me.username} started (long polling).`),
});
