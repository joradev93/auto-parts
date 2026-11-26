// Search by car: make + model + year (+ part type) in our fitment data
// (product_fitment, filled from the enrichment files). Results are cards with
// no dealer code; the bot asks for the VIN or the code to confirm the fit.
// See docs/superpowers/specs/2026-11-18-vehicle-search-design.md.
import type { RowDataPacket } from 'mysql2/promise';
import { modelFamilies } from './model-family.ts';
import { IN_STOCK, OFFER_COLUMNS, OFFER_JOINS, byPrice, toResult, type CodeSearchResult, type Queryable } from './search-by-code.ts';

export interface VehicleQuery {
  make: string;
  model: string;
  year: number;
  /** One of PART_TYPE_NAMES, or null when the customer's word maps to none. */
  partType: string | null;
  chassis?: string | null;
  engine?: string | null;
  modification?: string | null;
  /** front / rear / left / right / upper / lower words. */
  position?: string | null;
}

export type NarrowingFilter = 'chassis' | 'engine' | 'modification';

export interface VehicleSearch {
  /** Offers of products of `partType` that fit the car; cheapest first. */
  offers: CodeSearchResult[];
  /** When `offers` is empty: fitting products without a type (or of any type when partType is null). Names only. */
  candidates: { productId: number; name: string; position: string | null }[];
  /** Customer details that matched no row and were ignored. */
  droppedFilters: NarrowingFilter[];
}

export const VEHICLE_PAGE_SIZE = 10;
export const MAX_CANDIDATES = 30;

// Car makes as customers and the data write them -> one spelling. Not the
// part-brand aliases: KIA and HYUNDAI, AUDI and VOLKSWAGEN are different cars.
const CAR_MAKE_ALIASES: Record<string, string> = {
  VW: 'VOLKSWAGEN',
  MERCEDES: 'MERCEDES-BENZ',
  'MERCEDES BENZ': 'MERCEDES-BENZ',
  MB: 'MERCEDES-BENZ',
  BENZ: 'MERCEDES-BENZ',
  'FORD USA': 'FORD',
  'FORD EUROPE': 'FORD',
  CHEVY: 'CHEVROLET',
};

/** "Toyota (FAW)" -> TOYOTA, "vw" -> VOLKSWAGEN. */
export function canonicalMake(make: string): string {
  const m = make.toUpperCase().replace(/\([^)]*\)/g, ' ').replace(/\s+/g, ' ').trim();
  return CAR_MAKE_ALIASES[m] ?? m;
}

const squash = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, '');

/**
 * True if the customer's chassis code fits a chassis list like
 * "GRN28#, TRN28#" or "GGN15,25,35": "#" and "_" are any one character, and
 * a number-only item reuses the letters of the first item.
 */
export function chassisMatches(list: string, wanted: string): boolean {
  const w = squash(wanted);
  const items = list.split(',').map((s) => s.trim().toUpperCase()).filter(Boolean);
  const prefix = items[0]?.match(/^[A-Z]*/)?.[0] ?? '';
  return items.some((item) => {
    const full = /^\d/.test(item) ? prefix + item : item;
    const pattern = full.replace(/[^A-Z0-9#_]/g, '').replace(/[#_]/g, '.');
    return pattern !== '' && new RegExp(`^${pattern}$`).test(w);
  });
}

const contains = (field: string, wanted: string) => {
  const a = squash(field);
  const b = squash(wanted);
  return b !== '' && (a.includes(b) || b.includes(a));
};

const OPPOSITE: Record<string, string> = { FRONT: 'REAR', REAR: 'FRONT', LEFT: 'RIGHT', RIGHT: 'LEFT', UPPER: 'LOWER', LOWER: 'UPPER' };

/** False when the product text names the opposite side/axle and not the wanted one. */
function positionFits(text: string, position: string): boolean {
  const have = new Set(text.toUpperCase().match(/[A-Z]+/g) ?? []);
  for (const word of position.toUpperCase().match(/[A-Z]+/g) ?? []) {
    const opposite = OPPOSITE[word];
    if (opposite && have.has(opposite) && !have.has(word)) return false;
  }
  return true;
}

interface FitRow {
  product_id: number;
  make: string;
  chassis: string | null;
  engine_code: string | null;
  modification: string | null;
  position: string | null;
}

/** Products whose fitment rows fit the car; optional details narrow, unless they match nothing. */
/**
 * Ways to read the customer's model, best first: as written; without the make
 * in front ("Lexus RX350"); without a trailing generation number ("Camry 55").
 */
function modelReadings(make: string, model: string): string[][] {
  const withoutMake = model.trim().replace(new RegExp(`^${make.trim().replace(/[^\p{L}\p{N}]/gu, '.')}\\s+`, 'iu'), '');
  const withoutNumber = withoutMake.replace(/\s+\d{1,3}$/, '');
  return [model, withoutMake, withoutNumber].map(modelFamilies).filter((f) => f.length > 0);
}

async function fittingProducts(db: Queryable, q: VehicleQuery): Promise<{ ids: number[]; positions: Map<number, string[]>; dropped: NarrowingFilter[] }> {
  let rows: RowDataPacket[] = [];
  for (const families of modelReadings(q.make, q.model)) {
    [rows] = await db.query<RowDataPacket[]>(
      `SELECT DISTINCT f.id, f.product_id, f.make, f.chassis, f.engine_code, f.modification, f.position
         FROM product_fitment_models m
         JOIN product_fitment f ON f.id = m.fitment_id
        WHERE m.model_family IN (?)
          AND (f.year_from IS NULL OR f.year_from <= ?)
          AND (f.year_to IS NULL OR f.year_to >= ?)`,
      [families, q.year, q.year],
    );
    if (rows.length > 0) break;
  }
  if (rows.length === 0) return { ids: [], positions: new Map(), dropped: [] };
  const make = canonicalMake(q.make);
  let fit = (rows as unknown as FitRow[]).filter((r) => canonicalMake(r.make) === make);

  const dropped: NarrowingFilter[] = [];
  // A detail narrows only if it matches at least one row that states that
  // field; otherwise it is probably written another way and is ignored.
  // Rows that do not state the field stay (they may fit).
  const narrow = (
    name: NarrowingFilter,
    wanted: string | null | undefined,
    field: (r: FitRow) => string | null,
    ok: (value: string, w: string) => boolean,
  ) => {
    if (!wanted?.trim()) return;
    const stated = fit.filter((r) => field(r) !== null);
    if (stated.length === 0) return;
    if (!stated.some((r) => ok(field(r)!, wanted))) {
      dropped.push(name);
      return;
    }
    fit = fit.filter((r) => field(r) === null || ok(field(r)!, wanted));
  };
  // The chassis may be a list ("ASA44, ASA42" from a decoded VIN): any code may match.
  const anyChassis = (list: string, wanted: string) => wanted.split(/[,/\s]+/).some((code) => code !== '' && chassisMatches(list, code));
  narrow('chassis', q.chassis, (r) => r.chassis, anyChassis);
  narrow('engine', q.engine, (r) => r.engine_code, contains);
  narrow('modification', q.modification, (r) => r.modification, contains);

  const positions = new Map<number, string[]>();
  for (const r of fit) positions.set(r.product_id, [...(positions.get(r.product_id) ?? []), r.position ?? '']);
  return { ids: [...positions.keys()], positions, dropped };
}

/**
 * Whether one product fits a car by our fitment data: 'unknown' when the
 * product has no fitment rows at all. The same matching as searchByVehicle.
 */
export async function productFitsCar(
  db: Queryable,
  productId: number,
  car: Pick<VehicleQuery, 'make' | 'model' | 'year' | 'engine' | 'chassis'>,
): Promise<'yes' | 'no' | 'unknown'> {
  const [rows] = await db.query<RowDataPacket[]>('SELECT 1 FROM product_fitment WHERE product_id = ? LIMIT 1', [productId]);
  if (rows.length === 0) return 'unknown';
  const { ids } = await fittingProducts(db, { ...car, partType: null });
  return ids.includes(productId) ? 'yes' : 'no';
}

/** Finds parts for a car. See VehicleSearch for what comes back. */
export async function searchByVehicle(db: Queryable, q: VehicleQuery, defaultMarkupPercent: number): Promise<VehicleSearch> {
  const { ids, positions, dropped } = await fittingProducts(db, q);
  if (ids.length === 0) return { offers: [], candidates: [], droppedFilters: dropped };

  const [rows] = await db.query<RowDataPacket[]>(
    `SELECT ${OFFER_COLUMNS}, i.part_type, i.position AS info_position
       FROM products p ${OFFER_JOINS}
      WHERE p.id IN (?) AND ${IN_STOCK}`,
    [ids],
  );
  const position = q.position?.trim();
  const fits = (r: RowDataPacket) =>
    !position ||
    positionFits([r.name_en, r.name_ru, r.info_position, ...(positions.get(r.product_id as number) ?? [])].join(' '), position);
  const inStock = rows.filter(fits);

  const offers =
    q.partType === null
      ? []
      : inStock.filter((r) => r.part_type === q.partType).map((r) => toResult(r, 'vehicle', '', defaultMarkupPercent)).sort(byPrice);
  if (offers.length > 0) return { offers, candidates: [], droppedFilters: dropped };

  const seen = new Set<number>();
  const candidates: VehicleSearch['candidates'] = [];
  for (const r of inStock) {
    const id = r.product_id as number;
    if (seen.has(id) || (q.partType !== null && r.part_type !== null)) continue;
    const name = (r.name_en ?? r.name_ru) as string | null;
    if (!name) continue;
    seen.add(id);
    candidates.push({ productId: id, name, position: (r.info_position as string | null) ?? null });
    if (candidates.length === MAX_CANDIDATES) break;
  }
  return { offers: [], candidates, droppedFilters: dropped };
}

/** In-stock offers of these products as vehicle cards (the AI picked them from candidates). */
export async function offersForProducts(db: Queryable, productIds: number[], defaultMarkupPercent: number): Promise<CodeSearchResult[]> {
  if (productIds.length === 0) return [];
  const [rows] = await db.query<RowDataPacket[]>(
    `SELECT ${OFFER_COLUMNS} FROM products p ${OFFER_JOINS} WHERE p.id IN (?) AND ${IN_STOCK}`,
    [productIds],
  );
  return rows.map((r) => toResult(r, 'vehicle', '', defaultMarkupPercent)).sort(byPrice);
}
