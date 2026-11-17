import { run } from '@grammyjs/runner';
import type { Bot } from 'grammy';
import { createAnthropicClient } from '../ai/client.ts';
import { parseAiConfig } from '../ai/config.ts';
import { closeConversations } from '../ai/conversation-store.ts';
import { logSearch } from '../ai/request-store.ts';
import { runAiTurn } from '../ai/turn.ts';
import { botToken, defaultMarkupPercent } from '../config.ts';
import { pool, withTransaction } from '../db.ts';
import { parseOrderConfig } from '../orders/config.ts';
import { listAdminChats } from '../orders/order-store.ts';
import { createOrderService } from '../orders/service.ts';
import { searchByCode } from '../search/search-by-code.ts';
import { createBot } from './bot.ts';

const REMINDER_CHECK_MS = 60_000;

// Fail fast on bad settings (bot only; migrate/import do not need them).
const aiConfig = parseAiConfig(process.env);
const anthropic = createAnthropicClient(process.env);
const { adminLinkSecret } = parseOrderConfig(process.env);
if (!adminLinkSecret) console.warn('ADMIN_LINK_SECRET is empty: admin linking is off.');

// The order service sends through the bot's API; `bot` exists by the time it sends.
const orders = createOrderService({
  db: pool,
  tx: withTransaction,
  sender: {
    send: async (chatId, text, markup) => {
      await bot.api.sendMessage(chatId, text, { reply_markup: markup });
    },
  },
  now: () => new Date(),
  defaultMarkupPercent,
  adminLinkSecret,
});

const bot: Bot = createBot({
  token: botToken(),
  searchByCode: (code) => searchByCode(pool, code, defaultMarkupPercent),
  logSearch: (e) => logSearch(pool, e),
  closeConversations: (chatId) => closeConversations(pool, chatId, new Date()),
  runAiTurn: async (chatId, text) => {
    const conn = await pool.getConnection();
    try {
      return await runAiTurn(
        { api: anthropic.messages, conn, config: aiConfig, defaultMarkupPercent, now: () => new Date() },
        chatId,
        text,
      );
    } finally {
      conn.release();
    }
  },
  orders,
});

await bot.init();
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
