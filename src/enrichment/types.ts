// Shape of one enrichment JSON file (schema_version 1). Field names are
// snake_case because they mirror the file format in
// docs/superpowers/specs/2026-11-18-enrichment-design.md.

export const STATUSES = ['done', 'partial', 'not_found'] as const;
export type Status = (typeof STATUSES)[number];

export const SOURCE_KINDS = ['oem_catalog', 'brand_catalog', 'aggregator', 'shop', 'other'] as const;
export type SourceKind = (typeof SOURCE_KINDS)[number];

export const CROSS_REF_TYPES = ['oem', 'analog'] as const;
export type CrossRefType = (typeof CROSS_REF_TYPES)[number];

export interface Source {
  id: string;
  url: string;
  site: string;
  kind: SourceKind;
  fetched_at: string;
  gave: string[];
  /** Brand whose own catalog this is (for brand_catalog sources). */
  brand?: string;
}

export interface SourcedValue {
  value: string;
  source_ids: string[];
}

export interface TranslatedValue {
  value: string;
  translated_from: 'en' | 'ru';
}

export interface CrossRef {
  type: CrossRefType;
  brand: string;
  code: string;
  code_norm: string;
  source_ids: string[];
  verified: boolean;
}

export interface FitmentRow {
  make: string;
  model: string;
  chassis?: string | null;
  modification?: string | null;
  engine_code?: string | null;
  engine_cc?: number | null;
  power_kw?: number | null;
  power_hp?: number | null;
  fuel?: string | null;
  body?: string | null;
  year_from?: number | null;
  month_from?: number | null;
  year_to?: number | null;
  month_to?: number | null;
  position?: string | null;
  source_ids: string[];
  verified: boolean;
}

export interface Photo {
  file: string;
  image_url: string;
  source_id: string;
  sha256: string;
  bytes: number;
}

export interface SearchedEntry {
  what: string;
  at: string;
  useful: boolean;
}

export interface ArticleFile {
  schema_version: 1;
  article: {
    brand: string;
    code_raw: string;
    code_norm: string;
    dealer: string;
    dealer_description_ru: string | null;
  };
  status: Status;
  researched_at: string;
  researched_by: string;
  sources: Source[];
  name: {
    en: SourcedValue | null;
    ru: SourcedValue | null;
    hy: TranslatedValue | null;
  };
  position: SourcedValue | null;
  brand: {
    name: string;
    is_car_maker: boolean;
    country: SourcedValue | null;
  };
  made_in: SourcedValue | null;
  cross_refs: CrossRef[];
  cross_refs_complete?: boolean;
  fitment: FitmentRow[];
  fitment_complete?: boolean;
  photos: Photo[];
  notes: string[];
  searched: SearchedEntry[];
}
