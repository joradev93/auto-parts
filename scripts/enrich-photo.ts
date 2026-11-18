// Downloads one photo of an article into data/enrichment/photos and prints the
// values for the "photos" entry of its JSON file:
//   npm run enrich:photo -- <image_url> <brand> <code>
import { normalizeCode } from '../src/lib/normalize.ts';
import { ENRICHMENT_ROOT } from '../src/enrichment/paths.ts';
import { downloadPhoto } from '../src/enrichment/photo.ts';

async function main(args: string[]): Promise<number> {
  const [url, brand, code] = args;
  if (!url || !brand || !code) {
    console.error('Usage: npm run enrich:photo -- <image_url> <brand> <code>');
    return 1;
  }
  try {
    const saved = await downloadPhoto(url, brand, normalizeCode(code), ENRICHMENT_ROOT);
    console.log(JSON.stringify({ ...saved, image_url: url }));
    return 0;
  } catch (e) {
    console.error((e as Error).message);
    return 1;
  }
}

process.exitCode = await main(process.argv.slice(2));
