import type { TurnUsage } from '../src/ai/turn.ts';

export type Script = 'hy' | 'ru' | 'en';

/** The script most letters of the text are written in, or null if no letters. */
export function detectScript(text: string): Script | null {
  const counts: Record<Script, number> = {
    hy: (text.match(/[Ա-֏]/g) ?? []).length,
    ru: (text.match(/[Ѐ-ӿ]/g) ?? []).length,
    en: (text.match(/[A-Za-z]/g) ?? []).length,
  };
  const best = (Object.entries(counts) as [Script, number][]).sort((a, b) => b[1] - a[1])[0]!;
  return best[1] === 0 ? null : best[0];
}

/** True if the AI text talks about a price (prices must appear only in cards). */
export function mentionsPrice(text: string): boolean {
  // A currency word counts only after a number: "դրամական անդորրագիր" (cash
  // receipt) is not a price.
  return /֏|\d[\d\s.,]*\s*(AMD|драм|դրամ|dram)/i.test(text);
}

/**
 * True if the AI text asks for the VIN ("send … VIN", "code or VIN"); after
 * the customer sent one it must ask only for the part code. Talking about the
 * VIN they sent ("picked by your VIN") is not asking.
 */
export function asksForVin(text: string): boolean {
  return /(или|or|կամ|пришлите|отправьте|send|ուղարկեք)[^.!?։]{0,40}\bVIN/i.test(text);
}

const GREETING = /(^|[\s,.!?:։])(բարև|barev|здравствуй|здравствуйте|привет|hello|hi)(?=$|[\s,.!?:։])/iu;
const OPENING_GREETING = /^\s*(բարև|здравствуйте|здравствуй|привет|добрый день|hello|hi)(?=$|[\s,.!?:։])/iu;

/** True when the reply opens with a greeting although the customer's message has none. */
export function greetsUninvited(customerText: string, reply: string): boolean {
  return OPENING_GREETING.test(reply) && !GREETING.test(customerText);
}

// Claude Haiku 5.5, prompts up to 100K tokens, $ per 1M tokens.
const RATES = { input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite: 0.125 };

export function costUsd(u: TurnUsage): number {
  const usd =
    (u.inputTokens * RATES.input +
      u.outputTokens * RATES.output +
      u.cacheReadTokens * RATES.cacheRead +
      u.cacheWriteTokens * RATES.cacheWrite) /
    1_000_000;
  return Math.round(usd * 1e6) / 1e6;
}
