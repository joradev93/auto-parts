// The bot menu (Telegram's command list): /cart, /orders and, when the office
// phone is set, /support. /start is not listed: Telegram shows it anyway.
import { TEXTS, type Lang } from './texts.ts';

export interface BotCommand {
  command: string;
  description: string;
}

export function botCommands(lang: Lang, hasSupport: boolean): BotCommand[] {
  const commands = [
    { command: 'cart', description: TEXTS.menuCart[lang] },
    { command: 'orders', description: TEXTS.menuOrders[lang] },
  ];
  if (hasSupport) commands.push({ command: 'support', description: TEXTS.menuSupport[lang] });
  return commands;
}

/** The part of the Bot API that sets the menu (bot.api in main.ts). */
export interface MenuApi {
  setMyCommands(commands: BotCommand[], other?: { language_code: Lang }): Promise<unknown>;
}

const MENU_LANGS: Lang[] = ['hy', 'ru', 'en'];

/** Sets the menu for each customer language, and the Armenian one for all other clients. */
export async function setBotMenu(api: MenuApi, hasSupport: boolean): Promise<void> {
  for (const lang of MENU_LANGS) await api.setMyCommands(botCommands(lang, hasSupport), { language_code: lang });
  await api.setMyCommands(botCommands('hy', hasSupport));
}
