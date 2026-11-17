// Prints deep links that connect a Telegram chat to the bot:
//   npm run link -- admin          Jora's admin link (secret from ADMIN_LINK_SECRET)
//   npm run link -- dealer AUTOGO  one-time link for the dealer's order chat
// Opening the link in Telegram and pressing Start connects that chat.
import { randomBytes } from 'node:crypto';
import { Api } from 'grammy';
import { botToken } from '../src/config.ts';
import { pool } from '../src/db.ts';
import { parseOrderConfig } from '../src/orders/config.ts';
import { setDealerLinkToken } from '../src/orders/order-store.ts';

const USAGE = 'Usage: npm run link -- admin | npm run link -- dealer <DEALER_CODE>';
const TOKEN_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
const TOKEN_LENGTH = 24;

function randomToken(): string {
  // 248 is the largest multiple of 62 below 256: skipping bytes above it keeps
  // every character equally likely.
  let token = '';
  while (token.length < TOKEN_LENGTH) {
    for (const byte of randomBytes(TOKEN_LENGTH * 2)) {
      if (byte < 248 && token.length < TOKEN_LENGTH) token += TOKEN_ALPHABET[byte % TOKEN_ALPHABET.length];
    }
  }
  return token;
}

async function main(args: string[]): Promise<number> {
  const [kind, dealerCode] = args;
  if (kind !== 'admin' && kind !== 'dealer') {
    console.error(USAGE);
    return 1;
  }

  const me = await new Api(botToken()).getMe();
  const link = (payload: string) => `https://t.me/${me.username}?start=${payload}`;

  if (kind === 'admin') {
    const { adminLinkSecret } = parseOrderConfig(process.env);
    if (!adminLinkSecret) {
      console.error('ADMIN_LINK_SECRET is empty in .env: set 16-58 characters of A-Z a-z 0-9 _ - first.');
      return 1;
    }
    console.log(link(`admin_${adminLinkSecret}`));
    return 0;
  }

  if (!dealerCode) {
    console.error(USAGE);
    return 1;
  }
  const token = randomToken();
  if (!(await setDealerLinkToken(pool, dealerCode, token))) {
    console.error(`No dealer with code "${dealerCode}".`);
    return 1;
  }
  console.log(link(`dealer_${token}`));
  console.log('The link works once. Running this again makes a new link and the old one stops working.');
  return 0;
}

try {
  process.exitCode = await main(process.argv.slice(2));
} finally {
  await pool.end();
}
