import { normalizeBrand } from '../lib/normalize.ts';

// Spellings of one brand that customers and catalogs use. Keys and values are
// normalized brands (normalizeBrand). Grow it when a real query misses.
const ALIASES: Record<string, string> = {
  VW: 'VAG',
  VOLKSWAGEN: 'VAG',
  AUDI: 'VAG',
  SKODA: 'VAG',
  SEAT: 'VAG',
  HYUNDAI: 'HYUNDAI/KIA',
  KIA: 'HYUNDAI/KIA',
  'HYUNDAI-KIA': 'HYUNDAI/KIA',
  'HYUNDAI KIA': 'HYUNDAI/KIA',
  'KIA/HYUNDAI': 'HYUNDAI/KIA',
  MERCEDES: 'MERCEDES-BENZ',
  'MERCEDES BENZ': 'MERCEDES-BENZ',
  MB: 'MERCEDES-BENZ',
  BENZ: 'MERCEDES-BENZ',
  LEMFORDER: 'LEMFÖRDER',
  LEMFOERDER: 'LEMFÖRDER',
  'FEBI BILSTEIN': 'FEBI',
  LEXUS: 'TOYOTA',
  INFINITI: 'NISSAN',
};

/** One spelling per brand, for comparing a brand the customer wrote with a cross-ref brand. */
export function canonicalBrand(brand: string): string {
  const norm = normalizeBrand(brand);
  return ALIASES[norm] ?? norm;
}
