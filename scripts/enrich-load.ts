// Loads enrichment JSON files into MySQL (build step 5):
//   npm run enrich:load              load new and changed files
//   npm run enrich:load -- --dry-run validate and report, write nothing
// Invalid files and files of products that are not in the DB are reported and
// skipped. Run it again after every batch of new files.
import { parseArgs } from 'node:util';
import { pool, withTransaction } from '../src/db.ts';
import { loadAll } from '../src/enrichment/load.ts';
import { ENRICHMENT_ROOT } from '../src/enrichment/paths.ts';

const { values } = parseArgs({ options: { 'dry-run': { type: 'boolean', default: false } } });

try {
  const report = await loadAll(ENRICHMENT_ROOT, { dryRun: values['dry-run'] ?? false }, {
    db: pool,
    tx: withTransaction,
    now: () => new Date(),
  });
  for (const s of report.skipped) console.log(`SKIP ${s.file}: ${s.reason}`);
  for (const u of report.untyped) console.log(`UNTYPED ${u} (add keywords in src/enrichment/part-types.ts)`);
  const verb = values['dry-run'] ? 'would load' : 'loaded';
  console.log(`${verb} ${report.loaded.length}, unchanged ${report.unchanged.length}, skipped ${report.skipped.length}`);
} finally {
  await pool.end();
}
