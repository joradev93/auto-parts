// Limits code searches per chat, so the bot cannot be used to copy our data
// (which codes we have, as which brands, at what price) by bulk queries.
// Counts come from search_log; admin chats are not limited. The admin chat
// gets one notice per chat per UTC day when a chat hits the limit.
import type { ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import type { SearchLimits } from '../config.ts';
import type { Queryable } from './search-by-code.ts';

export interface SearchGuard {
  /** True if the chat may search now. `who` only enriches the admin notice. */
  allow(chatId: number, who?: { name: string | null; username: string | null }): Promise<boolean>;
}

export interface SearchGuardDeps {
  db: Queryable;
  now: () => Date;
  limits: SearchLimits;
  notifyAdmins: (text: string) => Promise<void>;
}

const HOUR_MS = 60 * 60_000;

export function createSearchGuard(deps: SearchGuardDeps): SearchGuard {
  const { db, now, limits, notifyAdmins } = deps;
  return {
    async allow(chatId, who) {
      const [admin] = await db.query<RowDataPacket[]>('SELECT 1 FROM admins WHERE telegram_chat_id = ?', [chatId]);
      if (admin.length > 0) return true;

      const t = now();
      const [rows] = await db.query<RowDataPacket[]>(
        `SELECT COALESCE(SUM(created_at > ?), 0) AS hour, COUNT(*) AS day
           FROM search_log WHERE telegram_chat_id = ? AND created_at > ?`,
        [new Date(t.getTime() - HOUR_MS), chatId, new Date(t.getTime() - 24 * HOUR_MS)],
      );
      const hour = Number(rows[0]?.hour ?? 0);
      const day = Number(rows[0]?.day ?? 0);
      if (hour < limits.perHour && day < limits.perDay) return true;

      const [res] = await db.query<ResultSetHeader>(
        'INSERT IGNORE INTO search_limit_notices (telegram_chat_id, day) VALUES (?, ?)',
        [chatId, t.toISOString().slice(0, 10)],
      );
      if (res.affectedRows === 1) {
        const person = [who?.name, who?.username ? `@${who.username}` : null].filter(Boolean).join(' ');
        await notifyAdmins(
          `🚫 Որոնման սահմանաչափ․ չատ ${chatId}${person ? ` (${person})` : ''} — ${hour} ժամում, ${day} օրում ` +
            `(սահմանաչափ՝ ${limits.perHour}/${limits.perDay})։`,
        ).catch((err) => console.error('Failed to notify admins about the search limit:', err));
      }
      return false;
    },
  };
}
