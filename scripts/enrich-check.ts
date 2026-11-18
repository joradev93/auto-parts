// Validates enrichment JSON files (and their photo files):
//   npm run enrich:check                      every file in data/enrichment/articles
//   npm run enrich:check -- articles/MEYLE/3003435120.json ...   only these files
// Paths are relative to data/enrichment. Exit code 1 if any file has errors.
import { checkFiles } from '../src/enrichment/check-files.ts';
import { ENRICHMENT_ROOT } from '../src/enrichment/paths.ts';

async function main(args: string[]): Promise<number> {
  const results = await checkFiles(ENRICHMENT_ROOT, args.length > 0 ? args : undefined);
  let failed = 0;
  for (const { file, errors } of results) {
    if (errors.length === 0) {
      console.log(`OK   ${file}`);
      continue;
    }
    failed++;
    console.log(`FAIL ${file}`);
    for (const e of errors) console.log(`     ${e}`);
  }
  console.log(`${results.length} files, ${failed} with errors`);
  return failed > 0 ? 1 : 0;
}

process.exitCode = await main(process.argv.slice(2));
