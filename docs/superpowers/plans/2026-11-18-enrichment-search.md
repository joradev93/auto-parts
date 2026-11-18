# Enrichment in MySQL and Search by Cross-Reference — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Load the step 5 enrichment JSON files into MySQL and use them so a customer finds a dealer part by any linked code, sees a richer card with a photo, and never sees our cross-reference or fitment data.

**Architecture:** Migration `006` adds `product_info`, `product_cross_refs`, `product_fitment`, `product_photos`, a `search_limit_notices` table, and columns on `orders` and `search_log`. A loader script fills the tables from the files. `searchByCode` returns customer-safe results with a match kind; cards are sent by one card sender (photo + caption, cached Telegram `file_id`) used by the bot and the order service. A search guard limits code searches per chat.

**Tech Stack:** Node 22, TypeScript via tsx, grammY 1.46, mysql2, node:test (`--test-concurrency=1`), local MySQL 8.4.

**Spec:** `docs/superpowers/specs/2026-11-18-enrichment-search-design.md`

## Global Constraints

- No commits or pushes without Jora's approval for that change. Every "Stop" step = stop committing, continue to the next task; Jora reviews the working tree at the end.
- No paid Claude API runs (`npm run eval:ai`, real `runAiTurn`) without Jora's approval and a cost estimate. Tests never call the API.
- Repo text (code, comments, docs) in normal English. Customer texts in hy (Armenian script) / ru / en; staff texts in Russian.
- The dealer article code of an analog, the cross-reference list and fitment never reach the customer chat or the AI model.
- Analogs never use the dealer's description (card, AI tool result, order summary, alternatives).
- Cross-ref matching only for normalized codes of **≥ 6** characters.
- Search limit defaults: `SEARCH_LIMIT_PER_HOUR=10`, `SEARCH_LIMIT_PER_DAY=30`; admin chats not limited.
- Card order: `exact`, then `analog`, then `analog_unverified`; inside a group by customer price, then brand, code, offer id.
- Callback data ≤ 64 bytes. Old buttons `order:<offerId>[:<lang>]` keep working (= exact).
- DB tests run inside a rolled-back transaction, like `test/order-store.test.ts`.

## Review Focus

1. A dealer description that contains the dealer code (`"..., 66-16-3502040"`) on an analog match — must not appear in the card, the AI tool result, the order summary or alternatives. Pinned in Tasks 3, 4, 5.
2. A customer code that matches a product both exactly and as a cross-ref of another product of the same dealer — two cards, exact first; the same product never twice. Pinned in Task 2.
3. An order button whose `searchLogId` belongs to another chat, or no longer exists — the order starts as `exact`, no crash. Pinned in Task 5.
4. A photo file listed in the DB but missing on disk, or Telegram rejecting the upload — the text card is still sent. Pinned in Task 3.
5. The limit reached in the middle of an AI turn that searches twice — the second search returns "limit reached", the turn still ends normally; admin notice sent once per chat per day. Pinned in Task 6.

---

### Task 1: Migration and loader

**Files:**
- Create: `migrations/006_enrichment.sql`, `src/enrichment/load.ts`, `scripts/enrich-load.ts`, `test/enrichment-load.test.ts`
- Modify: `package.json` (script `"enrich:load": "tsx --env-file-if-exists=.env scripts/enrich-load.ts"`)

**Interfaces:**
- Consumes: `validateArticle(data, relPath): string[]` (`src/enrichment/validate.ts`), `ENRICHMENT_ROOT` (`src/enrichment/paths.ts`), `ArticleFile` (`src/enrichment/types.ts`), `normalizeBrand`, `withTransaction`.
- Produces:
  - Tables per spec "Data model", plus:
    - `search_log`: add `brand VARCHAR(64) NULL` (brand the customer wrote, normalized).
    - `orders`: add `search_log_id INT UNSIGNED NULL`, `searched_code VARCHAR(64) NULL`, `match_kind ENUM('exact','analog','analog_unverified') NOT NULL DEFAULT 'exact'`, `customer_title VARCHAR(512) NULL` (name shown to the customer for an analog).
    - `search_limit_notices (telegram_chat_id BIGINT, day DATE, PRIMARY KEY (telegram_chat_id, day))`.
    - `product_photos.id` is the key the card sender updates `telegram_file_id` by.
  - `loadArticle(db: Queryable, file: ArticleFile, fileSha256: string, now: Date): Promise<'loaded' | 'unchanged' | 'no_product'>` — no transaction inside (caller wraps).
  - `loadAll(root: string, opts: { dryRun: boolean }, deps: { db: Queryable; tx: typeof withTransaction; now: () => Date }): Promise<LoadReport>` with `LoadReport = { loaded: string[]; unchanged: string[]; skipped: { file: string; reason: string }[] }`.

- [ ] **Step 1: Write the failing tests** in `test/enrichment-load.test.ts` (fixtures: a product `ZZTEST/ZZT001` inserted in the rolled-back transaction; an `ArticleFile` object built in the test, based on `data/enrichment/articles/GMB/01010675.json` shape):
  - `loadArticle stores info, cross-refs, fitment and photos` — after load: `product_info.name_hy` equals the file's `name.hy.value`; cross-ref rows count = file cross-refs minus self-refs; `verified` copied; fitment row count equals file; photos ordered by `seq`.
  - `a cross-ref equal to the product's own code is not stored`.
  - `unchanged file is skipped` — second call with the same sha → `'unchanged'`, row ids unchanged.
  - `changed file replaces rows and keeps telegram_file_id of an unchanged photo` — set `telegram_file_id='F1'` on photo 1, reload with another sha and one cross-ref removed → cross-refs reduced, photo 1 still `'F1'`; a photo with a new sha256 gets `NULL`.
  - `unknown product → 'no_product'`, nothing written.
  - `not_found file stores status and no child rows`.
  - `loadAll skips an invalid file with the validation message and a file of an unknown product` — temp dir with one valid, one invalid JSON; `dryRun: true` writes nothing.

- [ ] **Step 2: Run to verify they fail**
Run: `npx tsx --env-file-if-exists=.env --test --test-concurrency=1 test/enrichment-load.test.ts` (one file; `npm test` runs them all)
Expected: FAIL, module `src/enrichment/load.ts` not found.

- [ ] **Step 3: Write `migrations/006_enrichment.sql`, apply with `npm run migrate`.** `product_cross_refs.code_norm` is `VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin` with an index; `brand` `VARCHAR(64) COLLATE utf8mb4_bin` (normalized). FKs to `products(id)` with `ON DELETE CASCADE`.
Expected: `npm run migrate` prints `006_enrichment.sql` applied.

- [ ] **Step 4: Implement `src/enrichment/load.ts` and `scripts/enrich-load.ts`** (`--dry-run` flag; prints counts and each skip reason; exit code 0 even with skips, 1 on a crash). Product lookup by `(normalizeBrand(article.brand), article.code_norm)`. Replace = delete children then insert, inside the caller's transaction.

- [ ] **Step 5: Run the tests** → PASS. Then `npm test` → all green. Then `npm run enrich:load -- --dry-run` against the real files → prints a report, no crash.

- [ ] **Step 6: Stop** (no commit; Jora reviews at the end).

### Task 2: Search with match kinds, brand and minimum length

**Files:**
- Modify: `src/search/search-by-code.ts`, `src/ai/request-store.ts` (`logSearch`), `test/search-by-code.test.ts`
- Create: `src/search/brand-aliases.ts`

**Interfaces:**
- Consumes: Task 1 tables.
- Produces:
  ```ts
  export type MatchKind = 'exact' | 'analog' | 'analog_unverified';
  /** One offer as shown to the customer and the AI. No dealer article code for analogs. */
  export interface CodeSearchResult {
    offerId: number;
    productId: number;
    match: MatchKind;
    brand: string;
    displayCode: string;          // exact: products.code_raw; analog*: the query as the customer wrote it (trimmed)
    names: { hy: string | null; ru: string | null; en: string | null };
    dealerTitle: string | null;   // exact only; always null for analog*
    brandCountry: string | null;  // English, from product_info
    madeIn: string | null;        // English
    photo: { id: number; file: string; telegramFileId: string | null } | null; // first photo
    priceAmd: number;             // customer price
  }
  export const MIN_CROSS_REF_CODE_LENGTH = 6;
  export function searchByCode(db: Queryable, query: string, defaultMarkupPercent: number, brand?: string | null): Promise<CodeSearchResult[]>;
  ```
  - `canonicalBrand(brand: string): string` in `brand-aliases.ts`: `normalizeBrand`, then alias map (at least VW/VOLKSWAGEN/VAG → VAG, HYUNDAI/KIA/HYUNDAI-KIA/HYUNDAI KIA → HYUNDAI/KIA, MERCEDES/MERCEDES-BENZ/MB → MERCEDES-BENZ; builder may add). Used on both sides of the brand filter.
  - `logSearch(db, e & { brand?: string | null }): Promise<number>` — returns the inserted id.

- [ ] **Step 1: Write the failing tests** in `test/search-by-code.test.ts` (fixtures in a rolled-back transaction: dealer, products `ZZT001` (exact target, description `"Колодки, ZZT-001"`), `ZZT002` with cross-refs `{TOYOTA 4333009295 verified}`, `{FEBI 4302800 unverified}`, `{FEBI 43028 verified}`; offers in stock):
  - `exact match keeps today's fields` — `match 'exact'`, `displayCode 'ZZT-001'`, `dealerTitle` set.
  - `verified cross-ref gives an analog with the customer's code` — query `"43330-09295"` → one result, `match 'analog'`, `displayCode '43330-09295'`, `dealerTitle null`, and `JSON.stringify(result)` does not contain `'ZZT002'` nor the dealer description.
  - `unverified cross-ref gives analog_unverified`.
  - `a code shorter than 6 characters gets no analogs` — `"43028"` → `[]`.
  - `brand filter keeps only that brand's cross-refs` — `("4302800", "febi")` → 1; `("4302800", "MEYLE")` → `[]`; `("4333009295", "Toyota")` → 1.
  - `brand aliases match` — cross-ref brand `HYUNDAI/KIA`, query brand `"Kia"` → match.
  - `exact match ignores the brand` — `("ZZT-001", "OTHER")` → 1 exact.
  - `a product matched exactly and by cross-ref counts once as exact`; `verified wins over unverified for the same product`.
  - `order: exact, analog, analog_unverified, then price` (Review Focus 2: same dealer, one exact product + one analog product → two results, exact first).
  - `names, countries and first photo come from product_info and product_photos`.
  - `logSearch returns the new id and stores the brand`.

- [ ] **Step 2: Run** `npx tsx --env-file-if-exists=.env --test --test-concurrency=1 test/search-by-code.test.ts` → FAIL.

- [ ] **Step 3: Implement.** One SQL for exact matches and one for cross-ref matches (skipped when `code.length < MIN_CROSS_REF_CODE_LENGTH`), merge in code by `offerId` with precedence exact > analog > analog_unverified, then sort. Brand filter compares `canonicalBrand` of both sides in code (the cross-ref list per code is small).

- [ ] **Step 4: Update callers so `npm run typecheck` passes** without behaviour changes yet: `src/bot/format.ts` (`formatCard` uses `displayCode`/`dealerTitle` until Task 3), `src/ai/tools.ts`, `src/orders/service.ts`.

- [ ] **Step 5: Run** the file → PASS; `npm test` → green; `npm run typecheck` → clean.

- [ ] **Step 6: Stop.**

### Task 3: Card text and card sender with photos

**Files:**
- Create: `src/lib/countries.ts`, `src/bot/card-sender.ts`, `test/card-sender.test.ts`
- Modify: `src/bot/format.ts`, `src/bot/texts.ts` (badge text), `src/orders/messages.ts` (`cardMarkup`), `src/bot/bot.ts` (direct path + `order:` callback), `src/bot/main.ts`, `test/bot-format.test.ts`, `test/bot-routing.test.ts`, `test/order-messages.test.ts`

**Interfaces:**
- Consumes: `CodeSearchResult`, `logSearch` (Task 2).
- Produces:
  - `countryName(english: string, lang: Lang): string` — hy/ru/en for at least Germany, China, Japan, South Korea, Belarus, Indonesia, Taiwan, Turkey, Italy, France, Spain, Poland, Czech Republic, USA, Russia, India, Thailand; unknown → the English input.
  - `cardTitle(r: CodeSearchResult, lang: Lang): string | null` — `names[lang] ?? names.ru ?? names.en ?? (r.match === 'exact' ? r.dealerTitle : null)`.
  - `formatCard(r: CodeSearchResult, lang: Lang): string` — lines per spec "Cards": exact: `BRAND CODE` / title / country line if known / made-in if known / price; analog*: `displayCode` / title / `BRAND · country` / made-in / badge (unverified) / price.
  - `TEXTS.unverifiedBadge` (hy/ru/en), meaning: "⚠️ The match with your code is not confirmed. We will confirm it when we call you about the order." `TEXTS.madeIn` label.
  - `cardMarkup(offerId: number, lang: Lang, searchLogId: number | null): InlineKeyboard` → `order:<offerId>:<lang>` or `order:<offerId>:<lang>:<searchLogId>`.
  - `export interface CardApi { sendMessage(chatId: number, text: string, other?: { reply_markup?: Markup }): Promise<unknown>; sendPhoto(chatId: number, photo: string | InputFile, other?: { caption?: string; reply_markup?: Markup }): Promise<{ photo?: { file_id: string }[] }>; }`
  - `sendOfferCard(deps: { api: CardApi; db: Queryable; photoRoot: string }, chatId: number, r: CodeSearchResult, lang: Lang, searchLogId: number | null): Promise<void>` — photo by `telegramFileId`, else upload `InputFile(path.join(photoRoot, file))` and store the largest size's `file_id` on `product_photos.id`; missing file or Telegram error → log and send the text card (`sendMessage`). Never throws for photo problems.
  - Bot routing: `order:` regex `/^order:(\d+)(?::(hy|ru|en))?(?::(\d+))?$/`; `orders.startOrder(chat, offerId, lang, searchLogId | null)` (Task 5 implements the 4th param; here it is passed through).
  - `BotDeps.logSearch` returns `Promise<number>` (the search log id); `BotDeps.sendCard(chatId, r, lang, searchLogId)` replaces `ctx.reply` card sending.

- [ ] **Step 1: Write the failing tests:**
  - `bot-format`: `analog card shows the customer's code, brand and country, not the dealer code` (result built with `displayCode '4333009295'`, brand `GMB`, `brandCountry 'Japan'`, `dealerTitle null`, ru → contains `'4333009295'`, `'GMB · Япония'`, no `'01010675'`); `unverified card has the badge`; `exact card keeps BRAND CODE first line`; `analog without names has no title line and never the dealer title`; `unknown country shown in English`.
  - `card-sender`: `sends by cached file_id`; `uploads and stores the file_id` (fake api returns `{ photo: [{file_id:'small'},{file_id:'big'}] }` → row gets `'big'`); `missing file falls back to a text card`; `Telegram error on sendPhoto falls back to a text card`; `no photo sends a text card`; markup carries `order:7:hy:55`.
  - `order-messages`: `cardMarkup carries the search log id and fits 64 bytes` (offerId 4294967295, searchLogId 4294967295).
  - `bot-routing`: `order button with a search log id passes it to startOrder`; `old order:<id> button still works with null`.

- [ ] **Step 2: Run** the four files → FAIL.

- [ ] **Step 3: Implement.** `main.ts` wires `sendCard` with `bot.api` and `photoRoot = ENRICHMENT_ROOT` (resolved from the repo root); the direct path logs the search first (to get the id), then sends cards.

- [ ] **Step 4: Run** the files → PASS; `npm test` green; typecheck clean.

- [ ] **Step 5: Stop.**

### Task 4: AI tool without dealer codes, with brand

**Files:**
- Modify: `src/ai/tools.ts`, `src/ai/system-prompt.ts`, `src/bot/bot.ts` (AI path card sending), `test/ai-tools.test.ts`, `test/bot-routing.test.ts`

**Interfaces:**
- Consumes: Task 2 `searchByCode(…, brand)`, `logSearch` id; Task 3 `cardTitle`, `sendCard`.
- Produces:
  - `search_by_code` input schema: optional `brand` (`nullableString`), description: "The brand the customer wrote next to the code, if any (for "MEYLE 300-343-5120": "MEYLE"). Null if none."
  - `TurnCards.offers: { result: CodeSearchResult; searchLogId: number }[]` (dedup by `result.offerId`).
  - Tool result JSON: `{ found, items: [{ code: displayCode, brand, title: cardTitle(r, replyLanguage), match }], note }` — `note` adds: "Never write any part code the customer did not write."
  - System prompt (rule 1 area): pass `brand` when the customer wrote one; never write a part code the customer did not write; for analogs mention only the brand and the customer's code; unverified analogs: say the match will be confirmed by phone.

- [ ] **Step 1: Write the failing tests** in `test/ai-tools.test.ts`:
  - `tool result for an analog has the customer's code and no dealer code or description` (DB fixture: analog product whose description contains its own code → `JSON.stringify(toolResult)` contains neither).
  - `brand input filters analogs` and `brand is stored in search_log`.
  - `cards carry the search log id`.
  - `system prompt forbids codes the customer did not write` (string contains the rule; no API call).
  - `bot-routing`: `AI cards are sent with their search log id`.

- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** **Step 4: Run** → PASS, `npm test` green, typecheck clean.

- [ ] **Step 5: Stop. Do not run `npm run eval:ai`** — Task 7 asks Jora.

### Task 5: Orders remember the search

**Files:**
- Modify: `src/orders/order-store.ts`, `src/orders/service.ts`, `src/orders/messages.ts`, `test/order-store.test.ts`, `test/order-service.test.ts`, `test/order-messages.test.ts`

**Interfaces:**
- Consumes: Task 1 `orders` columns, Task 2 `searchByCode`, Task 3 `cardTitle`, `sendOfferCard` via `Sender`.
- Produces:
  - `Sender.sendCard(chatId: number, r: CodeSearchResult, lang: Lang, searchLogId: number | null): Promise<void>` (added next to `send`).
  - `OrderService.startOrder(chat, offerId, lang, searchLogId: number | null)`.
  - `getSearchLog(db, id): Promise<{ chatId: number; query: string; brand: string | null } | null>` in `order-store.ts`.
  - `Order` gains `searchLogId: number | null`, `searchedCode: string | null`, `matchKind: MatchKind`, `customerTitle: string | null`; `createDraft(…, search: { searchLogId; searchedCode; matchKind; customerTitle } | null, now)`.
  - Match is decided in `startOrder`: search log row of the same chat → `searchByCode(db, row.query, markup, row.brand)` → the result with this `offerId` gives `matchKind`, `displayCode` (stored as `searchedCode`) and `cardTitle(r, lang)` (stored as `customerTitle`). Missing row, other chat, or offer not in the results → `exact`, no search fields.
  - Customer `partLines`: exact → today's; analog* → `[searchedCode, brand, customerTitle?]`. Dealer text unchanged (real `codeRaw`, title).
  - Admin text adds after the part lines: analog → `Клиент искал: <searchedCode> (аналог)`; unverified → `⚠️ Клиент искал: <searchedCode> (непроверенный аналог — проверьте)`.
  - Alternatives (sold out / rejected): `searchByCode(db, o.searchedCode ?? o.codeNorm, markup, brandOfSearchLog)` minus the order's offer, sent with `sender.sendCard(…, o.searchLogId)`.

- [ ] **Step 1: Write the failing tests:**
  - `order-store`: `createDraft stores the search fields`; `getSearchLog returns the row`.
  - `order-service`: `order from an analog card stores searched code, match and customer title`; `search log of another chat starts an exact order` (Review Focus 3); `missing search log id starts an exact order`; `customer summary of an analog order has the customer's code and no dealer code or dealer description`; `dealer message has the real article`; `admin message has the unverified warning line`; `alternatives after a rejection use the searched code and carry the search log id`.
  - `order-messages`: `summary for analog`, `admin line for analog and unverified`.

- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** **Step 4: Run** → PASS; `npm test` green; typecheck clean.

- [ ] **Step 5: Stop.**

### Task 6: Search limit

**Files:**
- Create: `src/search/search-guard.ts`, `test/search-guard.test.ts`
- Modify: `src/config.ts` (`parseSearchLimits(env)`), `src/bot/bot.ts`, `src/ai/tools.ts`, `src/bot/main.ts`, `src/bot/texts.ts`, `.env.example`, `test/config.test.ts`, `test/bot-routing.test.ts`, `test/ai-tools.test.ts`

**Interfaces:**
- Produces:
  - `parseSearchLimits(env): { perHour: number; perDay: number }` — defaults 10 / 30; positive integers, else throw (bot fails fast like other config).
  - `createSearchGuard(deps: { db: Queryable; now: () => Date; limits: { perHour: number; perDay: number }; notifyAdmins: (text: string) => Promise<void> }): SearchGuard` with `allow(chatId: number, who?: { name: string | null; username: string | null }): Promise<boolean>` — admin chats always `true`; counts `search_log` rows of the chat in the last 60 min and 24 h; at or over a limit → `false`, and the first time per chat per UTC day (`INSERT IGNORE INTO search_limit_notices`, `affectedRows === 1`) calls `notifyAdmins` with chat id, name, @username, both counts.
  - `TEXTS.searchLimit` (hy/ru/en): "Too many searches. Please try again later."
  - Direct path: `allow` before `searchByCode`, only when the code candidate has a digit (same rule as logging; a plain word goes on to the AI as today); false → reply `searchLimit`, return. AI tool: `allow` before searching; false → tool result `{ limit_reached: true, note: 'Tell the customer they searched too often and should try later.' }`, nothing logged.

- [ ] **Step 1: Write the failing tests** (`search-guard`): `10 searches in an hour block the 11th`; `30 in a day block the 31st even if spread out`; `admin chat is never blocked`; `admin notice sent once per chat per day` (two blocked calls → one notify; next UTC day → again); `config`: defaults and bad values; `bot-routing`: `limited chat gets the limit text and no search`; `ai-tools`: `limited tool call returns limit_reached and logs nothing`, and Review Focus 5: two tool calls in one turn, the second over the limit → second returns `limit_reached`, turn result normal.

- [ ] **Step 2: Run** → FAIL. **Step 3: Implement** (`notifyAdmins` in `main.ts` sends to `listAdminChats` with `bot.api.sendMessage`, errors logged). **Step 4: Run** → PASS; `npm test` green; typecheck clean.

- [ ] **Step 5: Stop.**

### Task 7: Docs, real data load, and the paid eval question

**Files:**
- Modify: `CLAUDE.md` (architecture: enrichment tables, `npm run enrich:load`, data protection rule, search limit), `.env.example` (already in Task 6 — check), memory `project-status.md`.

- [ ] **Step 1:** `npm run enrich:load` against the real files (local DB). Expected: report with loaded count = number of valid files with a known product; skips listed with reasons.
- [ ] **Step 2:** Restart the bot (background `npm run bot`); with a code that has a verified cross-ref in the loaded data, check from the Bash side with a small `searchByCode` call that results come back as `analog`. (Telegram check is Jora's manual test.)
- [ ] **Step 3:** Update `CLAUDE.md`.
- [ ] **Step 4: Stop and ask Jora** whether to run `npm run eval:ai` for the prompt change, with a cost estimate from the eval script's case count × average tokens per case (read the script and the last eval run notes to estimate). Do not run it without a yes.
- [ ] **Step 5:** Final whole-change review, then report to Jora (no commit).
