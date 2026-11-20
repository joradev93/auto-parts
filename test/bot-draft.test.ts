// The Telegram draft that shows an AI reply while it is generated: placeholder,
// throttled updates, reset between API rounds, keep-alive, and errors that
// never reach the customer. Timers are mocked.
import { afterEach, beforeEach, mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { DRAFT_KEEPALIVE_MS, DRAFT_MAX_CHARS, DRAFT_PLACEHOLDER, DRAFT_THROTTLE_MS, createDraftStreamer } from '../src/bot/draft.ts';

const P = DRAFT_PLACEHOLDER;

beforeEach(() => {
  mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'] });
});
afterEach(() => {
  mock.timers.reset();
});

/** Lets the streamer's promise callbacks run. */
const flush = () => new Promise<void>((resolve) => setImmediate(resolve));

function recorder(fail: (n: number) => boolean = () => false) {
  const sent: string[] = [];
  const send = async (text: string) => {
    sent.push(text);
    if (fail(sent.length)) throw new Error('Bad Request');
    return true;
  };
  return { sent, send };
}

test('timings are the agreed ones', () => {
  assert.equal(DRAFT_THROTTLE_MS, 500);
  assert.equal(DRAFT_KEEPALIVE_MS, 20_000);
});

test('start sends the 🤔 placeholder and reports success', async () => {
  const { sent, send } = recorder();
  const d = createDraftStreamer(send);
  assert.equal(await d.start(), true);
  assert.deepEqual(sent, [P]);
  d.stop();
});

test('start reports false when the draft call fails', async () => {
  const { send } = recorder(() => true);
  assert.equal(await createDraftStreamer(send).start(), false);
});

test('text is throttled; the last text is always pushed', async () => {
  const { sent, send } = recorder();
  const d = createDraftStreamer(send);
  await d.start();
  mock.timers.tick(DRAFT_THROTTLE_MS); // the placeholder is old enough
  d.text('Բա');
  await flush();
  d.text('րև');
  d.text(', ');
  d.text('Արամ');
  await flush();
  assert.deepEqual(sent, [P, 'Բա']);
  mock.timers.tick(DRAFT_THROTTLE_MS);
  await flush();
  assert.deepEqual(sent, [P, 'Բա', 'Բարև, Արամ']);
  d.stop();
});

test('roundStart resets the draft to the placeholder', async () => {
  const { sent, send } = recorder();
  const d = createDraftStreamer(send);
  await d.start();
  mock.timers.tick(DRAFT_THROTTLE_MS);
  d.text('Ищу');
  await flush();
  mock.timers.tick(DRAFT_THROTTLE_MS);
  d.roundStart();
  await flush();
  mock.timers.tick(DRAFT_THROTTLE_MS);
  d.text('Нашёл');
  await flush();
  assert.deepEqual(sent, [P, 'Ищу', P, 'Нашёл']);
  d.stop();
});

test('keep-alive re-sends the current text after 20 s without a push', async () => {
  const { sent, send } = recorder();
  const d = createDraftStreamer(send);
  await d.start();
  mock.timers.tick(DRAFT_THROTTLE_MS);
  d.text('Ищу');
  await flush();
  mock.timers.tick(DRAFT_KEEPALIVE_MS);
  await flush();
  assert.deepEqual(sent, [P, 'Ищу', 'Ищу']);
  d.stop();
});

test('a send error stops further pushes and never throws', async () => {
  const { sent, send } = recorder((n) => n === 2);
  const d = createDraftStreamer(send);
  await d.start();
  mock.timers.tick(DRAFT_THROTTLE_MS);
  d.text('a');
  await flush();
  mock.timers.tick(DRAFT_THROTTLE_MS);
  d.text('b');
  d.roundStart();
  mock.timers.tick(DRAFT_KEEPALIVE_MS);
  await flush();
  assert.deepEqual(sent, [P, 'a']);
  d.stop();
});

test('stop clears timers: nothing is pushed after it', async () => {
  const { sent, send } = recorder();
  const d = createDraftStreamer(send);
  await d.start();
  d.text('a'); // throttled: waits for the timer
  d.stop();
  mock.timers.tick(DRAFT_KEEPALIVE_MS * 2);
  await flush();
  assert.deepEqual(sent, [P]);
});

test('roundStart with no text yet sends nothing (the placeholder is already shown)', async () => {
  const { sent, send } = recorder();
  const d = createDraftStreamer(send);
  await d.start();
  mock.timers.tick(DRAFT_THROTTLE_MS);
  d.roundStart();
  mock.timers.tick(DRAFT_THROTTLE_MS);
  await flush();
  assert.deepEqual(sent, [P]);
  d.text('a'); // not delayed by a needless placeholder push
  await flush();
  assert.deepEqual(sent, [P, 'a']);
  d.stop();
});

test('stop waits for the draft update in flight', async () => {
  let release: () => void = () => undefined;
  const sent: string[] = [];
  const d = createDraftStreamer(async (t) => {
    sent.push(t);
    if (t === 'slow') await new Promise<void>((resolve) => (release = resolve));
  });
  await d.start();
  mock.timers.tick(DRAFT_THROTTLE_MS);
  d.text('slow');
  let stopped = false;
  const stopping = d.stop().then(() => {
    stopped = true;
  });
  await flush();
  assert.equal(stopped, false);
  release();
  await stopping;
  assert.equal(stopped, true);
});

test('no update is sent while the previous one is in flight; then the latest text goes', async () => {
  let release: () => void = () => undefined;
  const sent: string[] = [];
  const d = createDraftStreamer(async (t) => {
    sent.push(t);
    if (t === 'a') await new Promise<void>((resolve) => (release = resolve));
  });
  await d.start();
  mock.timers.tick(DRAFT_THROTTLE_MS);
  d.text('a'); // in flight until released
  mock.timers.tick(DRAFT_THROTTLE_MS);
  d.text('b');
  d.text('c');
  mock.timers.tick(DRAFT_THROTTLE_MS);
  await flush();
  assert.deepEqual(sent, [P, 'a']);
  release();
  await flush();
  await flush();
  assert.deepEqual(sent, [P, 'a', 'abc']);
  await d.stop();
});

test('text over 4096 characters is cut to 4096 in the draft', async () => {
  const { sent, send } = recorder();
  const d = createDraftStreamer(send);
  await d.start();
  mock.timers.tick(DRAFT_THROTTLE_MS);
  d.text('ж'.repeat(5000));
  await flush();
  assert.equal(sent.at(-1)?.length, DRAFT_MAX_CHARS);
  assert.equal(DRAFT_MAX_CHARS, 4096);
  await d.stop();
});

// Telegram draws its own animated dots after a draft; our own dots made two sets.
test('the placeholder is the thinking emoji only, the same in every language', () => {
  assert.equal(DRAFT_PLACEHOLDER, '🤔');
});
