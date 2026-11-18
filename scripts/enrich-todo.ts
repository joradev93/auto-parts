// Prints dealer articles that have no enrichment JSON yet, one JSON object per
// line (fields match the "article" block of the enrichment file):
//   npm run enrich:todo -- [--limit N] [--brand BRAND] [--code CODE ...]
// Biggest brands first. Reads MySQL, writes nothing.
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { pool } from '../src/db.ts';
import { ENRICHMENT_ROOT } from '../src/enrichment/paths.ts';
import { listTodo } from '../src/enrichment/todo.ts';

const USAGE = 'Usage: npm run enrich:todo -- [--limit N] [--brand BRAND] [--code CODE ...]';

async function main(argv: string[]): Promise<number> {
  let values;
  try {
    ({ values } = parseArgs({
      args: argv,
      options: {
        limit: { type: 'string' },
        brand: { type: 'string' },
        code: { type: 'string', multiple: true },
      },
    }));
  } catch (e) {
    console.error(`${(e as Error).message}\n${USAGE}`);
    return 1;
  }
  const limit = values.limit === undefined ? undefined : Number(values.limit);
  if (limit !== undefined && (!Number.isInteger(limit) || limit <= 0)) {
    console.error(`--limit must be a positive integer\n${USAGE}`);
    return 1;
  }

  const { items, collisions } = await listTodo(
    pool,
    { limit, brand: values.brand, codes: values.code },
    (relPath) => existsSync(join(ENRICHMENT_ROOT, relPath)),
  );
  for (const item of items) console.log(JSON.stringify(item));
  for (const dir of collisions) console.error(`WARNING: two brands share the folder name ${dir}`);
  return 0;
}

try {
  process.exitCode = await main(process.argv.slice(2));
} finally {
  await pool.end();
}
