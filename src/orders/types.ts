// Types shared by the cart and order services and the bot.
import type { InlineKeyboard } from 'grammy';
import type { Lang } from '../bot/texts.ts';
import type { CodeSearchResult, Queryable } from '../search/search-by-code.ts';
import type { Markup } from './messages.ts';

export interface ChatInfo {
  chatId: number;
  lang: Lang; // used only when there is no order yet
  name: string | null;
  username: string | null;
}

export type MessageInput = { kind: 'text'; text: string } | { kind: 'contact'; phone: string } | { kind: 'nonText' };

/** Telegram as the services see it; tests use a fake one. */
export interface Sender {
  /** Sends a message and returns its message_id; throws on a Telegram error. */
  send(chatId: number, text: string, markup?: Markup): Promise<number>;
  /** Replaces the text and buttons of a message the bot sent; throws on a Telegram error. */
  edit(chatId: number, messageId: number, text: string, markup?: InlineKeyboard): Promise<void>;
  /** Sends a search result card (photo or text) with its "Add to cart" button. */
  sendCard(chatId: number, r: CodeSearchResult, lang: Lang, searchLogId: number | null): Promise<void>;
}

/** Tells the staff (Jora) about a newly placed order. */
export interface PlacedNotifier {
  notifyPlaced(orderId: number): Promise<void>;
}

export interface OrderServiceDeps {
  db: Queryable;
  tx: <T>(fn: (db: Queryable) => Promise<T>) => Promise<T>;
  sender: Sender;
  now: () => Date;
  defaultMarkupPercent: number;
  adminLinkSecret: string | null;
  /** Office phone for the support line (SUPPORT_PHONE); null: no support line. */
  supportPhone: string | null;
}
