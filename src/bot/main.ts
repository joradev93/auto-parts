import path from 'node:path';
import { run } from '@grammyjs/runner';
import type { Bot } from 'grammy';
import { createAnthropicClient, streamingMessagesApi } from '../ai/client.ts';
import { parseAiConfig } from '../ai/config.ts';
import { closeConversations } from '../ai/conversation-store.ts';
import { logSearch } from '../ai/request-store.ts';
import { runAiTurn } from '../ai/turn.ts';
import { createCartService } from '../cart/service.ts';
import { botToken, defaultMarkupPercent, parseSearchLimits } from '../config.ts';
import { pool, withTransaction } from '../db.ts';
import { ENRICHMENT_ROOT } from '../enrichment/paths.ts';
import { parseOrderConfig } from '../orders/config.ts';
import { listAdminChats } from '../orders/order-store.ts';
import { createOrderService, type Sender } from '../orders/service.ts';
import { searchByCode } from '../search/search-by-code.ts';
import { createSearchGuard } from '../search/search-guard.ts';
import { createVinService } from '../vin/service.ts';
import { createBot, isNotModifiedError } from './bot.ts';
import { sendOfferCard, type CardSenderDeps } from './card-sender.ts';
import { repliedCardNote } from '../cards/card-messages.ts';
import { setBotMenu } from './commands.ts';

const REMINDER_CHECK_MS = 60_000;

// Fail fast on bad settings (bot only; migrate/import do not need them).
const aiConfig = parseAiConfig(process.env);
const anthropic = createAnthropicClient(process.env);
const { adminLinkSecret } = parseOrderConfig(process.env);
const searchLimits = parseSearchLimits(process.env);
// Office phone for the support line, the /support command and the AI rule (parsed by parseAiConfig).
const { supportPhone } = aiConfig;
if (!adminLinkSecret) console.warn('ADMIN_LINK_SECRET is empty: admin linking is off.');
if (!supportPhone) console.warn('SUPPORT_PHONE is empty: no support line, no /support command.');

// Per-chat limit on code searches; Jora's admin chats get a notice when a chat hits it.
const searchGuard = createSearchGuard({
  db: pool,
  now: () => new Date(),
  limits: searchLimits,
  notifyAdmins: async (text) => {
    for (const admin of await listAdminChats(pool)) {
      await bot.api.sendMessage(admin, text).catch((err) => console.error(`Failed to notify admin ${admin}:`, err));
    }
  },
});

// Search result cards: generated images (src/cards/), uploaded once per bot and
// content, then sent by their Telegram file_id. Photos come from the enrichment
// folder. `bot` exists (and is initialized) by the time a card is sent.
const cards: CardSenderDeps = {
  api: {
    sendMessage: (chatId, text, other) => bot.api.sendMessage(chatId, text, other),
    sendPhoto: (chatId, photo, other) => bot.api.sendPhoto(chatId, photo, other),
  },
  db: pool,
  photoRoot: path.resolve(import.meta.dirname, '../..', ENRICHMENT_ROOT),
  botId: () => bot.botInfo.id,
};

// The cart and order services reach Telegram through the bot's API; `bot`
// exists by the time they send.
const sender: Sender = {
  send: async (chatId, text, markup) => (await bot.api.sendMessage(chatId, text, markup ? { reply_markup: markup } : undefined)).message_id,
  edit: async (chatId, messageId, text, markup) => {
    try {
      // Without reply_markup Telegram removes the buttons.
      await bot.api.editMessageText(chatId, messageId, text, markup ? { reply_markup: markup } : undefined);
    } catch (err) {
      // A redraw of a message that already shows this state.
      if (!isNotModifiedError(err)) throw err;
    }
  },
  sendCard: (chatId, r, lang, searchLogId) => sendOfferCard(cards, chatId, r, lang, searchLogId),
};

const cart = createCartService({ db: pool, sender, now: () => new Date(), defaultMarkupPercent });
const orders = createOrderService(
  {
    db: pool,
    tx: withTransaction,
    sender,
    now: () => new Date(),
    defaultMarkupPercent,
    adminLinkSecret,
    supportPhone,
  },
  cart,
);

const bot: Bot = createBot({
  token: botToken(),
  searchByCode: (code) => searchByCode(pool, code, defaultMarkupPercent),
  logSearch: (e) => logSearch(pool, e),
  sendCard: (chatId, r, lang, searchLogId) => sendOfferCard(cards, chatId, r, lang, searchLogId),
  allowSearch: (chatId, who) => searchGuard.allow(chatId, who),
  closeConversations: (chatId) => closeConversations(pool, chatId, new Date()),
  repliedCard: (chatId, messageId, lang) => repliedCardNote(pool, chatId, messageId, lang),
  runAiTurn: async (chatId, text, hooks) => {
    const conn = await pool.getConnection();
    try {
      return await runAiTurn(
        {
          api: streamingMessagesApi(anthropic),
          conn,
          config: aiConfig,
          defaultMarkupPercent,
          now: () => new Date(),
          allowSearch: (id) => searchGuard.allow(id),
        },
        chatId,
        text,
        hooks,
      );
    } finally {
      conn.release();
    }
  },
  orders,
  cart,
  supportPhone,
  // VINs are decoded with our rules, our cache and NHTSA vPIC (free; only the VIN is sent).
  vin: createVinService({ db: pool, fetchFn: (url, init) => fetch(url, init), now: () => new Date() }),
});

await bot.init();
// The menu: /cart, /orders and, with a phone, /support (per client language).
await setBotMenu(bot.api, supportPhone !== null).catch((err) => console.error('Failed to set the bot menu:', err));
if ((await listAdminChats(pool)).length === 0) {
  console.warn('No admin chat is connected: orders reach nobody but the dealer. Run `npm run link -- admin`.');
}

// Jora gets a reminder for orders the dealer has not answered in 30 minutes.
// The running check is kept so a check never overlaps the next one and
// shutdown can wait for it before closing the pool.
let reminderRun: Promise<void> | null = null;
const reminderTimer = setInterval(() => {
  if (reminderRun) return;
  reminderRun = orders
    .sendReminders()
    .catch((err) => console.error('Failed to send order reminders:', err))
    .finally(() => {
      reminderRun = null;
    });
}, REMINDER_CHECK_MS);

// The runner handles different chats in parallel; createBot keeps each chat in order.
const runner = run(bot);
console.log(`Bot @${bot.botInfo.username} started (long polling, runner).`);

const stop = async () => {
  clearInterval(reminderTimer);
  if (runner.isRunning()) await runner.stop(); // waits for updates in progress
  await reminderRun;
  await pool.end();
};
process.once('SIGINT', stop);
process.once('SIGTERM', stop);
