// What a cart line remembers about the customer's search and car, computed
// when the card button is pressed. It decides what the customer sees of the
// part later (see customerPartLines): an analog keeps the code the customer
// typed, and a line not confirmed by a search of this chat gets only our own
// name, never the dealer article or description.
import { cardTitle } from '../bot/format.ts';
import type { Lang } from '../bot/texts.ts';
import { getOfferProductId, getProductNames, getSearchLog } from '../orders/order-store.ts';
import { searchByCode, type Queryable } from '../search/search-by-code.ts';
import { getChatVehicle } from '../vin/vin-store.ts';
import type { LineSearch } from './cart-store.ts';

export type OwnSearch = NonNullable<Awaited<ReturnType<typeof getSearchLog>>> & { searchLogId: number };

/** The customer's own search of this chat, or null (old card, unknown id, another chat). */
export async function ownSearch(db: Queryable, chatId: number, searchLogId: number | null): Promise<OwnSearch | null> {
  if (searchLogId === null) return null;
  const log = await getSearchLog(db, searchLogId);
  return log && log.chatId === chatId ? { ...log, searchLogId } : null;
}

function pickName(names: { hy: string | null; ru: string | null; en: string | null }, lang: Lang): string | null {
  return names[lang] ?? names.ru ?? names.en;
}

/** Our own (enrichment) name of the offer's product, or null. */
async function ourName(db: Queryable, offerId: number, lang: Lang): Promise<string | null> {
  const productId = await getOfferProductId(db, offerId);
  return productId === null ? null : pickName(await getProductNames(db, productId), lang);
}

/**
 * How the pressed card matched the customer's search (the same search run
 * again, this offer picked out) and which car the line is for:
 * - a search by car: that search's VIN car, else the search text as the car;
 * - any other line: the chat's confirmed VIN car, if any.
 * No search of this chat, or the offer is not in its results: exact, our name only.
 */
export async function lineSearch(
  db: Queryable,
  chatId: number,
  lang: Lang,
  offerId: number,
  searchLogId: number | null,
  now: Date,
  defaultMarkupPercent: number,
): Promise<LineSearch> {
  const log = await ownSearch(db, chatId, searchLogId);
  if (log?.source === 'vehicle') {
    // Found by car: the customer wrote no code; the log text says which car.
    const text = log.query.trim();
    return {
      searchLogId: log.searchLogId,
      searchedCode: text,
      matchKind: 'vehicle',
      customerTitle: await ourName(db, offerId, lang),
      chatVehicleId: log.chatVehicleId,
      carText: log.chatVehicleId === null ? text : null,
    };
  }

  const car = await getChatVehicle(db, chatId, now);
  const chatVehicleId = car?.status === 'confirmed' ? car.id : null;
  if (log) {
    const r = (await searchByCode(db, log.query, defaultMarkupPercent, log.brand)).find((x) => x.offerId === offerId);
    if (r) {
      return {
        searchLogId: log.searchLogId,
        searchedCode: r.match === 'exact' ? log.query.trim() : r.displayCode,
        matchKind: r.match,
        // Exact: our name, else the dealer description (the customer searched this article).
        customerTitle: cardTitle(r, lang),
        chatVehicleId,
        carText: null,
      };
    }
  }
  return {
    searchLogId: null,
    searchedCode: null,
    matchKind: 'exact',
    customerTitle: await ourName(db, offerId, lang),
    chatVehicleId,
    carText: null,
  };
}
