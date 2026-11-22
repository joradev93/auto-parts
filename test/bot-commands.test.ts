import { test } from 'node:test';
import assert from 'node:assert/strict';
import { botCommands, setBotMenu } from '../src/bot/commands.ts';
import { TEXTS } from '../src/bot/texts.ts';

test('the menu has the cart, the orders and, with a phone, the support', () => {
  assert.deepEqual(botCommands('ru', true), [
    { command: 'cart', description: TEXTS.menuCart.ru },
    { command: 'orders', description: TEXTS.menuOrders.ru },
    { command: 'support', description: TEXTS.menuSupport.ru },
  ]);
  assert.deepEqual(botCommands('ru', true).map((c) => c.description), ['Корзина', 'Мои заказы', 'Связаться с нами']);
});

test('no support command without a phone', () => {
  assert.deepEqual(
    botCommands('hy', false).map((c) => c.command),
    ['cart', 'orders'],
  );
});

test('the menu is set per language and once without a language (Armenian)', async () => {
  const calls: unknown[][] = [];
  await setBotMenu({ setMyCommands: async (...a: unknown[]) => void calls.push(a) }, true);
  assert.deepEqual(calls, [
    [botCommands('hy', true), { language_code: 'hy' }],
    [botCommands('ru', true), { language_code: 'ru' }],
    [botCommands('en', true), { language_code: 'en' }],
    [botCommands('hy', true)],
  ]);
});
