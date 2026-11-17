import { Bot, InlineKeyboard } from 'grammy';
import { botToken, defaultMarkupPercent } from '../config.ts';
import { pool } from '../db.ts';
import { searchByCode } from '../search/search-by-code.ts';
import { codeCandidate, formatCard, isSingleWord } from './format.ts';
import { TEXTS, clientLang } from './texts.ts';

const bot = new Bot(botToken());

bot.command('start', (ctx) => ctx.reply(TEXTS.start[clientLang(ctx)]));

bot.on('message:text', async (ctx) => {
  const lang = clientLang(ctx);
  const text = ctx.message.text;
  const code = codeCandidate(text);
  const results = code ? await searchByCode(pool, code, defaultMarkupPercent) : [];

  if (results.length > 0) {
    // One card per offer, in price order.
    for (const r of results) {
      await ctx.reply(formatCard(r, lang), {
        reply_markup: new InlineKeyboard().text(TEXTS.orderButton[lang], `order:${r.offerId}`),
      });
    }
  } else if (code && isSingleWord(text)) {
    await ctx.reply(TEXTS.notFound[lang]);
  } else {
    // Free-text search comes with the Claude layer (build step 3).
    await ctx.reply(TEXTS.freeTextSoon[lang]);
  }
});

// Order flow is build step 4; for now the button only answers with a notice.
bot.callbackQuery(/^order:\d+$/, (ctx) => ctx.answerCallbackQuery({ text: TEXTS.orderSoon[clientLang(ctx)] }));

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
