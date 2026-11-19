// Decodes one VIN the way the bot does (our rules, our cache, NHTSA vPIC) and
// prints each step. NHTSA is free; only the VIN is sent. A vPIC answer is
// cached like in the bot.
// Usage: npm run vin:decode -- <VIN>
import { pool } from '../src/db.ts';
import { decodeVin, localDecode } from '../src/vin/decoder.ts';
import { checkDigitRequired, checkDigitValid, findVin, patternKey, vinRegion } from '../src/vin/vin.ts';
import { getPattern } from '../src/vin/vin-store.ts';

const input = process.argv.slice(2).join(' ');
const found = findVin(input);
if (!found) {
  console.error(`Not a VIN: "${input}" (17 characters, no I/O/Q, letters and digits).`);
  process.exit(1);
}

const { vin } = found;
const now = new Date();
try {
  console.log(`VIN:          ${vin}`);
  console.log(`Region:       ${vinRegion(vin)}`);
  console.log(`Check digit:  ${checkDigitValid(vin) ? 'valid' : 'not valid'}${checkDigitRequired(vin) ? ' (required here)' : ''}`);
  console.log(`Pattern:      ${patternKey(vin)}`);
  console.log('Local decode:', localDecode(vin, now));
  console.log('Cache before:', await getPattern(pool, patternKey(vin)));
  const result = await decodeVin(pool, vin, { fetchFn: fetch, now: () => now });
  console.log(`Result (${result.source}):`, result.car);
} finally {
  await pool.end();
}
