// Shows an AI reply in a Telegram draft while it is generated (Bot API
// sendMessageDraft, private chats only): a "🤔" placeholder first, then the
// text grows as Claude streams it. Telegram adds its own animated dots after a
// draft, so the placeholder has none. (An empty draft would show Telegram's own
// placeholder, an empty bubble with dots, which Jora found ugly.) A draft
// lives about 30 s and disappears when the bot sends the real message.
// Draft problems are logged once and never reach the customer: the final
// message is sent by the caller either way.

/** At most one draft update per this many ms (the last text is always sent). */
export const DRAFT_THROTTLE_MS = 500;
/** Without updates (long tool calls) the draft is sent again after this many ms. */
export const DRAFT_KEEPALIVE_MS = 20_000;
/** Draft text before the reply starts, and between API rounds. Same in every language. */
export const DRAFT_PLACEHOLDER = '🤔';
/** sendMessageDraft takes at most this many characters; longer text is cut in the draft only. */
export const DRAFT_MAX_CHARS = 4096;

export interface DraftStreamer {
  /** Sends the placeholder. False if Telegram refused it (use the old thinking message). */
  start(): Promise<boolean>;
  /** A new API call starts: the text so far was a preamble; show the placeholder again. */
  roundStart(): void;
  /** Appends a text delta; the draft is updated, throttled. */
  text(delta: string): void;
  /** No more updates; resolves when the update in flight (if any) is done. Call before the real reply. */
  stop(): Promise<void>;
}

export function createDraftStreamer(send: (text: string) => Promise<unknown>): DraftStreamer {
  /** Reply text so far; empty means the placeholder is shown. */
  let current = '';
  /** The reply text Telegram shows now ('' = the placeholder). */
  let shown = '';
  let lastPushAt = 0;
  let pending: ReturnType<typeof setTimeout> | null = null;
  let keepAlive: ReturnType<typeof setTimeout> | null = null;
  let dead = false;
  /** The last draft update sent; settled (never rejects). */
  let inflight: Promise<unknown> = Promise.resolve();
  /** An update is on its way: the next one waits, so drafts arrive in order. */
  let sending = false;
  /** Text changed while sending: push again when the send is done. */
  let again = false;

  const clearTimers = () => {
    if (pending) clearTimeout(pending);
    if (keepAlive) clearTimeout(keepAlive);
    pending = null;
    keepAlive = null;
  };

  const fail = (err: unknown) => {
    if (dead) return;
    dead = true;
    clearTimers();
    console.error('Draft update failed; no more drafts this turn:', err);
  };

  const push = () => {
    if (dead) return;
    if (sending) {
      again = true;
      return;
    }
    lastPushAt = Date.now();
    shown = current;
    if (keepAlive) clearTimeout(keepAlive);
    keepAlive = setTimeout(push, DRAFT_KEEPALIVE_MS);
    sending = true;
    let sent: Promise<unknown>;
    try {
      sent = send(current === '' ? DRAFT_PLACEHOLDER : current.slice(0, DRAFT_MAX_CHARS));
    } catch (err) {
      sent = Promise.reject(err);
    }
    inflight = sent.catch(fail).finally(() => {
      sending = false;
      if (again && !dead) {
        again = false;
        schedule();
      }
    });
  };

  const schedule = () => {
    if (dead || pending) return;
    const wait = lastPushAt + DRAFT_THROTTLE_MS - Date.now();
    if (wait <= 0) {
      push();
      return;
    }
    pending = setTimeout(() => {
      pending = null;
      push();
    }, wait);
  };

  return {
    async start() {
      try {
        await send(DRAFT_PLACEHOLDER);
      } catch (err) {
        fail(err);
        return false;
      }
      lastPushAt = Date.now();
      keepAlive = setTimeout(push, DRAFT_KEEPALIVE_MS);
      return true;
    },
    roundStart() {
      current = '';
      // Nothing but the placeholder on screen: no push, no throttle delay.
      if (shown === '' && !pending) return;
      schedule();
    },
    text(delta) {
      current += delta;
      schedule();
    },
    async stop() {
      dead = true;
      clearTimers();
      await inflight;
    },
  };
}
