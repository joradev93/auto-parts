// Telegram file_id of each generated card image, per bot (a file_id works
// only for the bot that uploaded it). Table: migrations/010_card_images.sql.
import type { RowDataPacket } from 'mysql2/promise';
import type { Queryable } from '../search/search-by-code.ts';

export async function getCardFileId(db: Queryable, botId: number, hash: string): Promise<string | null> {
  const [rows] = await db.query<RowDataPacket[]>(
    'SELECT telegram_file_id FROM card_images WHERE bot_id = ? AND content_hash = ?',
    [botId, hash],
  );
  return (rows[0]?.telegram_file_id as string | undefined) ?? null;
}

export async function storeCardFileId(db: Queryable, botId: number, hash: string, fileId: string): Promise<void> {
  await db.query(
    `INSERT INTO card_images (bot_id, content_hash, telegram_file_id) VALUES (?, ?, ?)
     ON DUPLICATE KEY UPDATE telegram_file_id = VALUES(telegram_file_id)`,
    [botId, hash, fileId],
  );
}

export async function deleteCardFileId(db: Queryable, botId: number, hash: string): Promise<void> {
  await db.query('DELETE FROM card_images WHERE bot_id = ? AND content_hash = ?', [botId, hash]);
}
