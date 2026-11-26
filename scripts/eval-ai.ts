// Runs eval/ai-messages.json against the real Claude API and writes a Markdown
// report to eval/. Each case runs in its own DB transaction that is rolled
// back, so real data is untouched. COSTS REAL MONEY (about $0.05 per mode).
//
//   npm run eval:ai -- --thinking on|off
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { parseArgs } from 'node:util';
import Anthropic from '@anthropic-ai/sdk';
import { parseAiConfig } from '../src/ai/config.ts';
import { streamingMessagesApi } from '../src/ai/client.ts';
import { runAiTurn, type TurnUsage } from '../src/ai/turn.ts';
import { defaultMarkupPercent } from '../src/config.ts';
import { pool } from '../src/db.ts';
import { asksForVin, costUsd, detectScript, greetsUninvited, mentionsPrice, type Script } from './eval-ai-lib.ts';
import { createChatVehicle } from '../src/vin/vin-store.ts';

interface EvalCase {
  id: string;
  turns: string[];
  /**
   * The chat's VIN car, stored before the turns like the bot does when a VIN
   * arrives (the turns carry the matching car line). The last reply must then
   * not ask for the VIN again.
   */
  chatCar?: { make: string | null; model: string | null; year: number | null; status: 'asked' | 'confirmed' | 'need_model' };
  expect: { lang: Script; tool?: 'search_by_code' | 'save_request' | 'search_by_vehicle' | 'set_car' | 'clear_car' | 'check_fit' };
}

const { values: args } = parseArgs({ options: { thinking: { type: 'string' } } });
if (args.thinking !== 'on' && args.thinking !== 'off') {
  console.error('Usage: npm run eval:ai -- --thinking on|off');
  process.exit(1);
}

const root = path.resolve(import.meta.dirname, '..');
const cases = JSON.parse(await readFile(path.join(root, 'eval/ai-messages.json'), 'utf8')) as EvalCase[];
const config = parseAiConfig({ ...process.env, AI_THINKING: args.thinking });
const api = streamingMessagesApi(new Anthropic());

const cell = (s: string) => s.replace(/\|/g, '\\|').replace(/\n/g, '<br>');
const total: TurnUsage = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 };
const rows: string[] = [];
let passed = 0;

for (const [index, c] of cases.entries()) {
  const chatId = -990_000 - index;
  const conn = await pool.getConnection();
  await conn.beginTransaction();
  try {
    const deps = { api, conn, config, defaultMarkupPercent, now: () => new Date() };
    if (c.chatCar) {
      await createChatVehicle(
        conn,
        {
          chatId,
          vin: 'ZZZZZZZZ1ZZ000001',
          pattern: 'ZZZZZZZZZZ',
          ...c.chatCar,
          engine: null,
          chassis: null,
          fuel: null,
          body: null,
          source: c.chatCar.model ? 'vpic' : 'local',
          pendingText: null,
          rejected: null,
        },
        new Date(),
      );
    }
    const usage: TurnUsage = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 };
    const tools: string[] = [];
    const replies: string[] = [];
    let lastReply = '';
    let lastCards = 0;
    let outcome = '';
    let greetOk = true;

    for (const turnText of c.turns) {
      const r = await runAiTurn(deps, chatId, turnText);
      for (const k of Object.keys(usage) as (keyof TurnUsage)[]) usage[k] += r.usage[k];
      tools.push(...r.toolCalls);
      lastReply = r.text ?? '';
      // The text after the system lines in square brackets is the customer's own.
      if (greetsUninvited(turnText.replace(/^\[.*\]$/gm, ''), lastReply)) greetOk = false;
      lastCards = r.cards.offers.length;
      outcome = r.outcome;
      replies.push(`> ${turnText}\n${r.text ?? `(${r.outcome})`}${r.cards.offers.length ? ` [+${r.cards.offers.length} card(s)]` : ''}`);
    }

    const langOk = detectScript(lastReply) === c.expect.lang;
    const toolOk = c.expect.tool ? tools.includes(c.expect.tool) : true;
    const priceOk = !replies.some((r) => mentionsPrice(r.replace(/^> .*$/m, '')));
    const vinOk = !c.chatCar || !asksForVin(lastReply);
    const ok = outcome === 'ok' && langOk && toolOk && priceOk && vinOk && greetOk;
    if (ok) passed++;
    for (const k of Object.keys(total) as (keyof TurnUsage)[]) total[k] += usage[k];

    rows.push(
      `| ${c.id} | ${ok ? 'PASS' : 'FAIL'} | ${langOk ? c.expect.lang : `want ${c.expect.lang}`} | ` +
        `${cell(tools.join(', ') || '-')}${toolOk ? '' : ` (want ${c.expect.tool})`} | ${priceOk ? '' : 'PRICE IN TEXT'}${vinOk ? '' : ' ASKS FOR VIN AGAIN'}${greetOk ? '' : ' GREETS'} | ` +
        `${cell(replies.join('\n\n'))} | ${lastCards} | ${usage.outputTokens} | ${costUsd(usage).toFixed(5)} |`,
    );
    console.log(`${ok ? 'PASS' : 'FAIL'} ${c.id}`);
  } finally {
    await conn.rollback();
    conn.release();
  }
}
await pool.end();

const date = new Date().toISOString().slice(0, 10);
const file = path.join(root, `eval/results-${date}-thinking-${args.thinking}.md`);
const report = [
  `# AI eval — ${date} — model ${config.model}, thinking ${args.thinking}, effort ${config.effort}`,
  '',
  `Passed ${passed}/${cases.length} automatic checks. Total cost $${costUsd(total).toFixed(4)} ` +
    `(input ${total.inputTokens}, output ${total.outputTokens}, cache read ${total.cacheReadTokens}, cache write ${total.cacheWriteTokens}).`,
  '',
  'Automatic checks: outcome ok, reply script matches the expected language, expected tool called, no price in AI text, ' +
    'no new VIN request when the chat already sent one. ' +
    'Armenian quality must be reviewed by a person.',
  '',
  '| case | result | language | tools | price | dialogue | cards | output tokens | $ |',
  '|---|---|---|---|---|---|---|---|---|',
  ...rows,
  '',
].join('\n');
await writeFile(file, report);
console.log(`\nPassed ${passed}/${cases.length}. Cost $${costUsd(total).toFixed(4)}. Report: ${file}`);
