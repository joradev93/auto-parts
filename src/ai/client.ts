import Anthropic from '@anthropic-ai/sdk';

// The bot handles updates one at a time, so a slow API call blocks every chat.
// Keep the wait short: a customer gets "try again later" instead.
const TIMEOUT_MS = 30_000;
const MAX_RETRIES = 1;

/** Anthropic client for the bot. Throws at startup if the API key is missing. */
export function createAnthropicClient(env: Record<string, string | undefined>): Anthropic {
  const apiKey = env.ANTHROPIC_API_KEY?.trim();
  if (!apiKey) {
    throw new Error('Missing required env variable ANTHROPIC_API_KEY (see .env.example)');
  }
  return new Anthropic({ apiKey, timeout: TIMEOUT_MS, maxRetries: MAX_RETRIES });
}
