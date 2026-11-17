// Routing of Telegram updates, without network or DB: Telegram API calls are
// captured by an API transformer, search/AI/storage are fakes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Update, UserFromGetMe } from 'grammy/types';
import type { AiTurnResult } from '../src/ai/turn.ts';
import { createBot, type BotDeps } from '../src/bot/bot.ts';
import { formatCard } from '../src/bot/format.ts';
import { TEXTS } from '../src/bot/texts.ts';
import { ORDER_TEXTS } from '../src/orders/messages.ts';
import type { OrderService } from '../src/orders/service.ts';
import type { CodeSearchResult } from '../src/search/search-by-code.ts';

const OFFER: CodeSearchResult = { offerId: 7, brand: 'MEYLE', codeRaw: '3003435120', title: 'Сигнализатор', priceAmd: 840 };

const turn = (over: Partial<AiTurnResult> = {}): AiTurnResult => ({
  outcome: 'ok',
  text: null,
  cards: { lang: null, offers: [] },
  toolCalls: [],
  usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 },
  ...over,
});

interface ApiCall {
  method: string;
  payload: Record<string, unknown>;
}

function fakeOrders(seen: { orders: unknown[][] }, over: Partial<OrderService> = {}): OrderService {
  return {
    startOrder: async (...a) => {
      seen.orders.push(['startOrder', ...a]);
    },
    handleMessage: async (...a) => {
      seen.orders.push(['handleMessage', ...a]);
      return false;
    },
    handleButton: async (...a) => {
      seen.orders.push(['handleButton', ...a]);
      return undefined;
    },
    answer: async (...a) => {
      seen.orders.push(['answer', ...a]);
      return { callbackText: 'ok' };
    },
    cancelDrafts: async (...a) => {
      seen.orders.push(['cancelDrafts', ...a]);
    },
    linkFromStart: async (...a) => {
      seen.orders.push(['linkFromStart', ...a]);
      return null;
    },
    sendReminders: async () => undefined,
    ...over,
  };
}

function setup(over: Partial<BotDeps> = {}, orders: Partial<OrderService> = {}) {
  const calls: ApiCall[] = [];
  const seen = {
    searched: [] as string[],
    logged: [] as unknown[],
    ai: [] as string[],
    closed: [] as number[],
    orders: [] as unknown[][],
  };
  const deps: BotDeps = {
    token: '123:TEST',
    searchByCode: async (code) => {
      seen.searched.push(code);
      return [];
    },
    logSearch: async (e) => {
      seen.logged.push(e);
    },
    runAiTurn: async (_chatId, text) => {
      seen.ai.push(text);
      return turn({ text: 'AI' });
    },
    closeConversations: async (chatId) => {
      seen.closed.push(chatId);
    },
    orders: fakeOrders(seen, orders),
    ...over,
  };
  const bot = createBot(deps);
  bot.botInfo = { id: 1, is_bot: true, first_name: 'Test', username: 'test_bot' } as UserFromGetMe;
  bot.api.config.use(async (_prev, method, payload) => {
    calls.push({ method, payload: payload as Record<string, unknown> });
    return { ok: true, result: true } as never;
  });
  const sent = () => calls.filter((c) => c.method === 'sendMessage').map((c) => c.payload.text);
  return { bot, calls, seen, sent };
}

let updateId = 0;
const base = (chatId: number, lang: string) => ({
  message_id: ++updateId,
  date: 0,
  chat: { id: chatId, type: 'private' as const, first_name: 'C' },
  from: { id: chatId, is_bot: false, first_name: 'C', language_code: lang },
});
const textUpdate = (text: string, chatId = 100, lang = 'hy'): Update =>
  ({ update_id: ++updateId, message: { ...base(chatId, lang), text } }) as Update;
const startUpdate = (chatId = 100): Update =>
  ({
    update_id: ++updateId,
    message: { ...base(chatId, 'hy'), text: '/start', entities: [{ type: 'bot_command', offset: 0, length: 6 }] },
  }) as Update;
const stickerUpdate = (chatId = 100): Update =>
  ({
    update_id: ++updateId,
    message: { ...base(chatId, 'ru'), sticker: { file_id: 'x', file_unique_id: 'x', type: 'regular', width: 1, height: 1, is_animated: false, is_video: false } },
  }) as Update;
const callbackUpdate = (data: string, chatId = 100, lang = 'ru'): Update =>
  ({
    update_id: ++updateId,
    callback_query: {
      id: 'cb1',
      chat_instance: 'ci',
      data,
      from: { id: chatId, is_bot: false, first_name: 'C', last_name: 'D', username: 'cd', language_code: lang },
      message: { ...base(chatId, lang), text: 'card' },
    },
  }) as Update;
const startWith = (payload: string, chatId = 100): Update =>
  ({
    update_id: ++updateId,
    message: {
      ...base(chatId, 'hy'),
      text: `/start ${payload}`,
      entities: [{ type: 'bot_command', offset: 0, length: 6 }],
    },
  }) as Update;
const contactUpdate = (chatId = 100): Update =>
  ({
    update_id: ++updateId,
    message: { ...base(chatId, 'ru'), contact: { phone_number: '37491123456', first_name: 'C', user_id: chatId } },
  }) as Update;

test('bare code in stock: cards without AI', async () => {
  const { bot, calls, seen } = setup({ searchByCode: async () => [OFFER] });
  await bot.handleUpdate(textUpdate('300-343-5120'));
  assert.deepEqual(seen.ai, []);
  const card = calls.find((c) => c.method === 'sendMessage')!;
  assert.equal(card.payload.text, formatCard(OFFER, 'hy'));
  assert.match(JSON.stringify(card.payload.reply_markup), /"order:7:hy"/);
  assert.deepEqual(seen.logged, [{ chatId: 100, source: 'direct', query: '300-343-5120', codeNorm: '3003435120', resultsCount: 1 }]);
});

test('code not in stock goes to the AI: typing, text, cards in the AI language', async () => {
  const { bot, calls, seen, sent } = setup({
    runAiTurn: async (_c, text) => {
      seen.ai.push(text);
      return turn({ text: 'Գտա', cards: { lang: 'ru', offers: [OFFER] } });
    },
  });
  await bot.handleUpdate(textUpdate('ZZT-001'));
  assert.deepEqual(seen.ai, ['ZZT-001']);
  assert.equal(calls[0]?.method, 'sendChatAction');
  assert.deepEqual(sent(), ['Գտա', formatCard(OFFER, 'ru')]); // no fallback after content
  assert.equal(seen.logged.length, 1); // has a digit -> logged as a miss
});

test('plain words: not logged as a code search, answered by the AI', async () => {
  const { bot, seen } = setup();
  await bot.handleUpdate(textUpdate('barev'));
  assert.deepEqual(seen.logged, []);
  assert.deepEqual(seen.ai, ['barev']);
});

test('Armenian text skips the code search', async () => {
  const { bot, seen } = setup();
  await bot.handleUpdate(textUpdate('արգելակային թիթեղներ'));
  assert.deepEqual(seen.searched, []);
  assert.deepEqual(seen.ai, ['արգելակային թիթեղներ']);
});

test('daily limit: limit text', async () => {
  const { bot, sent } = setup({ runAiTurn: async () => turn({ outcome: 'limit' }) });
  await bot.handleUpdate(textUpdate('kalodka'));
  assert.deepEqual(sent(), [TEXTS.aiLimit.hy]);
});

test('AI error or crash: the customer still gets a reply', async () => {
  const failed = setup({ runAiTurn: async () => turn({ outcome: 'error' }) });
  await failed.bot.handleUpdate(textUpdate('kalodka'));
  assert.deepEqual(failed.sent(), [TEXTS.aiUnavailable.hy]);

  const crashed = setup({
    runAiTurn: async () => {
      throw new Error('db down');
    },
  });
  await crashed.bot.handleUpdate(textUpdate('kalodka'));
  assert.deepEqual(crashed.sent(), [TEXTS.aiUnavailable.hy]);
});

test('sticker: text-only reply', async () => {
  const { bot, sent, seen } = setup();
  await bot.handleUpdate(stickerUpdate());
  assert.deepEqual(sent(), [TEXTS.textOnly.ru]);
  assert.deepEqual(seen.ai, []);
});

test('/start closes the conversation and greets, even if closing fails', async () => {
  const ok = setup();
  await ok.bot.handleUpdate(startUpdate());
  assert.deepEqual(ok.seen.closed, [100]);
  assert.deepEqual(ok.seen.orders, [['cancelDrafts', 100]]);
  assert.deepEqual(ok.sent(), [TEXTS.start.hy]);
  assert.deepEqual(ok.seen.ai, []);

  const failing = setup(
    {
      closeConversations: async () => {
        throw new Error('db down');
      },
    },
    {
      cancelDrafts: async () => {
        throw new Error('db down');
      },
    },
  );
  await failing.bot.handleUpdate(startUpdate());
  assert.deepEqual(failing.sent(), [TEXTS.start.hy]);
});

const CHAT_INFO = { chatId: 100, lang: 'ru', name: 'C D', username: 'cd' };
const CHAT_INFO_NO_LAST = { chatId: 100, lang: 'ru', name: 'C', username: null };

test('order button starts the order in the card language', async () => {
  const { bot, calls, seen } = setup();
  await bot.handleUpdate(callbackUpdate('order:7:hy'));
  assert.deepEqual(seen.orders, [['startOrder', CHAT_INFO, 7, 'hy']]);
  assert.ok(calls.some((c) => c.method === 'answerCallbackQuery'));
});

test('old order button without a language uses the client language', async () => {
  const { bot, seen } = setup();
  await bot.handleUpdate(callbackUpdate('order:7'));
  assert.deepEqual(seen.orders, [['startOrder', CHAT_INFO, 7, 'ru']]);
});

test('active draft takes text before search and AI', async () => {
  const { bot, seen } = setup({}, {
    handleMessage: async (...a) => {
      seen.orders.push(['handleMessage', ...a]);
      return true;
    },
  });
  await bot.handleUpdate(textUpdate('ZZT-001', 100, 'ru'));
  assert.deepEqual(seen.orders, [['handleMessage', CHAT_INFO_NO_LAST, { kind: 'text', text: 'ZZT-001' }]]);
  assert.deepEqual(seen.searched, []);
  assert.deepEqual(seen.ai, []);
});

test('no draft: text goes to search and AI as before', async () => {
  const { bot, seen } = setup();
  await bot.handleUpdate(textUpdate('ZZT-001'));
  assert.equal(seen.orders.length, 1);
  assert.deepEqual(seen.searched, ['ZZT001']);
  assert.deepEqual(seen.ai, ['ZZT-001']);
});

test('contact goes to the order flow; unhandled contact gets textOnly', async () => {
  const { bot, seen, sent } = setup();
  await bot.handleUpdate(contactUpdate());
  assert.deepEqual(seen.orders, [['handleMessage', CHAT_INFO_NO_LAST, { kind: 'contact', phone: '37491123456' }]]);
  assert.deepEqual(sent(), [TEXTS.textOnly.ru]);
});

test('sticker during a draft goes to the order flow', async () => {
  const { bot, seen, sent } = setup({}, {
    handleMessage: async (...a) => {
      seen.orders.push(['handleMessage', ...a]);
      return true;
    },
  });
  await bot.handleUpdate(stickerUpdate());
  assert.deepEqual(seen.orders[0]?.[2], { kind: 'nonText' });
  assert.deepEqual(sent(), []);
});

test('customer button', async () => {
  const { bot, calls, seen } = setup({}, {
    handleButton: async (...a) => {
      seen.orders.push(['handleButton', ...a]);
      return 'stale';
    },
  });
  await bot.handleUpdate(callbackUpdate('o:57:q2'));
  assert.deepEqual(seen.orders, [['handleButton', CHAT_INFO, 57, 'q2', undefined]]);
  assert.equal(calls.find((c) => c.method === 'answerCallbackQuery')?.payload.text, 'stale');
});

test('Confirm button passes the summary key', async () => {
  const { bot, seen } = setup();
  await bot.handleUpdate(callbackUpdate('o:57:ok:0a1b2c3d'));
  assert.deepEqual(seen.orders, [['handleButton', CHAT_INFO, 57, 'ok', '0a1b2c3d']]);
});

test('dealer button edits the pressed message', async () => {
  const { bot, calls, seen } = setup({}, {
    answer: async (...a) => {
      seen.orders.push(['answer', ...a]);
      return { callbackText: '✅ Принят', pressedSuffix: '✅ Принят' };
    },
  });
  await bot.handleUpdate(callbackUpdate('da:57'));
  assert.deepEqual(seen.orders, [['answer', 100, 57, 'accepted']]);
  const edit = calls.find((c) => c.method === 'editMessageText');
  assert.equal(edit?.payload.text, 'card\n\n✅ Принят');
  assert.equal(edit?.payload.reply_markup, undefined);
  assert.equal(calls.find((c) => c.method === 'answerCallbackQuery')?.payload.text, '✅ Принят');

  const noEdit = setup();
  await noEdit.bot.handleUpdate(callbackUpdate('dr:57'));
  assert.deepEqual(noEdit.seen.orders, [['answer', 100, 57, 'rejected']]);
  assert.equal(noEdit.calls.some((c) => c.method === 'editMessageText'), false);
});

test('/start with a link payload', async () => {
  const linked = setup({}, {
    linkFromStart: async (...a) => {
      linked.seen.orders.push(['linkFromStart', ...a]);
      return 'linked';
    },
  });
  await linked.bot.handleUpdate(startWith('admin_x'));
  assert.deepEqual(linked.seen.orders, [['linkFromStart', 100, 'admin_x']]);
  assert.deepEqual(linked.sent(), ['linked']);
  assert.deepEqual(linked.seen.closed, []);

  const plain = setup();
  await plain.bot.handleUpdate(startWith('hello'));
  assert.deepEqual(plain.seen.orders, [['linkFromStart', 100, 'hello'], ['cancelDrafts', 100]]);
  assert.deepEqual(plain.sent(), [TEXTS.start.hy]);
});

test('/start link payload in a group is ignored', async () => {
  const { bot, seen, sent } = setup();
  await bot.handleUpdate({
    update_id: ++updateId,
    message: {
      message_id: ++updateId,
      date: 0,
      chat: { id: -100, type: 'group', title: 'G' },
      from: { id: 100, is_bot: false, first_name: 'C', language_code: 'hy' },
      text: '/start admin_x',
      entities: [{ type: 'bot_command', offset: 0, length: 6 }],
    },
  } as Update);
  assert.ok(!seen.orders.some((c) => c[0] === 'linkFromStart'));
  assert.deepEqual(sent(), [TEXTS.start.hy]);
});

test('order flow DB error on a text message: error text, no search or AI', async () => {
  const { bot, seen, sent } = setup({}, {
    handleMessage: async () => {
      throw new Error('db down');
    },
  });
  await bot.handleUpdate(textUpdate('Ереван, Комитас 5', 100, 'ru'));
  assert.deepEqual(sent(), [ORDER_TEXTS.error.ru]);
  assert.deepEqual(seen.searched, []);
  assert.deepEqual(seen.ai, []);
});

test('order flow DB error on a sticker: error text', async () => {
  const { bot, sent } = setup({}, {
    handleMessage: async () => {
      throw new Error('db down');
    },
  });
  await bot.handleUpdate(stickerUpdate());
  assert.deepEqual(sent(), [ORDER_TEXTS.error.ru]);
});

test('order flow error: the customer gets the error text and the callback is answered', async () => {
  const { bot, calls, sent } = setup({}, {
    handleButton: async () => {
      throw new Error('db down');
    },
  });
  await bot.handleUpdate(callbackUpdate('o:57:q2'));
  assert.ok(calls.some((c) => c.method === 'answerCallbackQuery'));
  assert.deepEqual(sent(), [ORDER_TEXTS.error.ru]);
});

test('messages of one chat run in order, other chats run in parallel', async () => {
  const events: string[] = [];
  const { bot } = setup({
    runAiTurn: async (chatId, text) => {
      events.push(`start ${chatId} ${text}`);
      await new Promise((r) => setTimeout(r, text === 'slow' ? 50 : 5));
      events.push(`end ${chatId} ${text}`);
      return turn({ text: 'ok' });
    },
  });
  await Promise.all([
    bot.handleUpdate(textUpdate('slow', 1)),
    bot.handleUpdate(textUpdate('second', 1)),
    bot.handleUpdate(textUpdate('other', 2)),
  ]);
  // Chat 1: "second" starts only after "slow" ended.
  assert.ok(events.indexOf('start 1 second') > events.indexOf('end 1 slow'), events.join(', '));
  // Chat 2 does not wait for chat 1.
  assert.ok(events.indexOf('end 2 other') < events.indexOf('end 1 slow'), events.join(', '));
});
