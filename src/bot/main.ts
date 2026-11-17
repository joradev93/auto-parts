import { run } from '@grammyjs/runner';
import { createAnthropicClient } from '../ai/client.ts';
import { parseAiConfig } from '../ai/config.ts';
import { closeConversations } from '../ai/conversation-store.ts';
import { logSearch } from '../ai/request-store.ts';
import { runAiTurn } from '../ai/turn.ts';
import { botToken, defaultMarkupPercent } from '../config.ts';
import { pool } from '../db.ts';
import { searchByCode } from '../search/search-by-code.ts';
import { createBot } from './bot.ts';

// Fail fast on bad AI settings (bot only; migrate/import do not need them).
const aiConfig = parseAiConfig(process.env);
const anthropic = createAnthropicClient(process.env);

const bot = createBot({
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
});

await bot.init();
// The runner handles different chats in parallel; createBot keeps each chat in order.
const runner = run(bot);
console.log(`Bot @${bot.botInfo.username} started (long polling, runner).`);

const stop = async () => {
  if (runner.isRunning()) await runner.stop(); // waits for updates in progress
  await pool.end();
};
process.once('SIGINT', stop);
process.once('SIGTERM', stop);
