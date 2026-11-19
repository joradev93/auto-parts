# Shop look: card images, colored buttons, streamed AI replies — design

Date: 2026-11-19. Status: for Jora's review.
Builds on: `2026-11-18-enrichment-search-design.md` (leak rules, card text),
`2026-11-18-orders-design.md` (order buttons), `2026-11-17-ai-understanding-design.md`
(AI turn), `2026-11-19-vin-decoding-design.md` (VIN buttons).

## Intent

The bot must look like a real shop, not plain text. Today every search result is
a photo (rarely) or a text message with one grey "Order" button, and the AI answer
arrives after a static "thinking…" message. Jora saw a demo of Telegram's chat
components (sent to his chat on 2026-11-19) and picked three:

1. **Card image** — the server draws each result card as a PNG: photo, brand,
   name, code, price, stock, our logo.
2. **Colored buttons** — Bot API 9.4 `style` on inline buttons.
3. **Streamed AI reply** — Bot API `sendMessageDraft`: an animated "Thinking…"
   placeholder while the AI works, then the reply text appears word by word.

Success: a customer who searches sees product cards that look like an online
shop, colored buttons for the main actions, and a live "typing" answer instead
of a frozen message.

## Goals

1. Every offer card is sent as a generated PNG, with or without a product photo.
2. Card images follow the same leak rules as the text card today.
3. Card images are generated once per distinct content and then re-sent by
   Telegram `file_id`.
4. Main action buttons are colored; the rest stay default.
5. The AI turn shows a `sendMessageDraft` placeholder from the start and streams
   the final reply text into the draft, then sends it as a normal message.

## Non-goals

- Paging cards in one message, rich messages, widgets, message effects (shown in
  the demo, not chosen).
- Cleaning watermarks of other sites from product photos (later, in enrichment).
- Custom emoji icons on buttons (need Telegram Premium for the bot owner).
- Changing what is searched or which cards are shown.

## Anti-goals

- A card image that shows the dealer article for an analog, the dealer
  description for an analog, a cross-ref list or fitment. That would break
  "Protect our data" in CLAUDE.md.
- A customer who gets **nothing** because image rendering, the draft or streaming
  failed. Every new step falls back to today's behaviour.
- A slower bot for repeat searches: a cached card must cost one `sendPhoto` with
  a `file_id`, nothing more.

## Constraints

- Only **50 of 2767** in-stock offers have a photo and enrichment data today
  (enrichment pilot). So the card **without** a photo is the normal case.
- grammY 1.46 supports Bot API 10.3: `style`, `.success()/.danger()/.primary()`
  on `InlineKeyboard`, `sendMessageDraft` with `can_stop`.
- `sendMessageDraft` works in private chats only. A draft lives ~30 s; it must be
  finalized with `sendMessage`. Changes with the same `draft_id` are animated.
  Empty text shows a "Thinking…" placeholder.
- The bot runs on Jora's Mac now and may move to a Linux server later: fonts must
  ship in the repo, not come from the OS.
- Photo files are JPG (132) and PNG (2) under `data/enrichment/photos/...`.
- Card languages: `hy`, `ru`, `en` (`Lang`).
- The VIN feature (`src/vin/`) is in the working tree, not committed yet. Its
  buttons are part of this change; the builder must not revert or reshape that
  work beyond the button colors.
- Every real Claude API call that costs money needs Jora's OK first (project
  rule). Streaming is tested with a fake stream; one manual paid check at the end,
  with an estimate, after asking.

## Approaches (decided with Jora)

**Rendering.** Picked: **satori + @resvg/resvg-js** (JSX-like tree → SVG → PNG,
no browser, ~100–300 ms per card; a working prototype exists). Rejected:
headless Chrome (puppeteer) — too heavy for a bot (~150 MB, slow start, memory);
node-canvas — every shape drawn by hand, hard to change the design.

**Cache.** Picked: **file_id cache in a new MySQL table**, keyed by a hash of
everything visible on the image. Rejected: no cache (re-render and re-upload
every time, slow); caching in `product_photos.telegram_file_id` (one row per
photo cannot hold per-price, per-language, per-display-code images).

**AI reply.** Picked: **B — draft placeholder + streamed text**. Rejected: A —
placeholder only (less work, but the answer still appears all at once).

**Card without a photo.** Picked: **A — same layout, a placeholder in the photo
panel** (all cards look the same, like an online shop). Rejected: B — a
different layout without the photo panel (two card styles in one result list);
C — image only when there is a photo (almost all results would stay text).

## Design

### 1. Card image

**Module** `src/cards/` (new):
- `render.ts` — `renderCardPng(view: CardView): Promise<Buffer>` with satori +
  resvg. Pure: no DB, no Telegram.
- `view.ts` — `cardView(r: CodeSearchResult, lang: Lang): CardView` builds what
  the image shows, applying the leak rules. This is the only place that decides
  what is visible; the caption uses the same view.
- `fonts/` — Noto Sans (Latin + Cyrillic) and Noto Sans Armenian, regular and
  bold TTF, with the OFL license file. Loaded once at startup.

**CardView** (everything visible, nothing else):
- `brand`
- `code` — `exact`: dealer article as written; `analog*`: the customer's code;
  `vehicle`: none. Same as `formatCard` today.
- `title` — `cardTitle(r, lang)` as today (localized name; dealer title only for
  `exact`).
- `country` — brand country, localized (`countryName`).
- `madeIn` — localized, when known.
- `badge` — for `analog_unverified` only: a short label on the image (new
  `TEXTS.unverifiedShort`, hy/ru/en, e.g. "не подтверждено"), no emoji (satori
  draws no emoji). The full warning sentence `TEXTS.unverifiedBadge[lang]` goes in
  the caption (see below), so the customer can read the promise it makes.
  *(Builder-check call: a 100-character sentence in a chip is unreadable at phone
  size.)*
- `price` — `formatAmd(r.priceAmd)` (customer price, with markup).
- `stock` — `TEXTS.inStock[lang]`.
- `photoFile` — absolute path of the first product photo, or null.

**Layout** (1080 × 720 PNG, from the prototype `gen/card.mjs`):
- left: white rounded panel with the photo (`object-fit: contain`); without a
  photo — the same panel with a simple part icon (inline SVG) and a short
  localized "no photo" label;
- right: brand (large, bold), title (wraps, max 3 lines, cut with "…" in code
  before rendering), country chip and badge, then code, price (large), stock
  with a green dot;
- top right: `ZAPCHAST` wordmark.
- Colors and exact sizes: builder's call, starting from the prototype (dark
  blue gradient, white text). Must stay readable in Telegram light and dark
  themes (the image has its own background, so it does).

**Caption** (HTML parse mode, short — the image carries the look):
- line 1: `<code>` with the code (tap to copy), or the title for a `vehicle`
  card;
- line 2: `<b>` price `</b> · ` stock;
- line 3, `analog_unverified` only: the full `TEXTS.unverifiedBadge[lang]`.
- All DB text escaped for HTML.
- Leak rules are the same as the image (built from the same `CardView`).

**Cache table** (new migration `010_card_images.sql`):
`card_images(bot_id BIGINT, content_hash CHAR(64), telegram_file_id VARCHAR(255),
created_at DATETIME, PRIMARY KEY (bot_id, content_hash))`.
- `bot_id` = the bot's own id (`bot.botInfo.id`). A `file_id` works only for the
  bot that uploaded it, so a test bot and the real bot on the same DB must not
  share rows. *(Builder-check call.)*
- `content_hash` = SHA-256 of a stable JSON of `CardView` plus the photo's
  `sha256` (from `product_photos`) plus a `CARD_DESIGN_VERSION` constant. Bump the
  constant when the layout changes, so old images are not reused.
- Flow in `sendOfferCard`: build view → hash → look up → hit: `sendPhoto(file_id)`;
  miss: render → `sendPhoto(InputFile(buffer, 'card.png'))` → store the largest
  `file_id`. A failed store is logged; the card is already sent.
- Old rows are never cleaned up now (small table). Builder may add nothing more.

**Fallbacks** (never lose a card):
- Render error → today's path (photo with text caption, or text message).
- `sendPhoto` with a cached `file_id` fails (file gone) → delete the row, render
  and upload again once.

**Speed.** A search shows up to 10 cards. Cards must still arrive in search
order. Builder's call: render the missing images in parallel (small limit, e.g.
3) and send in order.

`product_photos.telegram_file_id` stays as it is (used by the fallback path).

### 2. Colored buttons

Use grammY's `.success()`, `.danger()`, `.primary()` after `.text(...)`.

| Button | Where | Style |
|---|---|---|
| Order (`orderButton`) | `cardMarkup` | success |
| Confirm (`confirmButton`) | order summary | success |
| Cancel (`cancelButton`) | order flow (inline) | danger |
| Edit (`editButton`) | order summary | primary |
| Accept (`acceptButton`) | dealer/admin | success |
| Out of stock (`rejectButton`) | dealer/admin | danger |
| VIN yes / no | `src/vin/service.ts` | success / default |
| Car is right (`carConfirmButton`) | admin | success |
| Everything else (quantities, edit qty/phone/address, back, reply keyboard) | — | default |

The reply keyboard (`request_contact`) keeps the default style. Tests that
compare markup are updated.

### 3. Streamed AI reply

**AI layer.** `MessagesApi` changes from `create` to a streaming call:
`stream(params, onText: (delta: string) => void): Promise<Message>`, backed by
the SDK's `client.messages.stream(...)` (`on('text')` + `finalMessage()`).
`runAiTurn(deps, chatId, userText, hooks?)` gets optional hooks:
- `onRoundStart()` — a new API call starts (reset the visible text);
- `onText(delta)` — text delta of the current call.

Everything else in `runAiTurn` (tool loop, history, usage, outcomes, error
handling) stays the same. Text streamed during a round that ends in `tool_use`
is a preamble: on the next `onRoundStart` the bot shows the placeholder again.

**Bot.** `aiTurn` in `src/bot/bot.ts`:
1. Private chat: `sendMessageDraft(chatId, draftId, '')` → "Thinking…"
   placeholder, instead of the "thinking" text message. Non-private chat, or the
   draft call fails: today's "typing" + thinking message.
2. `onText`: accumulate the text; push it to the draft at most every ~500 ms
   (throttle, last update always sent) with `can_stop: false`.
3. Keep the draft alive: if nothing was pushed for ~20 s (long tool calls),
   push the current text again.
4. Turn ends: send the final text with `sendMessage` (split as today), then the
   cards, the vehicle alert and the fallback text as today. The draft disappears
   when the bot sends a message.
5. A draft error during the turn is logged once and drafts stop for this turn;
   the final `sendMessage` still happens.

`draftId`: any non-zero number unique per turn in the chat (e.g. a counter or
the incoming message id).

The text in the draft is plain text (no parse mode), same as the final reply
today.

## Testing

- `cardView`: leak rules per match kind (exact / analog / analog_unverified /
  vehicle), no dealer article or dealer title on analogs, short badge on the
  image and full warning in the caption, languages.
- Cache key: same view, different `bot_id` → different rows.
- `renderCardPng`: renders a PNG (PNG signature, 1080 × 720) for hy/ru/en, with
  and without a photo; a long title is cut.
- Card sender: cache hit sends `file_id` only; miss renders, uploads, stores;
  render failure falls back to today's card; dead `file_id` re-renders once.
- Buttons: markup tests check `style` on the listed buttons.
- AI streaming: fake `stream` that emits deltas; hooks are called per round; the
  tool loop and history are unchanged (existing tests adapted).
- Bot: draft placeholder sent first; throttled updates; final `sendMessage`;
  fallback to the thinking message when the draft fails or the chat is a group.
- Manual: Jora's chat — search by code with and without photo, analog, vehicle
  search, an order up to the dealer buttons, and one AI question (paid, ask
  first).

## Left to the builder

- Exact colors, font sizes, the placeholder icon, the "no photo" label text.
- Parallel render limit.
- Throttle and keep-alive timings within the ranges above.
- Splitting code into files beyond the modules named here.
