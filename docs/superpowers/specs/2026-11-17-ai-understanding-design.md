# AI layer: understand the customer — design (build step 3)

Date: 2026-11-17. Status: approved by Jora.

## Intent

Customers write the way they talk: Armenian in Armenian script or in Latin
letters, Russian, English, mixed, with local slang
(`opel astra 2016 tiv 4 hat kalodka`, `2018 f30 radiatori patrubka`). Today
the bot only understands a bare part code. This step adds a Claude layer that
**understands the customer**: finds a part code anywhere in the text and
searches it, replies in the customer's language, and — when there is no code —
asks for the part code or the car VIN.

Why this step and not more: our DB has no fitment data (which part fits which
car). Vehicle search, enrichment and web search come later (see "Later steps").
Step 3 must already **collect** what customers ask for (car, part, VIN) so the
later steps know what to research first.

## Later steps (context, not built now)

Jora's long-term plan, so this step does not block it:

1. Enrich every dealer article once (internet research) and store it: photo,
   country of manufacture, brand country, brand name, exact fitting models.
2. Fitment per concrete model/modification (F30 = 328i, 330i, ... — the AI must
   clarify).
3. If our DB has no answer, the AI searches the web; found → suggest, not
   found → "not found".
4. A web answer that led to a correct, completed order is stored in our DB, so
   the next customer is answered from the DB without spending tokens.
5. **Photos (TODO, own step):** customers will send a photo of the old part,
   its label, or the VIN plate. The AI must understand what is on the photo
   (which part, any code or VIN on it) and continue the search from there.
   Needs its own design: image storage in the conversation history, token cost
   per later turn, tests.

Design implication for step 3: Claude talks to the DB only through **tools**,
so later steps add tools (`search_by_vehicle_and_part`, web search) without a
rewrite. This is also the architecture in `CLAUDE.md`.

## Goals

- Understand free text in Armenian (script or Latin), Russian, English, mixed,
  with slang.
- Find a part code inside free text (`MEYLE 300-343-5120`, `meyle kod 3003435120`)
  and show the same cards as today.
- No code in the message → ask for the part code or the car VIN, in the
  customer's language.
- VIN received → honest reply: we cannot search by VIN yet; if you have the part
  code, send it. The VIN and the request are saved.
- Save every understood request (part, position, make, model, chassis, year,
  engine, VIN, raw text, language) for later steps.
- Reply language follows the customer's **latest message**, per `CLAUDE.md`:
  Armenian (either script) → Armenian script only; Russian → Russian;
  English → English.

## Non-goals (this step)

- Search by vehicle / fitment, VIN decoding, web search, enrichment, photos.
- Clarifying questions about engine, front/rear, etc. — without fitment data
  the answers cannot improve the search; the AI asks only for code or VIN.
- Synonyms DB table — slang lives in the system prompt for now; the saved
  requests are the raw material for that table later.
- Order flow (step 4) — the "Order" button stays a stub.
- Streaming replies.

## Anti-goals

- The AI never states a price, stock level, dealer, or that a part fits a car.
  Prices and stock appear only in cards rendered by our code from DB results.
- The AI never invents a part code or presents a guess as a found product.
- No dealer name or exact quantity anywhere (same as step 2).
- The bot never goes silent: every message gets a reply, including when the
  Claude API fails or refuses.
- No long off-topic chat: the bot answers about car parts only and steers back.

## Decisions by Jora

| Topic | Decision |
|---|---|
| Model | Claude Haiku 5.5 (`claude-haiku-5-5`) |
| Scope | Option A: understand the customer + code search only; no vehicle search |
| No code in message | Ask for the part code or the car VIN |
| VIN received | Option 1: say honestly we cannot search by VIN yet, ask for the code if they have it; save VIN + request |
| Approach | Claude with tools (as in `CLAUDE.md`) |
| History | Append-only conversation; new conversation after 30 min of silence or `/start` |
| Thinking | A setting in `.env` (on/off); decide by measuring both on real queries |
| Photos, voice, stickers | This step: polite fixed reply "please write the code or VIN as text". Understanding photos is a later step (TODO) |
| Eval | Run at the end of this step; Claude writes the test messages; Jora reviews the Armenian replies; then the thinking default is fixed |

## Approaches considered

**How Claude is used**

1. **Claude with tools** — *picked.* Claude decides to call `search_by_code`,
   `save_request`, or to ask a question; our code runs the tools and renders
   cards. Later steps only add tools.
2. One structured-output call ("parse this text into JSON"), our code decides
   everything — slightly cheaper, but the dialogue ("send VIN" → VIN) is written
   by hand and step 5 would need a rewrite to tools. Rejected.

**Tool loop** — own manual loop (~50 lines) instead of the SDK's Tool Runner:
no beta dependency, and we need the tool results ourselves to render cards.
*(Claude's call.)*

**Conversation history** — Haiku 5.5 returns thinking blocks that must be sent
back unchanged; the API rejects a request whose earlier history was edited
(e.g. trimmed to "last 10 messages"). So history is append-only and a
conversation ends after inactivity instead of being trimmed. This also keeps
the prompt cache valid and works with any model if we switch later.

## Design

### Message routing — `src/bot/main.ts`

For every text message (except `/start`):

1. **Direct path (no AI):** `code = codeCandidate(text)`; if `code` and
   `searchByCode` returns results → send cards exactly as in step 2 (language
   from Telegram, as today). Free and instant. *(Claude's call.)*
2. **Everything else → AI turn** (free text, codes that were not found,
   VINs, answers to the AI's questions, single slang words like `kalodka`).

The step-2 replies `notFound` / `freeTextSoon` are no longer sent from routing;
the AI writes these answers. They stay as fallback texts (see Errors).

`/start` also closes the chat's active AI conversation.

**Non-text messages** (photo, photo with caption, voice, video, sticker,
document, location, ...) get a fixed localized reply `TEXTS.textOnly[lang]`:
"Please write the part code or the car VIN as text." No AI call. Understanding
photos is a later step.

Direct-path hits are not added to the AI conversation history (the AI only
sees AI turns). *(Claude's call; revisit in step 4 if the order flow needs it.)*

While the AI works, the bot sends the Telegram "typing" chat action.

### AI turn — `src/ai/`

```
user text ─► load/create conversation ─► append user message
          ─► loop (max 4 API calls):
                 messages.create(model, system, tools, history, thinking cfg)
                 stop_reason = tool_use → run tools, append assistant + tool_results
                 stop_reason = end_turn → done
          ─► send Claude's text (if any), then cards collected from search_by_code
```

- Client: official `@anthropic-ai/sdk`, key from `ANTHROPIC_API_KEY`.
- Request: `model` from env, `max_tokens` 2048, `tool_choice` auto (forced
  tool choice is a 400 on this model family), strict tool schemas.
- Thinking: `AI_THINKING=on` → `thinking: {type: "adaptive"}`,
  `AI_THINKING=off` → `thinking: {type: "disabled"}` (Haiku 5.5 allows it at
  effort `high` or below). Effort from `AI_EFFORT` (default `low`, the usual
  level for chat). *(Defaults are Claude's call; the eval decides.)*
  Changing these between requests of one conversation invalidates the cache,
  so they are read once at startup.
- Prompt caching: static system prompt + tools first; top-level
  `cache_control: {type: "ephemeral"}` so the growing history is cached too.
  Nothing dynamic (dates, chat ids) in the system prompt.
- Loop cap: 4 API calls per customer message. If hit → reply with the
  fallback text.
- `stop_reason`:
  - `end_turn` → done.
  - `tool_use` → run every `tool_use` block, return all `tool_result` blocks in
    one user message, continue.
  - `max_tokens` → send the text we have, or the fallback text.
  - `refusal` (Haiku 5.5 has safety classifiers, no server-side fallback) →
    fallback text.
- Claude's final reply = all `text` blocks of the last response, joined.
  Empty text + cards → only cards.

### Tools

Both with `strict: true` and `additionalProperties: false`.

**`search_by_code`**
- Input: `code: string`, `reply_language: "hy" | "ru" | "en"`.
- Runs the existing `searchByCode(pool, code, defaultMarkupPercent)`.
- Result to Claude (JSON text): `found` count and, per offer,
  `brand`, `code`, `title` — **no prices** (so Claude cannot repeat or mangle
  them) — plus a note "shown to the customer as cards".
- Side effect: the offers are collected and rendered as cards after the turn,
  in `reply_language` (card texts `inStock` / `orderButton` per language).
  Same offer twice in one turn → one card.
- Zero results → the code is recorded in the saved request (see below).

**`save_request`**
- Input (all nullable except `language` and `raw_text`):
  `request_id` (null = new request), `part` (normalized English name, e.g.
  "brake pads"), `part_as_written`, `position` (front/rear/left/right/...),
  `make`, `model`, `chassis` (e.g. F30, E53), `year`, `engine`, `vin`,
  `part_code`, `language`, `raw_text`.
- **One row per customer request, not per call** *(Claude's call)*: with
  `request_id: null` it inserts a row; with an id it updates that row
  (non-null fields overwrite, `raw_text` is appended with a newline). A
  dialogue `kalodka` → `opel astra 2016` → VIN is one row. A different part in
  the same conversation is a new request. The id must belong to the current
  conversation, otherwise the call is treated as a new request.
- Result to Claude: `{request_id}` — Claude passes it on later calls.
- System prompt says when to call it: the customer asks for a part without a
  code, adds details or a VIN to such a request, or a code search found
  nothing.

### System prompt — `src/ai/system-prompt.ts`

English, static. Covers:
- Role: assistant of an Armenian car-parts service; replies short, friendly,
  on topic.
- Language rules from `CLAUDE.md` (latest message; Armenian Latin → Armenian
  script).
- Slang table (from `CLAUDE.md` + known: kalodka = brake pads, patrubka = hose,
  tiv = model year, hat = pieces/qty, radiatori = radiator, ...). Builder
  extends it.
- What to do: code in text → `search_by_code`; no code → ask for part code or
  VIN (explain where the code is: on the old part, receipt, service invoice);
  VIN → say we cannot search by VIN yet, ask for code; always `save_request`
  in those cases.
- Never: prices, stock, dealer names, fitment claims, invented codes.
- Off-topic → one short sentence back to parts.

### Data — migration `004_ai.sql`

```
ai_conversations
  id, telegram_chat_id BIGINT, started_at, last_activity_at, closed_at NULL
  KEY (telegram_chat_id, closed_at)

ai_messages                       -- exact API history, append-only
  id, conversation_id FK, seq INT, role ('user'|'assistant'),
  content JSON,                   -- content blocks exactly as sent/received
  created_at
  UNIQUE (conversation_id, seq)

part_requests                     -- what customers asked for (for step 5)
  id, conversation_id FK, telegram_chat_id, raw_text, language,
  part, part_as_written, position, make, model, chassis, year, engine,
  vin, part_code, created_at, updated_at

search_log                        -- every code search, found or not
  id, telegram_chat_id, source ('direct'|'ai'), query, code_norm,
  results_count, created_at
```

`search_log` *(Claude's call)* covers what `part_requests` does not: code
searches that found something (direct path and AI path). Together they show
step 5 what is asked for, what we have, and what we miss.

- Active conversation = newest row for the chat with `closed_at IS NULL` and
  `last_activity_at` within `AI_IDLE_MINUTES` (default 30). Otherwise a new one.
- Assistant message + its tool results are written in one transaction, so the
  history never ends with an unanswered `tool_use`.
- A conversation over 40 messages starts fresh on the next turn (cost guard).
  *(Claude's call.)*
- Storing `content` as JSON exactly as returned keeps thinking blocks byte-equal.

### Config (`.env.example`)

```
ANTHROPIC_API_KEY=
AI_MODEL=claude-haiku-5-5
AI_THINKING=on          # on | off
AI_EFFORT=low           # low | medium | high
AI_IDLE_MINUTES=30
AI_DAILY_TURNS_PER_CHAT=50
```

Invalid values fail at bot startup (bot only, not migrate/import).

### Errors and limits

- Claude API error (after SDK retries), loop cap, refusal, `max_tokens` with no
  text → `TEXTS.aiUnavailable[lang]`: "Can't answer right now. Please send the
  part code or try again later." (lang from Telegram). Logged.
- Per-chat daily limit `AI_DAILY_TURNS_PER_CHAT` → `TEXTS.aiLimit[lang]`.
  Direct code search keeps working.
- The handler catches its own errors and always replies (fixes the step-2
  review finding "errors give the user no reply").

### Testing

- Unit: tool input → handler behaviour; card collection/dedupe; reply
  assembly; config parsing.
- AI loop with a fake Anthropic client (the loop takes the client as a
  parameter): tool_use → end_turn, loop cap, refusal, max_tokens, API error.
- DB integration (transaction + rollback, as in step 2): conversation
  create/reuse/idle/close, append-only seq, part_requests insert.
- **Eval** (last task of this step) — `scripts/eval-ai.ts`:
  - ~30 test messages written by Claude: Armenian script, Armenian Latin,
    Russian, English, mixed, slang, VINs, codes inside text, multi-turn
    dialogues (`kalodka` → car → VIN), off-topic. Stored in
    `eval/ai-messages.json` so they can be re-run after prompt changes.
  - Runs each message (and each dialogue) against the real API in both modes
    (`AI_THINKING=on` / `off`), with an empty test conversation per case.
  - Output: a table (Markdown file) with message, reply, detected language,
    tool calls, tokens and cost per case and totals per mode.
  - Automatic checks where possible: expected tool called (e.g. code in text →
    `search_by_code`), reply script matches the expected language (Armenian
    letters for hy, Cyrillic for ru).
  - Jora reviews the Armenian replies by hand; then the `AI_THINKING` default
    is fixed in `.env.example`.
  - Cost on Haiku 5.5 roughly $0.05–0.10 per full run. Jora agreed to the run.

## Left to the builder

File layout inside `src/ai/`, exact system-prompt wording and slang list,
Armenian/Russian wording of new fallback texts, test helper layout, SDK version.
