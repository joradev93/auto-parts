import { normalizeBrand } from '../lib/normalize.ts';
import type { Source } from './types.ts';

const WEAK_KINDS = new Set(['shop', 'other']);

/**
 * The `verified` value a fact must have, given the sources it cites
 * (spec: "Source kinds and verified"). Only sources named in `sourceIds` count.
 */
export function expectedVerified(
  sources: Source[],
  sourceIds: string[],
  article: { brand: string; isCarMaker: boolean },
): boolean {
  const cited = sources.filter((s) => sourceIds.includes(s.id));

  // Rule 2: a car maker's own part, confirmed by an OEM catalog.
  if (article.isCarMaker && cited.some((s) => s.kind === 'oem_catalog')) return true;

  // Rule 3: the article brand's own catalog.
  const brand = normalizeBrand(article.brand);
  if (cited.some((s) => s.kind === 'brand_catalog' && typeof s.brand === 'string' && normalizeBrand(s.brand) === brand)) {
    return true;
  }

  // Rule 1: two independent sources; aggregators share TecDoc data, so two of
  // them count as one.
  for (let i = 0; i < cited.length; i++) {
    for (let j = i + 1; j < cited.length; j++) {
      const a = cited[i]!;
      const b = cited[j]!;
      if (a.site === b.site) continue;
      if (a.kind === 'aggregator' && b.kind === 'aggregator') continue;
      if (WEAK_KINDS.has(a.kind) && WEAK_KINDS.has(b.kind)) continue;
      return true;
    }
  }
  return false;
}
