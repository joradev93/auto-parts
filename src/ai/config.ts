import { parseSupportPhone } from '../config.ts';

export interface AiConfig {
  model: string;
  thinking: boolean;
  effort: 'low' | 'medium' | 'high';
  idleMinutes: number;
  dailyTurnsPerChat: number;
  maxMessagesPerConversation: number;
  /** Office phone for the prompt's support section; null = none. */
  supportPhone: string | null;
}

// A conversation longer than this starts fresh on the next turn (cost guard).
const MAX_MESSAGES_PER_CONVERSATION = 40;

// `max` and `xhigh` are left out on purpose: thinking can be disabled only at
// effort `high` or below.
const EFFORTS = ['low', 'medium', 'high'] as const;

function positiveInt(env: Record<string, string | undefined>, name: string, fallback: number): number {
  const raw = env[name]?.trim();
  if (!raw) return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value <= 0) {
    throw new Error(`Invalid ${name} "${raw}": expected a positive integer`);
  }
  return value;
}

/** Reads the AI settings. Called once at bot startup; invalid values throw. */
export function parseAiConfig(env: Record<string, string | undefined>): AiConfig {
  const thinkingRaw = env.AI_THINKING?.trim() || 'on';
  if (thinkingRaw !== 'on' && thinkingRaw !== 'off') {
    throw new Error(`Invalid AI_THINKING "${thinkingRaw}": expected on or off`);
  }

  const effortRaw = env.AI_EFFORT?.trim() || 'low';
  if (!(EFFORTS as readonly string[]).includes(effortRaw)) {
    throw new Error(`Invalid AI_EFFORT "${effortRaw}": expected ${EFFORTS.join(', ')}`);
  }

  return {
    model: env.AI_MODEL?.trim() || 'claude-haiku-5-5',
    thinking: thinkingRaw === 'on',
    effort: effortRaw as AiConfig['effort'],
    idleMinutes: positiveInt(env, 'AI_IDLE_MINUTES', 30),
    dailyTurnsPerChat: positiveInt(env, 'AI_DAILY_TURNS_PER_CHAT', 50),
    maxMessagesPerConversation: MAX_MESSAGES_PER_CONVERSATION,
    supportPhone: parseSupportPhone(env),
  };
}
