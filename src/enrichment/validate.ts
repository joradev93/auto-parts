import { normalizeBrand, normalizeCode } from '../lib/normalize.ts';
import { articleRelPath, photoRelDir } from './paths.ts';
import { CROSS_REF_TYPES, SOURCE_KINDS, STATUSES, type Source } from './types.ts';
import { expectedVerified } from './verified.ts';

const ISO_UTC = /^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d)?Z$/;
const SHA256 = /^[0-9a-f]{64}$/;
const MAX_PHOTOS = 3;
const FITMENT_INTS = ['engine_cc', 'power_kw', 'power_hp', 'year_from', 'month_from', 'year_to', 'month_to'] as const;
const FITMENT_STRINGS = ['chassis', 'modification', 'engine_code', 'fuel', 'body', 'position'] as const;

type Obj = Record<string, unknown>;

const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const isNonEmptyString = (v: unknown): v is string => typeof v === 'string' && v.trim() !== '';
const isStringArray = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === 'string');
const isHttpUrl = (v: unknown): boolean => typeof v === 'string' && /^https?:\/\/\S+$/.test(v);
const isNullish = (v: unknown): boolean => v === null || v === undefined;
const ARMENIAN = /[Ա-և]/;

// Allowed keys per object: a misspelled key (fitment_complet, year_start)
// would otherwise pass and its data would be lost silently.
const KEYS = {
  root: [
    'schema_version', 'article', 'status', 'researched_at', 'researched_by', 'sources', 'name', 'position',
    'brand', 'made_in', 'cross_refs', 'cross_refs_complete', 'fitment', 'fitment_complete', 'photos', 'notes',
    'searched',
  ],
  article: ['brand', 'code_raw', 'code_norm', 'dealer', 'dealer_description_ru'],
  source: ['id', 'url', 'site', 'kind', 'fetched_at', 'gave', 'brand'],
  name: ['en', 'ru', 'hy'],
  sourced: ['value', 'source_ids'],
  translated: ['value', 'translated_from'],
  brand: ['name', 'is_car_maker', 'country'],
  crossRef: ['type', 'brand', 'code', 'code_norm', 'source_ids', 'verified'],
  fitment: ['make', 'model', ...FITMENT_STRINGS, ...FITMENT_INTS, 'source_ids', 'verified'],
  photo: ['file', 'image_url', 'source_id', 'sha256', 'bytes'],
  searched: ['what', 'at', 'useful'],
} as const;

// Keys that must be present, with null when unknown.
const REQUIRED_NULLABLE = {
  root: ['position', 'made_in'],
  name: ['en', 'ru', 'hy'],
  brand: ['country'],
  article: ['dealer_description_ru'],
} as const;

/** Host of an http(s) URL without a leading "www.", or null. */
function siteOf(url: string): string | null {
  try {
    return new URL(url).hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return null;
  }
}

/**
 * Checks one enrichment JSON file against the rules in
 * docs/superpowers/specs/2026-11-18-enrichment-design.md. Pure: does not look
 * at photo files (see checkPhotoFiles). Returns error messages, each starting
 * with the JSON path it is about; an empty array means the file is valid.
 */
export function validateArticle(data: unknown, relPath: string): string[] {
  const errors: string[] = [];
  const err = (path: string, message: string) => errors.push(`${path}: ${message}`);

  if (!isObj(data)) return ['(root): expected a JSON object'];

  /** Reports keys not in `allowed` and missing keys from `required`. */
  const checkKeys = (path: string, obj: Obj, allowed: readonly string[], required: readonly string[] = []) => {
    const at = (key: string) => (path === '' ? key : `${path}.${key}`);
    for (const key of Object.keys(obj)) if (!allowed.includes(key)) err(at(key), 'unknown key');
    for (const key of required) if (!(key in obj)) err(at(key), 'missing (use null when unknown)');
  };
  checkKeys('', data, KEYS.root, REQUIRED_NULLABLE.root);

  if (data.schema_version !== 1) err('schema_version', 'expected 1');
  if (!(STATUSES as readonly unknown[]).includes(data.status)) err('status', `expected one of ${STATUSES.join(', ')}`);
  if (typeof data.researched_at !== 'string' || !ISO_UTC.test(data.researched_at)) {
    err('researched_at', 'expected ISO-8601 UTC, e.g. 2026-11-18T14:05:00Z');
  }
  if (!isNonEmptyString(data.researched_by)) err('researched_by', 'must not be empty');

  // --- article -------------------------------------------------------------
  const article = data.article;
  if (!isObj(article) || !isNonEmptyString(article.brand) || !isNonEmptyString(article.code_raw)) {
    err('article', 'expected brand and code_raw');
    return errors;
  }
  checkKeys('article', article, KEYS.article, REQUIRED_NULLABLE.article);
  const codeNorm = normalizeCode(article.code_raw);
  if (codeNorm === '') err('article.code_raw', 'has no letters or digits');
  if (article.code_norm !== codeNorm) err('article.code_norm', `expected "${codeNorm}"`);
  if (!isNonEmptyString(article.dealer)) err('article.dealer', 'must not be empty');
  if (!isNullish(article.dealer_description_ru) && typeof article.dealer_description_ru !== 'string') {
    err('article.dealer_description_ru', 'expected a string or null');
  }
  let expectedPath: string | null = null;
  let photoPrefix: string | null = null;
  try {
    expectedPath = articleRelPath(article.brand, codeNorm);
    photoPrefix = `${photoRelDir(article.brand, codeNorm)}/`;
  } catch {
    err('article.brand', 'has no letters or digits');
  }
  if (expectedPath !== null && codeNorm !== '' && relPath !== expectedPath) {
    err('path', `file should be ${expectedPath}`);
  }

  // --- sources -------------------------------------------------------------
  if (!Array.isArray(data.sources)) {
    err('sources', 'expected an array');
    return errors;
  }
  const seenIds = new Set<string>();
  data.sources.forEach((s: unknown, i) => {
    const p = `sources[${i}]`;
    if (!isObj(s)) return err(p, 'expected an object');
    checkKeys(p, s, KEYS.source);
    if (!isNonEmptyString(s.id)) err(`${p}.id`, 'must not be empty');
    else if (seenIds.has(s.id)) err(`${p}.id`, `duplicate id "${s.id}"`);
    else seenIds.add(s.id);
    const host = isHttpUrl(s.url) ? siteOf(s.url as string) : null;
    if (host === null) err(`${p}.url`, 'expected an http(s) URL');
    else if (s.site !== host) err(`${p}.site`, `expected "${host}" (the url host without www.)`);
    if (!(SOURCE_KINDS as readonly unknown[]).includes(s.kind)) {
      err(`${p}.kind`, `expected one of ${SOURCE_KINDS.join(', ')}`);
    }
    if (typeof s.fetched_at !== 'string' || !ISO_UTC.test(s.fetched_at)) err(`${p}.fetched_at`, 'expected ISO-8601 UTC');
    if (!isStringArray(s.gave)) err(`${p}.gave`, 'expected an array of strings');
    if (s.brand !== undefined && !isNonEmptyString(s.brand)) err(`${p}.brand`, 'expected a non-empty string');
  });
  const sources = data.sources.filter(isObj) as unknown as Source[];

  /** Checks a source_ids list: non-empty and every id exists. */
  const checkSourceIds = (path: string, ids: unknown): ids is string[] => {
    if (!isStringArray(ids) || ids.length === 0) {
      err(path, 'needs at least one source id');
      return false;
    }
    const missing = ids.filter((id) => !seenIds.has(id));
    if (missing.length > 0) {
      err(path, `unknown source id ${missing.join(', ')}`);
      return false;
    }
    return true;
  };

  /** null, or { value, source_ids }. */
  const checkSourced = (path: string, v: unknown): boolean => {
    if (v === null) return false;
    if (!isObj(v) || !isNonEmptyString(v.value)) {
      err(path, 'expected null or { value, source_ids }');
      return false;
    }
    checkKeys(path, v, KEYS.sourced);
    checkSourceIds(path, v.source_ids);
    return true;
  };

  // --- names, position, brand, made_in ------------------------------------
  const name = isObj(data.name) ? data.name : null;
  if (!name) err('name', 'expected { en, ru, hy }');
  else checkKeys('name', name, KEYS.name, REQUIRED_NULLABLE.name);
  const hasEn = name ? checkSourced('name.en', name.en ?? null) : false;
  const hasRu = name ? checkSourced('name.ru', name.ru ?? null) : false;
  if (name && !isNullish(name.hy)) {
    const hy = name.hy;
    if (!isObj(hy) || !isNonEmptyString(hy.value) || (hy.translated_from !== 'en' && hy.translated_from !== 'ru')) {
      err('name.hy', 'expected null or { value, translated_from: "en" | "ru" }');
    } else if (!ARMENIAN.test(hy.value)) {
      err('name.hy', 'value must be in Armenian script');
    } else {
      checkKeys('name.hy', hy, KEYS.translated);
    }
  }
  const hasName = hasEn || hasRu;

  checkSourced('position', data.position ?? null);
  checkSourced('made_in', data.made_in ?? null);

  const brand = data.brand;
  let isCarMaker = false;
  if (!isObj(brand)) {
    err('brand', 'expected { name, is_car_maker, country }');
  } else {
    checkKeys('brand', brand, KEYS.brand, REQUIRED_NULLABLE.brand);
    if (!isNonEmptyString(brand.name)) err('brand.name', 'must not be empty');
    if (typeof brand.is_car_maker !== 'boolean') err('brand.is_car_maker', 'expected true or false');
    else isCarMaker = brand.is_car_maker;
    checkSourced('brand.country', brand.country ?? null);
  }
  const verifyCtx = { brand: article.brand, isCarMaker };

  // --- cross_refs ------------------------------------------------------------
  const crossRefs = Array.isArray(data.cross_refs) ? data.cross_refs : null;
  if (!crossRefs) err('cross_refs', 'expected an array');
  const seenRefs = new Set<string>();
  crossRefs?.forEach((r: unknown, i) => {
    const p = `cross_refs[${i}]`;
    if (!isObj(r)) return err(p, 'expected an object');
    checkKeys(p, r, KEYS.crossRef);
    if (!(CROSS_REF_TYPES as readonly unknown[]).includes(r.type)) err(`${p}.type`, 'expected oem or analog');
    if (!isNonEmptyString(r.brand)) err(`${p}.brand`, 'must not be empty');
    if (!isNonEmptyString(r.code)) err(`${p}.code`, 'must not be empty');
    else if (normalizeCode(r.code) === '') err(`${p}.code`, 'has no letters or digits');
    else {
      const expected = normalizeCode(r.code);
      if (r.code_norm !== expected) err(`${p}.code_norm`, `expected "${expected}"`);
      if (isNonEmptyString(r.brand)) {
        const key = `${String(r.type)}|${normalizeBrand(r.brand)}|${expected}`;
        if (seenRefs.has(key)) err(p, 'duplicate cross-ref');
        seenRefs.add(key);
      }
    }
    if (checkSourceIds(`${p}.source_ids`, r.source_ids)) {
      const expected = expectedVerified(sources, r.source_ids, verifyCtx);
      if (r.verified !== expected) err(`${p}.verified`, `expected ${expected} by the verified rule`);
    }
  });

  // --- fitment ---------------------------------------------------------------
  const fitment = Array.isArray(data.fitment) ? data.fitment : null;
  if (!fitment) err('fitment', 'expected an array');
  fitment?.forEach((f: unknown, i) => {
    const p = `fitment[${i}]`;
    if (!isObj(f)) return err(p, 'expected an object');
    checkKeys(p, f, KEYS.fitment);
    if (!isNonEmptyString(f.make)) err(`${p}.make`, 'must not be empty');
    if (!isNonEmptyString(f.model)) err(`${p}.model`, 'must not be empty');
    for (const key of FITMENT_STRINGS) {
      if (!isNullish(f[key]) && typeof f[key] !== 'string') err(`${p}.${key}`, 'expected a string or null');
    }
    for (const key of FITMENT_INTS) {
      const v = f[key];
      if (isNullish(v)) continue;
      if (!Number.isInteger(v)) {
        err(`${p}.${key}`, 'expected an integer or null');
        continue;
      }
      const n = v as number;
      if (key.startsWith('year_') && (n < 1900 || n > 2100)) err(`${p}.${key}`, 'expected 1900-2100');
      if (key.startsWith('month_') && (n < 1 || n > 12)) err(`${p}.${key}`, 'expected 1-12');
      if (!key.startsWith('year_') && !key.startsWith('month_') && n <= 0) err(`${p}.${key}`, 'expected a positive number');
    }
    if (Number.isInteger(f.year_from) && Number.isInteger(f.year_to) && (f.year_from as number) > (f.year_to as number)) {
      err(p, 'year_from is after year_to');
    }
    if (checkSourceIds(`${p}.source_ids`, f.source_ids)) {
      const expected = expectedVerified(sources, f.source_ids, verifyCtx);
      if (f.verified !== expected) err(`${p}.verified`, `expected ${expected} by the verified rule`);
    }
  });

  for (const key of ['fitment_complete', 'cross_refs_complete'] as const) {
    if (data[key] !== undefined && typeof data[key] !== 'boolean') err(key, 'expected true or false');
  }

  // --- photos ----------------------------------------------------------------
  const photos = Array.isArray(data.photos) ? data.photos : null;
  if (!photos) err('photos', 'expected an array');
  if (photos && photos.length > MAX_PHOTOS) err('photos', `at most ${MAX_PHOTOS} photos`);
  photos?.forEach((ph: unknown, i) => {
    const p = `photos[${i}]`;
    if (!isObj(ph)) return err(p, 'expected an object');
    checkKeys(p, ph, KEYS.photo);
    if (typeof ph.file !== 'string' || photoPrefix === null || !ph.file.startsWith(photoPrefix) || ph.file.includes('..')) {
      err(`${p}.file`, `expected a file under ${photoPrefix}`);
    }
    if (!isHttpUrl(ph.image_url)) err(`${p}.image_url`, 'expected an http(s) URL');
    if (typeof ph.source_id !== 'string' || !seenIds.has(ph.source_id)) err(`${p}.source_id`, 'unknown source id');
    if (typeof ph.sha256 !== 'string' || !SHA256.test(ph.sha256)) err(`${p}.sha256`, 'expected 64 lowercase hex chars');
    if (!Number.isInteger(ph.bytes) || (ph.bytes as number) <= 0) err(`${p}.bytes`, 'expected a positive integer');
  });

  // --- notes, searched ---------------------------------------------------------
  if (!isStringArray(data.notes)) err('notes', 'expected an array of strings');
  if (!Array.isArray(data.searched) || data.searched.length === 0) {
    err('searched', 'must list what was searched');
  } else {
    data.searched.forEach((s: unknown, i) => {
      const p = `searched[${i}]`;
      if (!isObj(s)) return err(p, 'expected an object');
      checkKeys(p, s, KEYS.searched);
      if (!isNonEmptyString(s.what)) err(`${p}.what`, 'must not be empty');
      if (typeof s.at !== 'string' || !ISO_UTC.test(s.at)) err(`${p}.at`, 'expected ISO-8601 UTC');
      if (typeof s.useful !== 'boolean') err(`${p}.useful`, 'expected true or false');
    });
  }

  // --- status consistency ------------------------------------------------------
  const nRefs = crossRefs?.length ?? 0;
  const nFit = fitment?.length ?? 0;
  const nPhotos = photos?.length ?? 0;
  if (data.status === 'done' && (!hasName || nRefs + nFit === 0)) {
    err('status', 'done needs a name (en or ru) and at least one cross-ref or fitment row');
  }
  if (data.status === 'partial' && (!hasName || nRefs + nFit > 0)) {
    err('status', 'partial needs a name and no cross-refs or fitment (use done)');
  }
  if (data.status === 'not_found' && (!isNullish(name?.en) || !isNullish(name?.ru) || nRefs + nFit + nPhotos > 0)) {
    err('status', 'not_found must have no names, cross-refs, fitment or photos');
  }

  return errors;
}
