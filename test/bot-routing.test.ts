// Routing of Telegram updates, without network or DB: Telegram API calls are
// captured by an API transformer, search/AI/storage are fakes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Update, UserFromGetMe } from 'grammy/types';
import { newTurnCards } from '../src/ai/tools.ts';
import type { AiTurnResult } from '../src/ai/turn.ts';
import { createBot, type BotDeps } from '../src/bot/bot.ts';
import { DRAFT_PLACEHOLDER, DRAFT_THROTTLE_MS } from '../src/bot/draft.ts';
import { TEXTS } from '../src/bot/texts.ts';
import { ORDER_TEXTS } from '../src/orders/messages.ts';
import type { OrderService } from '../src/orders/service.ts';
import type { VinService } from '../src/vin/service.ts';
import { InlineKeyboard } from 'grammy';
import type { CodeSearchResult } from '../src/search/search-by-code.ts';
import { searchResult } from './fixtures/search-result.ts';

const OFFER: CodeSearchResult = searchResult({ displayCode: '3003435120', dealerTitle: 'Сигнализатор', priceAmd: 840 });

const turn = (over: Partial<AiTurnResult> = {}): AiTurnResult => ({
  outcome: 'ok',
  text: null,
  cards: newTurnCards(),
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
    confirmCar: async (...a) => {
      seen.orders.push(['confirmCar', ...a]);
      return { callbackText: 'Машина сохранена для этого VIN.' };
    },
    ...over,
  };
}

function setup(over: Partial<BotDeps> = {}, orders: Partial<OrderService> = {}, opts: { failDraft?: boolean } = {}) {
  const calls: ApiCall[] = [];
  const seen = {
    searched: [] as string[],
    logged: [] as unknown[],
    cards: [] as unknown[][],
    ai: [] as string[],
    closed: [] as number[],
    orders: [] as unknown[][],
    vin: [] as unknown[][],
  };
  const deps: BotDeps = {
    token: '123:TEST',
    searchByCode: async (code) => {
      seen.searched.push(code);
      return [];
    },
    logSearch: async (e) => {
      seen.logged.push(e);
      return 55;
    },
    sendCard: async (...a) => {
      seen.cards.push(a);
    },
    allowSearch: async () => true,
    runAiTurn: async (_chatId, text) => {
      seen.ai.push(text);
      return turn({ text: 'AI' });
    },
    closeConversations: async (chatId) => {
      seen.closed.push(chatId);
    },
    orders: fakeOrders(seen, orders),
    vin: {
      onVin: async (...a) => {
        seen.vin.push(['onVin', a[1], a[2]]);
        return { text: 'VIN reply', markup: new InlineKeyboard().text('yes', 'v:5:y') };
      },
      onButton: async (...a) => {
        seen.vin.push(['onButton', a[1], a[2]]);
        return { text: '', runAi: true };
      },
      aiText: async (_chatId, text, _lang) => text,
      pendingDelivered: async (chatId) => {
        seen.vin.push(['pendingDelivered', chatId]);
      },
    } satisfies VinService,
    ...over,
  };
  const bot = createBot(deps);
  bot.botInfo = { id: 1, is_bot: true, first_name: 'Test', username: 'test_bot' } as UserFromGetMe;
  let messageId = 900;
  bot.api.config.use(async (_prev, method, payload) => {
    calls.push({ method, payload: payload as Record<string, unknown> });
    if (method === 'sendMessageDraft' && opts.failDraft) {
      return { ok: false, error_code: 400, description: 'Bad Request: drafts are not supported' } as never;
    }
    if (method === 'sendMessage') {
      const chat = { id: (payload as { chat_id: number }).chat_id, type: 'private' };
      return { ok: true, result: { message_id: ++messageId, date: 0, chat } } as never;
    }
    return { ok: true, result: true } as never;
  });
  // Replies the customer keeps: the "thinking" message is deleted, so it is left out here
  // (tests about it read `calls`).
  const isThinking = (t: unknown) => Object.values(TEXTS.thinking).includes(t as string);
  const sent = () => calls.filter((c) => c.method === 'sendMessage' && !isThinking(c.payload.text)).map((c) => c.payload.text);
  return { bot, calls, seen, sent, deps };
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
  assert.deepEqual(seen.cards, [[100, OFFER, 'hy', 55]]);
  assert.equal(calls.filter((c) => c.method === 'sendMessage').length, 0);
  assert.deepEqual(seen.logged, [{ chatId: 100, source: 'direct', query: '300-343-5120', codeNorm: '3003435120', resultsCount: 1 }]);
});

test('code not in stock goes to the AI: typing, text, cards in the AI language', async () => {
  const { bot, calls, seen, sent } = setup({
    runAiTurn: async (_c, text) => {
      seen.ai.push(text);
      return turn({ text: 'Գտա', cards: { ...newTurnCards(), lang: 'ru', offers: [{ result: OFFER, searchLogId: 77 }] } });
    },
  });
  await bot.handleUpdate(textUpdate('ZZT-001'));
  assert.deepEqual(seen.ai, ['ZZT-001']);
  assert.equal(calls[0]?.method, 'sendChatAction');
  assert.deepEqual(sent(), ['Գտա']); // no fallback after content
  assert.deepEqual(seen.cards, [[100, OFFER, 'ru', 77]]); // AI cards carry their search log id
  assert.deepEqual(seen.logged, []); // a miss goes to the AI; its tool logs its own search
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
  assert.deepEqual(seen.orders, [['startOrder', CHAT_INFO, 7, 'hy', null]]);
  assert.ok(calls.some((c) => c.method === 'answerCallbackQuery'));
});

test('old order button without a language uses the client language', async () => {
  const { bot, seen } = setup();
  await bot.handleUpdate(callbackUpdate('order:7'));
  assert.deepEqual(seen.orders, [['startOrder', CHAT_INFO, 7, 'ru', null]]);
});

test('order button with a search log id passes it to startOrder', async () => {
  const { bot, seen } = setup();
  await bot.handleUpdate(callbackUpdate('order:7:hy:55'));
  assert.deepEqual(seen.orders, [['startOrder', CHAT_INFO, 7, 'hy', 55]]);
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

test('limited chat gets the limit text and no search', async () => {
  const { bot, seen, sent } = setup({ allowSearch: async () => false });
  await bot.handleUpdate(textUpdate('300-343-5120'));
  assert.deepEqual(seen.searched, []);
  assert.deepEqual(seen.ai, []);
  assert.deepEqual(sent(), [TEXTS.searchLimit.hy]);
});

test('plain words are not limited: they go to the AI', async () => {
  const { bot, seen } = setup({ allowSearch: async () => false });
  await bot.handleUpdate(textUpdate('barev'));
  assert.deepEqual(seen.ai, ['barev']);
});

test('a free-text message with a year is not blocked by the search limit', async () => {
  const { bot, seen, sent } = setup({ allowSearch: async () => false });
  await bot.handleUpdate(textUpdate('camry 2008'));
  assert.deepEqual(seen.searched, []); // limited: no direct search
  assert.deepEqual(seen.ai, ['camry 2008']);
  assert.ok(!sent().includes(TEXTS.searchLimit.hy));
});

// --- search by car: alert after the cards, "thinking" message --------------------

const VEHICLE_OFFER: CodeSearchResult = searchResult({ match: 'vehicle', displayCode: '', brand: 'FEBEST' });

test('vehicle cards are followed by the VIN/code alert', async () => {
  const { bot, seen, sent } = setup({
    runAiTurn: async () => turn({ text: 'Գտա', cards: { ...newTurnCards(), lang: 'hy', offers: [{ result: VEHICLE_OFFER, searchLogId: 5 }], vehicle: { more: 0, byVin: false } } }),
  });
  await bot.handleUpdate(textUpdate('toyota 4runner 2010 sharavo'));
  assert.deepEqual(seen.cards, [[100, VEHICLE_OFFER, 'hy', 5]]);
  assert.equal(sent().at(-1), TEXTS.vehicleAlert.hy);
});

test('more results add the "more" line to the alert', async () => {
  const { bot, sent } = setup({
    runAiTurn: async () => turn({ cards: { ...newTurnCards(), lang: 'ru', offers: [{ result: VEHICLE_OFFER, searchLogId: 5 }], vehicle: { more: 7, byVin: false } } }),
  });
  await bot.handleUpdate(textUpdate('прадо 2012 тяга стабилизатора', 100, 'ru'));
  assert.equal(sent().at(-1), `${TEXTS.vehicleAlert.ru}\n${TEXTS.moreResults.ru.replace('{n}', '7')}`);
});

test('code cards get no alert', async () => {
  const { bot, sent } = setup({
    runAiTurn: async () => turn({ text: 'ok', cards: { ...newTurnCards(), lang: 'ru', offers: [{ result: OFFER, searchLogId: 5 }] } }),
  });
  await bot.handleUpdate(textUpdate('ZZT-001'));
  assert.ok(!sent().includes(TEXTS.vehicleAlert.ru));
});

test('draft refused: the thinking message is shown and deleted after the answer', async () => {
  const { bot, calls } = setup({}, {}, { failDraft: true });
  await bot.handleUpdate(textUpdate('kalodka'));
  const thinking = calls.findIndex((c) => c.method === 'sendMessage' && c.payload.text === TEXTS.thinking.hy);
  assert.ok(thinking >= 0);
  const del = calls.findIndex((c) => c.method === 'deleteMessage');
  assert.ok(del > thinking);
  assert.equal(calls[del]?.payload.message_id, 901);
});

test('the thinking message is deleted also when the AI turn throws', async () => {
  const { bot, calls, sent } = setup(
    {
      runAiTurn: async () => {
        throw new Error('boom');
      },
    },
    {},
    { failDraft: true },
  );
  await bot.handleUpdate(textUpdate('kalodka'));
  assert.ok(calls.some((c) => c.method === 'deleteMessage'));
  assert.equal(sent().at(-1), TEXTS.aiUnavailable.hy);
});

test('a direct code hit sends no thinking message', async () => {
  const { bot, calls } = setup({ searchByCode: async () => [OFFER] });
  await bot.handleUpdate(textUpdate('300-343-5120'));
  assert.ok(!calls.some((c) => c.payload.text === TEXTS.thinking.hy));
  assert.ok(!calls.some((c) => c.method === 'sendMessageDraft'));
});

// --- AI reply in a Telegram draft (sendMessageDraft) ------------------------------

test('private chat AI turn: draft placeholder first, no thinking message, then the reply', async () => {
  const { bot, calls, sent } = setup();
  await bot.handleUpdate(textUpdate('kalodka'));
  const draft = calls.find((c) => c.method === 'sendMessageDraft');
  assert.equal(draft?.payload.text, DRAFT_PLACEHOLDER);
  assert.equal(draft?.payload.chat_id, 100);
  assert.ok(Number(draft?.payload.draft_id) > 0);
  assert.equal(draft?.payload.can_stop, false); // no "stop" button: the bot does not handle it
  assert.ok(!calls.some((c) => c.payload.text === TEXTS.thinking.hy));
  assert.ok(!calls.some((c) => c.method === 'deleteMessage'));
  assert.deepEqual(sent(), ['AI']);
});

test('streamed text reaches the draft', async () => {
  const { bot, calls } = setup({
    runAiTurn: async (_chatId, _text, hooks) => {
      hooks?.onRoundStart?.();
      await new Promise((resolve) => setTimeout(resolve, DRAFT_THROTTLE_MS + 50));
      hooks?.onText?.('Բա');
      hooks?.onText?.('րև');
      return turn({ text: 'Բարև' });
    },
  });
  await bot.handleUpdate(textUpdate('barev'));
  const drafts = calls.filter((c) => c.method === 'sendMessageDraft').map((c) => c.payload.text);
  assert.equal(drafts[0], DRAFT_PLACEHOLDER);
  assert.ok(drafts.includes('Բա'), JSON.stringify(drafts));
});

test('draft refused: final text and cards are still sent', async () => {
  const { bot, seen, sent } = setup(
    { runAiTurn: async () => turn({ text: 'ok', cards: { ...newTurnCards(), lang: 'hy', offers: [{ result: OFFER, searchLogId: 5 }] } }) },
    {},
    { failDraft: true },
  );
  await bot.handleUpdate(textUpdate('ZZT-001 kalodka'));
  assert.deepEqual(sent(), ['ok']);
  assert.equal(seen.cards.length, 1);
});

test('group chat AI turn uses the thinking message, not a draft', async () => {
  const { bot, calls } = setup();
  await bot.handleUpdate({
    update_id: ++updateId,
    message: {
      message_id: ++updateId,
      date: 0,
      chat: { id: -100, type: 'group', title: 'G' },
      from: { id: 100, is_bot: false, first_name: 'C', language_code: 'hy' },
      text: 'kalodka',
    },
  } as Update);
  assert.ok(!calls.some((c) => c.method === 'sendMessageDraft'));
  assert.ok(calls.some((c) => c.payload.text === TEXTS.thinking.hy));
});

test('a VIN is decoded, never searched as a code or counted', async () => {
  let allowed = 0;
  const { bot, seen, sent, calls } = setup({
    allowSearch: async () => {
      allowed++;
      return true;
    },
  });
  await bot.handleUpdate(textUpdate('JTMBFREV1HJ123456 kalodka'));
  assert.deepEqual(seen.vin, [['onVin', 'JTMBFREV1HJ123456', 'kalodka']]);
  assert.deepEqual(seen.searched, []);
  assert.deepEqual(seen.logged, []);
  assert.equal(allowed, 0);
  assert.deepEqual(seen.ai, []);
  assert.deepEqual(sent(), ['VIN reply']);
  // "typing" first: decoding may wait up to 4 s for NHTSA.
  assert.equal(calls[0]?.method, 'sendChatAction');
  const reply = calls.find((c) => c.method === 'sendMessage');
  assert.ok(reply?.payload.reply_markup);
});

const withNote = (base: VinService): VinService => ({ ...base, aiText: async (_c, t, lang) => `[note${lang ? ` ${lang}` : ''}]\n${t}` });

test('other text goes to the AI with the car note', async () => {
  const probe = setup();
  const { bot, seen } = setup({ vin: withNote(probe.deps.vin) });
  await bot.handleUpdate(textUpdate('kalodka unes?'));
  assert.deepEqual(seen.ai, ['[note]\nkalodka unes?']);
});

test('VIN yes runs the AI with the note and removes the buttons', async () => {
  const probe = setup();
  const { bot, seen, calls } = setup({ vin: withNote(probe.deps.vin) });
  await bot.handleUpdate(callbackUpdate('v:5:y'));
  assert.deepEqual(probe.seen.vin, [['onButton', 5, true], ['pendingDelivered', 100]]);
  assert.deepEqual(seen.ai, ['[note]\n']);
  assert.ok(calls.some((c) => c.method === 'editMessageReplyMarkup'));
  assert.ok(calls.some((c) => c.method === 'answerCallbackQuery'));
});

test('a stale VIN button sends nothing and runs no AI', async () => {
  const { bot, seen, sent } = setup({
    vin: { onVin: async () => ({ text: '' }), onButton: async () => null, aiText: async (_c, t) => t, pendingDelivered: async () => undefined },
  });
  await bot.handleUpdate(callbackUpdate('v:5:n'));
  assert.deepEqual(sent(), []);
  assert.deepEqual(seen.ai, []);
});

test('VIN no: the reply text, no AI', async () => {
  const { bot, seen, sent } = setup({
    vin: { onVin: async () => ({ text: '' }), onButton: async () => ({ text: 'Напишите марку' }), aiText: async (_c, t) => t, pendingDelivered: async () => undefined },
  });
  await bot.handleUpdate(callbackUpdate('v:5:n'));
  assert.deepEqual(sent(), ['Напишите марку']);
  assert.deepEqual(seen.ai, []);
});

test('vehicle cards for the VIN car get the VIN alert', async () => {
  const { bot, sent } = setup({
    runAiTurn: async () =>
      turn({ cards: { ...newTurnCards(), lang: 'ru', offers: [{ result: searchResult({ match: 'vehicle', displayCode: '' }), searchLogId: 5 }], vehicle: { more: 0, byVin: true } } }),
  });
  await bot.handleUpdate(textUpdate('колодки', 100, 'ru'));
  assert.deepEqual(sent(), [TEXTS.vehicleAlertVin.ru]);
});

test('a VIN button error answers with the AI-unavailable text', async () => {
  const original = console.error;
  console.error = () => undefined;
  try {
    const { bot, sent } = setup({
      vin: {
        onVin: async () => ({ text: '' }),
        onButton: async () => {
          throw new Error('db down');
        },
        aiText: async (_c, t) => t,
        pendingDelivered: async () => undefined,
      },
    });
    await bot.handleUpdate(callbackUpdate('v:5:y'));
    assert.deepEqual(sent(), [TEXTS.aiUnavailable.ru]);
  } finally {
    console.error = original;
  }
});

test('admin "car is right" calls confirmCar and updates the buttons', async () => {
  const { bot, seen, calls } = setup();
  await bot.handleUpdate(callbackUpdate('vc:77', 300));
  assert.deepEqual(seen.orders, [['confirmCar', 300, 77]]);
  assert.ok(calls.some((c) => c.method === 'editMessageReplyMarkup'));
  const answer = calls.find((c) => c.method === 'answerCallbackQuery');
  assert.equal(answer?.payload.text, 'Машина сохранена для этого VIN.');
});

test('a refused "car is right" changes no buttons', async () => {
  const { bot, calls } = setup({}, { confirmCar: async () => ({ callbackText: 'Нет доступа' }) });
  await bot.handleUpdate(callbackUpdate('vc:77', 300));
  assert.ok(!calls.some((c) => c.method === 'editMessageReplyMarkup'));
});

test('an answered order keeps the buttons the service returns', async () => {
  const markup = new InlineKeyboard().text('✅ Машина верная', 'vc:77');
  const { bot, calls } = setup({}, { answer: async () => ({ callbackText: 'ok', pressedSuffix: '✅ Принят', markup }) });
  await bot.handleUpdate(callbackUpdate('da:77', 300));
  const edit = calls.find((c) => c.method === 'editMessageText');
  assert.ok(JSON.stringify(edit?.payload.reply_markup).includes('vc:77'));
});

test('the text sent with the VIN is marked delivered only after a good AI turn', async () => {
  const ok = setup();
  await ok.bot.handleUpdate(textUpdate('kalodka'));
  assert.deepEqual(ok.seen.vin, [['pendingDelivered', 100]]);
  const failed = setup({ runAiTurn: async () => turn({ outcome: 'error' }) });
  await failed.bot.handleUpdate(textUpdate('kalodka'));
  assert.deepEqual(failed.seen.vin, []);
});

test('a VIN reply that asks for the AI runs it with the note', async () => {
  const probe = setup();
  const { bot, seen } = setup({ vin: { ...withNote(probe.deps.vin), onVin: async () => ({ text: '', runAi: true }) } });
  await bot.handleUpdate(textUpdate('JTMBFREV1HJ123456 filtr', 100, 'ru'));
  assert.deepEqual(seen.ai, ['[note]\n']);
});

test('no draft update after the reply starts, even while slow cards are sent', async () => {
  const { bot, calls } = setup({
    runAiTurn: async (_chatId, _text, hooks) => {
      await new Promise((resolve) => setTimeout(resolve, DRAFT_THROTTLE_MS + 50));
      hooks?.onText?.('Գտ'); // pushed at once
      hooks?.onText?.('ա'); // throttled: would fire ~500 ms later
      return turn({ text: 'Գտա', cards: { ...newTurnCards(), lang: 'hy', offers: [{ result: OFFER, searchLogId: 5 }] } });
    },
    sendCard: async () => {
      await new Promise((resolve) => setTimeout(resolve, DRAFT_THROTTLE_MS + 100));
    },
  });
  await bot.handleUpdate(textUpdate('kalodka'));
  const reply = calls.findIndex((c) => c.method === 'sendMessage');
  assert.ok(reply >= 0);
  const lateDrafts = calls.slice(reply).filter((c) => c.method === 'sendMessageDraft');
  assert.deepEqual(lateDrafts, []);
});

test('after "yes" the AI and the thinking text use the language of the VIN text', async () => {
  const probe = setup();
  const { bot, seen } = setup({ vin: { ...withNote(probe.deps.vin), onButton: async () => ({ text: '', runAi: true, lang: 'en' }) } });
  await bot.handleUpdate(callbackUpdate('v:5:y'));
  assert.deepEqual(seen.ai, ['[note en]\n']);
});

test('free text reaches the VIN note with the Telegram client language', async () => {
  const probe = setup();
  const langs: unknown[] = [];
  const vin: VinService = { ...probe.deps.vin, aiText: async (_c, t, _yes, clientLang) => (langs.push(clientLang), t) };
  const { bot } = setup({ vin });
  await bot.handleUpdate(textUpdate('Yuan Plus', 100, 'ru'));
  assert.deepEqual(langs, ['ru']);
});
