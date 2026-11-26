// Which part each sent search card showed (card_messages). A reply to a card
// tells the AI the exact part, and check_fit works only for parts shown in the
// chat. The AI gets only the safe fields of the part (partItem), never the
// dealer article, description, cross-references or fitment.
import type { RowDataPacket } from 'mysql2/promise';
import { partItem, partRef } from '../bot/format.ts';
import type { Lang } from '../bot/texts.ts';
import { OFFER_COLUMNS, OFFER_JOINS, toResult, type Queryable } from '../search/search-by-code.ts';

export async function rememberCard(db: Queryable, chatId: number, messageId: number, offerId: number): Promise<void> {
  await db.query('INSERT IGNORE INTO card_messages (telegram_chat_id, message_id, offer_id) VALUES (?, ?, ?)', [
    chatId,
    messageId,
    offerId,
  ]);
}

/** The offer a card message of this chat showed, or null. */
export async function cardOffer(db: Queryable, chatId: number, messageId: number): Promise<number | null> {
  const [rows] = await db.query<RowDataPacket[]>(
    'SELECT offer_id FROM card_messages WHERE telegram_chat_id = ? AND message_id = ?',
    [chatId, messageId],
  );
  return rows[0] ? (rows[0].offer_id as number) : null;
}

/** True when this chat was shown a card of the offer. */
export async function wasShown(db: Queryable, chatId: number, offerId: number): Promise<boolean> {
  const [rows] = await db.query<RowDataPacket[]>(
    'SELECT 1 FROM card_messages WHERE telegram_chat_id = ? AND offer_id = ? LIMIT 1',
    [chatId, offerId],
  );
  return rows.length > 0;
}

/**
 * The AI line for a reply to one of our cards: the part ref and its safe
 * details, as JSON. Null when the message is not a remembered card (or its
 * offer is gone). Built as a "vehicle" result, which carries no dealer
 * article and no dealer description.
 */
export async function repliedCardNote(db: Queryable, chatId: number, messageId: number, lang: Lang): Promise<string | null> {
  const offerId = await cardOffer(db, chatId, messageId);
  if (offerId === null) return null;
  const [rows] = await db.query<RowDataPacket[]>(`SELECT ${OFFER_COLUMNS} FROM products p ${OFFER_JOINS} WHERE o.id = ?`, [offerId]);
  if (!rows[0]) return null;
  const r = toResult(rows[0], 'vehicle', '', 0);
  return `[The customer replied to our card of part ${partRef(r)}: ${JSON.stringify(partItem(r, lang))}]\n`;
}
