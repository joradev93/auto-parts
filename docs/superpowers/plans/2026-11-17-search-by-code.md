# Search by Code Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A customer sends a part code to the Telegram bot and gets one card per in-stock offer with our customer price and a stub "Order" button.

**Architecture:** Pure helpers (`pricing`, message classification, card formatting) are unit-tested. `searchByCode()` is a DB function taking the connection and default markup as parameters, so the step-3 Claude tool can reuse it; it is tested against local MySQL inside a rolled-back transaction. The grammY handler only wires these together.

**Tech Stack:** Node 22, TypeScript (run with `tsx`), grammY 1.46, mysql2 3.24, `node:test`.

**Spec:** `docs/superpowers/specs/2026-11-17-search-by-code-design.md`

## Global Constraints

- **No commits.** There is no git repo; Jora reviews the working tree in his IDE. Every task ends with "stop, report changed files", never `git commit`.
- Never return or display dealer name/code/id or exact quantity to the customer.
- Customer price is never below the dealer price; rounded **up to the next 10 AMD**.
- Integer math for pricing (no `price * 1.05`).
- Default markup: env `DEFAULT_MARKUP_PERCENT`, **15** when unset; `dealers.markup_percent` NULL = use default; AUTOGO = **5**.
- Exact match on `normalizeCode()` only (from `src/lib/normalize.ts`).
- Replies are plain text (no `parse_mode`), language from Telegram `language_code`: `hy` / `ru` / else `en`.
- Code, comments, docs in English.

## Review Focus

1. Armenian or Russian words (`արգելակ`, `колодки`) must not be searched as a code — `колодки` would otherwise normalize to `KOOK` — and must get the "search by description coming soon" reply. → Task 3 test.
2. Bot commands other than `/start` (e.g. `/help`) must not be searched as a code. → Task 3 test.
3. A dealer with own markup `0` must NOT fall back to the 15% default (0 ≠ NULL). → Task 2 test.
4. Query typed with separators / lowercase / Cyrillic look-alikes (`zzт-001`) must find the product. → Task 2 test.
5. Invalid `DEFAULT_MARKUP_PERCENT` (`abc`, `-5`) must fail loudly at startup; empty string = 15. → Task 1 test.

---

### Task 1: Pricing and default markup config

**Files:**
- Create: `src/lib/pricing.ts`
- Modify: `src/config.ts` (add markup parsing + export)
- Modify: `.env.example` (add `DEFAULT_MARKUP_PERCENT=15` with a comment)
- Test: `test/pricing.test.ts`, `test/config.test.ts`

**Interfaces:**
- Produces: `customerPriceAmd(dealerPriceAmd: number, markupPercent: number): number` in `src/lib/pricing.ts`
- Produces: `parseMarkupPercent(raw: string | undefined): number` and `export const defaultMarkupPercent: number` (= `parseMarkupPercent(process.env.DEFAULT_MARKUP_PERCENT)`) in `src/config.ts`

- [ ] **Step 1: Write failing tests**

`test/pricing.test.ts`:
```ts
test('adds markup and rounds up to 10 AMD', () => {
  assert.equal(customerPriceAmd(800, 5), 840);    // float trap: 800*1.05 = 840.0000000000001
  assert.equal(customerPriceAmd(1428, 5), 1500);  // 1499.4 -> 1500
  assert.equal(customerPriceAmd(1000, 15), 1150);
  assert.equal(customerPriceAmd(100, 12.5), 120); // 112.5 -> 120
});
test('zero markup still rounds up, never below dealer price', () => {
  assert.equal(customerPriceAmd(850, 0), 850);
  assert.equal(customerPriceAmd(862, 0), 870);
});
```
`test/config.test.ts`:
```ts
test('parseMarkupPercent defaults to 15', () => {
  assert.equal(parseMarkupPercent(undefined), 15);
  assert.equal(parseMarkupPercent(''), 15);
});
test('parseMarkupPercent accepts numbers', () => {
  assert.equal(parseMarkupPercent('5'), 5);
  assert.equal(parseMarkupPercent('12.5'), 12.5);
  assert.equal(parseMarkupPercent('0'), 0);
});
test('parseMarkupPercent rejects invalid values', () => {
  assert.throws(() => parseMarkupPercent('abc'), /DEFAULT_MARKUP_PERCENT/);
  assert.throws(() => parseMarkupPercent('-5'), /DEFAULT_MARKUP_PERCENT/);
});
```

- [ ] **Step 2: Run `npm test`** — expected: the new tests FAIL (modules/exports missing).

- [ ] **Step 3: Implement**

`customerPriceAmd`: convert markup to basis points (`Math.round(markupPercent * 100)`), then
```ts
Math.ceil((dealerPriceAmd * (10_000 + bp)) / 100_000) * 10
```
`parseMarkupPercent`: trimmed empty/undefined → 15; otherwise `Number()`; not finite or `< 0` → throw `Error` whose message names `DEFAULT_MARKUP_PERCENT`.

- [ ] **Step 4: Run `npm test` and `npm run typecheck`** — expected: all PASS, no type errors.

- [ ] **Step 5: Stop.** No commit. Report changed files.

---

### Task 2: Migration and `searchByCode`

**Files:**
- Create: `migrations/002_dealer_markup.sql`
- Create: `src/search/search-by-code.ts`
- Modify: `package.json` — `"test": "tsx --env-file-if-exists=.env --test test/*.test.ts"` (integration test needs DB env)
- Test: `test/search-by-code.test.ts`

**Interfaces:**
- Consumes: `customerPriceAmd` (Task 1), `normalizeCode` (`src/lib/normalize.ts`), `pool` (`src/db.ts`, test only)
- Produces:
```ts
export interface CodeSearchResult {
  offerId: number;
  brand: string;
  codeRaw: string;
  title: string | null;
  priceAmd: number; // customer price
}
export type Queryable = Pick<import('mysql2/promise').Pool, 'query'>;
export async function searchByCode(db: Queryable, query: string, defaultMarkupPercent: number): Promise<CodeSearchResult[]>;
```

- [ ] **Step 1: Write migration** `002_dealer_markup.sql`:
```sql
ALTER TABLE dealers ADD COLUMN markup_percent DECIMAL(5,2) NULL AFTER telegram_chat_id; -- NULL = use DEFAULT_MARKUP_PERCENT
UPDATE dealers SET markup_percent = 5 WHERE code = 'AUTOGO';
```

- [ ] **Step 2: Run `npm run migrate`** — expected: `Applying 002_dealer_markup.sql` / `Applied 1 migration(s).`

- [ ] **Step 3: Write failing integration test** `test/search-by-code.test.ts`

Setup per test: `conn = await pool.getConnection(); await conn.beginTransaction()`; teardown: `conn.rollback(); conn.release()`; after all: `pool.end()`. Fixtures (brand `ZZTEST`, so they never collide with real data):
- dealers: `ZZ_A` markup `5`, active; `ZZ_B` markup `NULL`, active; `ZZ_C` markup `0`, active; `ZZ_OFF` markup `5`, `is_active = 0`
- products: P1 `ZZTEST` / `ZZT001` / raw `ZZT-001` / description `Колодки`; P2 `ZZTEST` / `ZZT002` / raw `ZZT-002` / description `NULL`
- offers: P1@ZZ_A price 800 qty 3 → 840; P1@ZZ_B price 800 qty 1 → 920 (default 15); P1@ZZ_C price 862 qty 1 → 870; P1@ZZ_OFF price 100 qty 5 (inactive → excluded); P2@ZZ_A price 500 qty 0 (excluded); P2@ZZ_B price 300 qty 2 dealer_title `Датчик` → 350

Tests (call `searchByCode(conn, query, 15)`):
```ts
test('returns all in-stock offers of active dealers, cheapest first', ...)
  // query 'ZZT001' -> priceAmd [840, 870, 920]; all brand 'ZZTEST', codeRaw 'ZZT-001', title 'Колодки'
test('own markup 0 does not fall back to default', ...)
  // the 862 offer -> 870, not 990
test('normalizes the query', ...)
  // 'zzт-001' (Cyrillic т) -> 3 results
test('falls back to dealer title and skips qty 0', ...)
  // 'ZZT002' -> exactly one result { priceAmd: 350, title: 'Датчик' }
test('result has no dealer fields', ...)
  // Object.keys(r).sort() deep-equals ['brand','codeRaw','offerId','priceAmd','title']
test('empty or unknown code returns []', ...)
  // ' - ' -> [], 'ZZT999' -> []
```

- [ ] **Step 4: Run `npm test`** — expected: new tests FAIL (module missing).

- [ ] **Step 5: Implement `searchByCode`**

Empty `normalizeCode(query)` → return `[]` without querying. One SELECT joining `products → offers → dealers` with `code_norm = ?`, `qty > 0`, `is_active = 1`, selecting `offers.id`, `brand`, `code_raw`, `COALESCE(products.description, offers.dealer_title)`, `price_amd`, `markup_percent`. mysql2 returns DECIMAL as string → `Number()`; NULL → `defaultMarkupPercent`. Compute `priceAmd` with `customerPriceAmd`, sort in JS by `priceAmd`, then `brand`, `codeRaw`, `offerId` (markup differs per dealer, so SQL order by dealer price is not enough).

- [ ] **Step 6: Run `npm test` and `npm run typecheck`** — expected: all PASS.

- [ ] **Step 7: Check real data** — `searchByCode(pool, '3003435120', 15)` via a scratch script → one result, `priceAmd` 840, `title` `Сигнализатор, износ тормозных колодок`.

- [ ] **Step 8: Stop.** No commit. Report changed files.

---

### Task 3: Message classification, texts and card formatting

**Files:**
- Create: `src/bot/texts.ts` (move `Lang`, `clientLang`, `TEXTS` out of `src/bot/main.ts`)
- Create: `src/bot/format.ts`
- Test: `test/bot-format.test.ts`

**Interfaces:**
- Consumes: `CodeSearchResult` (Task 2), `normalizeCode`
- Produces in `src/bot/texts.ts`: `type Lang = 'hy' | 'ru' | 'en'`, `clientLang(ctx: Context): Lang`, `TEXTS` with keys `start`, `notFound`, `freeTextSoon`, `inStock`, `orderButton`, `orderSoon` (each `Record<Lang, string>`; `notReady` removed)
- Produces in `src/bot/format.ts`:
  - `codeCandidate(text: string): string | null` — `null` if text starts with `/`, or contains any letter (`/\p{L}/u`) that is not Latin and not one of the Cyrillic look-alikes handled by `normalizeCode` (`АВЕЁКМНОРСТУХ`, any case) — i.e. real words like `колодки` or Armenian text; else normalized code if length 3–20, else `null`
  - `isSingleWord(text: string): boolean` — trimmed text has no whitespace
  - `formatAmd(amount: number): string` — `1500` → `'1 500 ֏'`, `840` → `'840 ֏'`
  - `formatCard(r: CodeSearchResult, lang: Lang): string`

Texts (ru / en / hy):
| key | ru | en | hy |
|---|---|---|---|
| notFound | `Ничего не нашли по этому коду. Проверьте код или опишите деталь.` | `Nothing found for this code. Check the code or describe the part.` | `Այս կոդով ոչինչ չգտնվեց։ Ստուգեք կոդը կամ նկարագրեք մասը։` |
| freeTextSoon | `Поиск по описанию скоро будет. Пока пришлите код детали.` | `Search by description is coming soon. For now, send a part code.` | `Նկարագրությամբ որոնումը շուտով կլինի։ Առայժմ ուղարկեք մասի կոդը։` |
| inStock | `в наличии` | `in stock` | `առկա է` |
| orderButton | `Заказать` | `Order` | `Պատվիրել` |
| orderSoon | `Заказы скоро будут доступны.` | `Ordering is coming soon.` | `Պատվերները շուտով հասանելի կլինեն։` |

- [ ] **Step 1: Write failing tests** `test/bot-format.test.ts`
```ts
test('codeCandidate returns normalized code for code-like text', () => {
  assert.equal(codeCandidate('300-343-5120'), '3003435120');
  assert.equal(codeCandidate('opel astra'), 'OPELASTRA');
  assert.equal(codeCandidate('о-3002'), 'O3002'); // Cyrillic о typed on Russian layout
});
test('codeCandidate rejects too short, too long, commands and real words in other scripts', () => {
  assert.equal(codeCandidate('ab'), null);
  assert.equal(codeCandidate('2006 tiv opel astra kalodka'), null); // 23 chars
  assert.equal(codeCandidate('/help'), null);
  assert.equal(codeCandidate('արգելակ'), null);
  assert.equal(codeCandidate('колодки'), null); // would normalize to 'KOOK' without the letter check
});
test('isSingleWord', () => {
  assert.equal(isSingleWord(' O-3002 '), true);
  assert.equal(isSingleWord('opel astra'), false);
});
test('formatAmd adds thousands separator', () => {
  assert.equal(formatAmd(840), '840 ֏');
  assert.equal(formatAmd(1500), '1 500 ֏');
  assert.equal(formatAmd(150000), '150 000 ֏');
});
test('formatCard ru', () => {
  const r = { offerId: 7, brand: 'MEYLE', codeRaw: '3003435120', title: 'Сигнализатор', priceAmd: 840 };
  assert.equal(formatCard(r, 'ru'), 'MEYLE 3003435120\nСигнализатор\n840 ֏ · в наличии');
});
test('formatCard without title has no empty line', () => {
  const r = { offerId: 7, brand: 'SAKURA', codeRaw: 'A-1190', title: null, priceAmd: 1500 };
  assert.equal(formatCard(r, 'en'), 'SAKURA A-1190\n1 500 ֏ · in stock');
});
```
- [ ] **Step 2: Run `npm test`** — expected: new tests FAIL.

- [ ] **Step 3: Implement** `texts.ts` (move from `main.ts`, add keys above) and `format.ts`. `formatAmd` groups thousands with a regular space (do not rely on `Intl` locale output).

- [ ] **Step 4: Run `npm test` and `npm run typecheck`** — expected: all PASS.

- [ ] **Step 5: Stop.** No commit. Report changed files.

---

### Task 4: Wire search into the bot

**Files:**
- Modify: `src/bot/main.ts`

**Interfaces:**
- Consumes: `searchByCode`, `CodeSearchResult` (Task 2); `codeCandidate`, `isSingleWord`, `formatCard` (Task 3); `TEXTS`, `clientLang` (Task 3); `defaultMarkupPercent` (Task 1); `pool` (`src/db.ts`)

- [ ] **Step 1: Replace the placeholder text handler**

```
message:text →
  code = codeCandidate(text)
  results = code ? await searchByCode(pool, code, defaultMarkupPercent) : []
  results.length > 0 → for each r (in order, awaited): reply(formatCard(r, lang),
                         reply_markup: new InlineKeyboard().text(TEXTS.orderButton[lang], `order:${r.offerId}`))
  else code && isSingleWord(text) → reply(TEXTS.notFound[lang])
  else → reply(TEXTS.freeTextSoon[lang])
```
Add `bot.callbackQuery(/^order:\d+$/, ctx => ctx.answerCallbackQuery({ text: TEXTS.orderSoon[lang] }))`. Keep `/start` registered before the text handler. Close `pool` on SIGINT/SIGTERM after `bot.stop()`.

- [ ] **Step 2: Run `npm run typecheck` and `npm test`** — expected: all PASS.

- [ ] **Step 3: Manual check (needs `BOT_TOKEN` in `.env`)** — `npm run bot`, then in Telegram:
  - `3003435120` → one card `MEYLE 3003435120 / Сигнализатор, износ тормозных колодок / 840 ֏ · в наличии` + button
  - `o-3002` → card `SAKURA O3002 … 840 ֏` (800 × 1.05)
  - tap "Заказать" → toast "Заказы скоро будут доступны."
  - `ZZZ999` → notFound; `opel astra kalodka` → freeTextSoon; `/help` → freeTextSoon
  If `BOT_TOKEN` is missing, skip and report that the live check was not done.

- [ ] **Step 4: Stop.** No commit. Report changed files and results of the manual check.
