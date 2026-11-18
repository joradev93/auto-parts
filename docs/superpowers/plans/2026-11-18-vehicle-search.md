# Search by Car — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A customer who names the car (make, model, year) and a part gets matching cards from our fitment data, without a code, with an alert asking for the VIN or the code.

**Architecture:** The loader derives a `part_type` per product (keyword dictionary) and clean model families per fitment row. A new `searchByVehicle` finds in-stock offers by car + type; the AI calls it through a `search_by_vehicle` tool (path B) or picks from a candidate list and calls `show_parts` (path A). Cards found by car carry no dealer code; the bot sends a fixed alert (and "N more") after them. Orders from such cards are `match_kind = 'vehicle'`.

**Tech Stack:** Node 22, TypeScript via tsx, grammY 1.46, mysql2, node:test (`--test-concurrency=1`), local MySQL 8.4, Claude Haiku 5.5 via the existing AI layer.

**Spec:** `docs/superpowers/specs/2026-11-18-vehicle-search-design.md` (builds on `2026-11-18-enrichment-search-design.md`, already implemented in the working tree).

## Global Constraints

- No commits or pushes without Jora's approval. "Stop" steps = no commit, continue.
- No paid Claude API runs (`npm run eval:ai`) without Jora's approval and a cost estimate (~$0.03 per mode). Tests never call the API.
- Car-search cards, their order summaries and every AI tool result contain no dealer article code, no dealer description, no fitment rows.
- Required car fields: make, model, year. Chassis, engine, modification, position only narrow.
- A fitment row with a NULL `year_to` means "still made"; rows with no years match any year. All rows are used, verified or not.
- Pages of 10 offers; each `search_by_vehicle` call (any page) is one search for the per-chat limit and is logged with `source = 'vehicle'`; `show_parts` is not a search.
- Fixed bot texts in hy (Armenian script) / ru / en; staff texts in Russian.
- Test fixtures use made-up `ZZ…` makes/models/codes, never real ones (the local DB holds real data).

## Review Focus

1. A customer model written another way (`4 runner`, `Rav-4`, `Prado`) — must find the same family as the data (`4 RUNNER III`, `RAV 4 III`, `Land Cruiser Prado`). Pinned in Task 1.
2. `LAND CRUISER` must not return `LAND CRUISER PRADO` parts (and `CAMRY` not `CAMRY GRACIA`). Pinned in Tasks 1 and 2.
3. An AI turn that calls `show_parts` with a ref from an earlier turn — tool error "search again", no crash, no cards. Pinned in Task 3.
4. The AI fails (error/limit) after `🤔 ...` was sent — the indicator is still deleted and the fallback text is sent. Pinned in Task 4.
5. A vehicle order's readable search text longer than 64 chars — stored cut, no DB error. Pinned in Task 5.

---

### Task 1: Part types, model families, migration, loader

**Files:**
- Create: `migrations/007_vehicle_search.sql`, `src/enrichment/part-types.ts`, `src/search/model-family.ts`, `test/part-types.test.ts`, `test/model-family.test.ts`
- Modify: `src/enrichment/load.ts`, `scripts/enrich-load.ts`, `test/enrichment-load.test.ts`

**Interfaces:**
- Produces:
  - Migration: `product_info.part_type VARCHAR(64) NULL` + index; table `product_fitment_models (fitment_id INT UNSIGNED, model_family VARCHAR(128) CHARACTER SET ascii COLLATE ascii_bin, PRIMARY KEY (fitment_id, model_family), KEY (model_family), FK → product_fitment(id) ON DELETE CASCADE)`.
  - `PART_TYPES: readonly { type: string; keywords: string[] }[]` (ordered, specific first); `PART_TYPE_NAMES: string[]`; `partTypeOf(nameEn: string | null, nameRu: string | null): string | null`.
  - `modelFamilies(model: string): string[]` — uppercase; drop text in parentheses; drop trailing Roman generation; drop body words; split slash lists reusing the letter prefix; remove spaces and dashes; apply `MODEL_ALIASES` (at least `PRADO` → `LANDCRUISERPRADO`). Empty input → `[]`.
  - `LoadReport.untyped: string[]` (`"BRAND CODE: name"`), filled by `refreshDerived`.
  - `refreshDerived(db: Queryable): Promise<string[]>` — recomputes `part_type` for every `product_info` row and rebuilds `product_fitment_models` for every fitment row; returns the untyped list. `loadAll` calls it at the end (not in dry run).

- [ ] **Step 1: Write the failing tests:**
  - `part-types`: `every current name gets a type` — loop over the 29 `name_en` values listed in the spec's data check (Ball joint…, Steering tie rod end left, Warning contact, brake lining/pad wear, Air filter, Clutch release bearing, Camber adjusting eccentric bolt, Cam sub-assembly, …) → non-null; `specific before general`: `'Steering tie rod end left'` → `'tie rod end'`, `'Steering tie rod'` → `'tie rod'`, `'Tie rod assembly'` → `'tie rod'`, `'Boot inner CV joint kit 65.5x94x22'` → `'cv boot'`, `'Outer CV joint 30x72.5x30'` → `'cv joint'`; `Russian fallback`: `partTypeOf(null, 'Колодки тормозные дисковые передние, комплект')` → `'brake pads'`; `partTypeOf('Something odd', null)` → `null`.
  - `model-family`: `'4 RUNNER III'` → `['4RUNNER']`; `'4Runner'` → `['4RUNNER']`; `'RAV 4 III'` → `['RAV4']`; `'CAMRY (JPP)'` → `['CAMRY']`; `'CAMRY Saloon'` → `['CAMRY']`; `'HILUX VII Pickup'` → `['HILUX']`; `'HILUX VII Platform/Chassis'` → `['HILUX']`; `'RX330/350 (NAP)'` → `['RX330','RX350']`; `'GS300/400/430'` → `['GS300','GS400','GS430']`; `'Land Cruiser Prado'` → `['LANDCRUISERPRADO']`; `'PRADO'` → `['LANDCRUISERPRADO']`; `'LAND CRUISER 200'` → `['LANDCRUISER200']`; `'LAND CRUISER'` ≠ `'LAND CRUISER PRADO'`; `'CAMRY GRACIA'` → `['CAMRYGRACIA']`.
  - `enrichment-load`: `loadAll sets part_type and model families, and reports untyped products` (fixture name `'Ball joint'` → `'ball joint'`; fitment model `'4 RUNNER III'` → family row `4RUNNER`; a second fixture with name `'Something odd'` → in `report.untyped`); `refreshDerived updates unchanged files` (load, change nothing, set `part_type = NULL` by SQL, run `loadAll` again → `'ball joint'` back).

- [ ] **Step 2: Run** `npx tsx --env-file-if-exists=.env --test --test-concurrency=1 test/part-types.test.ts test/model-family.test.ts test/enrichment-load.test.ts` → FAIL (modules missing).
- [ ] **Step 3: Write and apply the migration** (`npm run migrate` → `Applying 007_vehicle_search.sql`). **Implement** the two modules and the loader changes; `scripts/enrich-load.ts` prints `UNTYPED <line>` for each untyped product.
- [ ] **Step 4: Run** → PASS; `npm test` green; `npm run typecheck` clean; `npm run enrich:load` → real report, `untyped` listed (expected: none or few).
- [ ] **Step 5: Stop.**

### Task 2: `searchByVehicle`

**Files:**
- Create: `src/search/search-by-vehicle.ts`, `test/search-by-vehicle.test.ts`
- Modify: `src/search/search-by-code.ts` (export the shared row → result mapping and `MatchKind` gains `'vehicle'`), `src/ai/request-store.ts` (`logSearch` accepts `source: 'vehicle'`), `src/bot/format.ts` (card for `'vehicle'`)

**Interfaces:**
- Consumes: Task 1 columns and `modelFamilies`.
- Produces:
  ```ts
  export type MatchKind = 'exact' | 'analog' | 'analog_unverified' | 'vehicle';
  export interface VehicleQuery {
    make: string; model: string; year: number; partType: string | null;
    chassis?: string | null; engine?: string | null; modification?: string | null; position?: string | null;
  }
  export interface VehicleSearch {
    offers: CodeSearchResult[];   // all matches of partType, match 'vehicle', displayCode '', dealerTitle null; sorted by price
    candidates: { productId: number; name: string; position: string | null }[]; // path A, max 30, names only
    droppedFilters: ('chassis' | 'engine' | 'modification')[];
  }
  export const VEHICLE_PAGE_SIZE = 10;
  export const MAX_CANDIDATES = 30;
  export function searchByVehicle(db: Queryable, q: VehicleQuery, defaultMarkupPercent: number): Promise<VehicleSearch>;
  export function offersForProducts(db: Queryable, productIds: number[], defaultMarkupPercent: number): Promise<CodeSearchResult[]>; // match 'vehicle'
  ```
  - `candidates`: fitting in-stock products with `part_type IS NULL` (when `partType` given and `offers` is empty), or all fitting in-stock products (when `partType` is null). Name = `name_en ?? name_ru`.
  - Make: compared uppercase and trimmed, with a small car-make alias map in this file (`VW` → `VOLKSWAGEN`, `MERCEDES`/`MB` → `MERCEDES-BENZ`, data spellings like `TOYOTA (FAW)` → `TOYOTA`, `FORD USA` → `FORD`), applied to both sides. Do NOT reuse `canonicalBrand` (it merges KIA into HYUNDAI/KIA and AUDI into VAG — right for part brands, wrong for car makes). LEXUS stays LEXUS.
  - `formatCard` for `'vehicle'`: no code line; title, `BRAND · country`, made-in, price (like an analog card without the first line).

- [ ] **Step 1: Write the failing tests** (fixtures: make `ZZMAKE`; products `ZZV1` (`part_type 'ball joint'`, fitment model `'ZZRUNNER III'`, 2009–NULL, chassis `'GRN28#, TRN28#'`, name `'Front lower ball joint right'`), `ZZV2` (`'ball joint'`, model `'ZZCRUISER'`, 2008–2015), `ZZV3` (`'ball joint'`, model `'ZZCRUISER PRADO'`, 2009–2020), `ZZV4` (part_type NULL, model `'ZZRUNNER'`, 2009–2015, name `'Odd part'`), `ZZV5` (`'ball joint'`, model `'ZZRUNNER'`, 2010, out of stock); model families filled by calling `refreshDerived`; description of `ZZV1` contains `'ZZV-1'`):
  - `finds by make, model family and year; case and spacing do not matter` — `{make:'zzmake', model:'zz runner', year: 2012, partType:'ball joint'}` → offers of ZZV1 only.
  - `NULL end year means still made` — year 2030 → ZZV1 found.
  - `year outside the range finds nothing` — 2005 → `[]`.
  - `ZZCRUISER does not return ZZCRUISER PRADO` — model `'zzcruiser'`, 2010 → ZZV2 only; model `'zzcruiser prado'` → ZZV3 only.
  - `chassis narrows with # wildcard; a filter that removes everything is dropped and reported` — chassis `'GRN285'` → ZZV1; chassis `'XXX999'` → ZZV1 and `droppedFilters` = `['chassis']`.
  - `position drops the opposite side` — position `'left'` → `[]` for ZZV1 (`…right`); `'front'` keeps it.
  - `only in-stock offers` — ZZV5 never appears.
  - `untyped products become candidates` — partType `'tie rod'` (no typed match) → `offers` `[]`, `candidates` names `['Odd part']`; partType null → candidates include ZZV1 and ZZV4.
  - `results carry no dealer code or description` — `JSON.stringify(result)` (photo excluded) has no `ZZV1`/`ZZV-1`.
  - `offersForProducts returns vehicle cards for those products`.
  - `bot-format`: `vehicle card has no code line` — `formatCard(searchResult({match:'vehicle', displayCode:'', brand:'FEBEST', names:{…ru:'Опора шаровая'}, brandCountry:'Japan'}), 'ru')` === `'Опора шаровая\nFEBEST · Япония\n… ֏ · в наличии'`.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** **Step 4: Run** → PASS; `npm test` green; typecheck clean.
- [ ] **Step 5: Stop.**

### Task 3: AI tools `search_by_vehicle` and `show_parts`, prompt

**Files:**
- Modify: `src/ai/tools.ts`, `src/ai/system-prompt.ts`, `test/ai-tools.test.ts`

**Interfaces:**
- Consumes: Task 2 `searchByVehicle`, `offersForProducts`, `VEHICLE_PAGE_SIZE`, `PART_TYPE_NAMES` (Task 1), `cardTitle`.
- Produces:
  - `TurnCards` gains `vehicle: { more: number } | null` (set when vehicle cards were added; `more` = results after this page) and `candidates: Map<string, { productId: number; searchLogId: number }>` (refs `c1…`, this turn only).
  - Tool `search_by_vehicle` (strict): `make`, `model`, `year` (integer), `part_type` (enum `PART_TYPE_NAMES` + null), `part_as_written`, `chassis`, `engine`, `modification`, `position` (nullable strings), `page` (integer, null = 1), `reply_language`.
    - Limit check like `search_by_code` (`limit_reached`).
    - Logs `source 'vehicle'`, `query` = `` `${MAKE} ${MODEL} ${year} · ${part_type ?? part_as_written}` `` (cut to 255), `codeNorm ''`.
    - Result: offers → `{ found, shown, more, items: [{ brand, title, match: 'vehicle' }], note }`; else candidates → `{ found: 0, candidates: [{ ref, name, position }], note: 'Pick the ones that match and call show_parts.' }`; else `{ found: 0 }`. Adds `droppedFilters` when non-empty. Page beyond the end → `{ found, shown: 0, more: 0 }`.
  - Tool `show_parts` (strict): `refs` (string array), `reply_language` → cards for those products (`offersForProducts`, max 10), `cards.vehicle` set; unknown ref → `is_error` "Unknown ref: search_by_vehicle again".
  - Prompt (spec "AI prompt"): rule 2 (vehicle search, candidates → show_parts, nothing → ask code/VIN), rule 3 (VIN: thank, will check by VIN when we call; save it; never "cannot search by VIN"), pages ("ещё/next" → next page; "show all" → 10 at a time).
- [ ] **Step 1: Write the failing tests** (`ai-tools`, fixtures as Task 2): `TOOLS has search_by_vehicle and show_parts, strict`; `vehicle search adds vehicle cards and sets the alert`; `page 2 shows the next offers and more counts down` (fixture with 12 in-stock offers of one type → page 1: shown 10, more 2; page 2: shown 2, more 0); `vehicle search is logged as vehicle and counts for the limit` (limited guard → `limit_reached`); `candidates come back without codes, show_parts shows them`; `show_parts with an unknown ref is an error` (Review Focus 3); `tool results contain no dealer code or description`; `SYSTEM_PROMPT has the vehicle, VIN and page rules` (match `/search_by_vehicle/`, `/show_parts/`, `/check.*by VIN when we call/`, `/10 at a time/`).
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** **Step 4: Run** → PASS; `npm test` green; typecheck clean.
- [ ] **Step 5: Stop.** No `eval:ai`.

### Task 4: Bot — alert, "N more", `🤔 ...`

**Files:**
- Modify: `src/bot/bot.ts`, `src/bot/texts.ts`, `test/bot-routing.test.ts`

**Interfaces:**
- Consumes: `TurnCards.vehicle` (Task 3).
- Produces: `TEXTS.vehicleAlert` (ru: "⚠️ Чтобы точно подобрать деталь к вашей машине, пришлите VIN или код детали."), `TEXTS.moreResults` (ru: "Ещё {n} вариантов. Напишите «ещё», чтобы увидеть следующие 10."), `TEXTS.thinking` = `'🤔 ...'` (all languages). After vehicle cards the bot sends one message: alert, plus the "more" line when `more > 0`.

- [ ] **Step 1: Write the failing tests** (`bot-routing`): `vehicle cards are followed by the alert`; `more results add the "more" line`; `code cards get no alert`; `AI path sends 🤔 and deletes it after the answer` (calls include `sendMessage` text `'🤔 ...'` then `deleteMessage` with its id); `🤔 is deleted when the AI turn throws` (Review Focus 4); `direct code hit sends no 🤔`.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement** (send `🤔` after `typing`; delete in `finally`; a failed delete is logged). **Step 4: Run** → PASS; `npm test` green.
- [ ] **Step 5: Stop.**

### Task 5: Orders from vehicle cards, VIN line

**Files:**
- Modify: `src/orders/order-store.ts` (`getSearchLog` returns `source`; `getLatestVin`), `src/orders/service.ts`, `src/orders/messages.ts`, `test/order-store.test.ts`, `test/order-service.test.ts`, `test/order-messages.test.ts`

**Interfaces:**
- Produces:
  - `getSearchLog(db, id): Promise<{ chatId; query; brand; source: 'direct' | 'ai' | 'vehicle' } | null>`.
  - `getLatestVin(db: Queryable, chatId: number, since: Date): Promise<string | null>` — latest non-null `part_requests.vin` of the chat since `since`.
  - `draftSearch`: log `source 'vehicle'` → `{ searchLogId, searchedCode: query.slice(0, 64), matchKind: 'vehicle', customerTitle: name in lang }`.
  - Customer part lines for `'vehicle'`: `[brand, customerTitle?]`.
  - `adminOrderText(o, dealerCode, delivery, vin: string | null)`: vehicle line `⚠️ Подобрано по машине: <searchedCode> — уточните VIN`; `VIN: <vin>` line when given. `notifyNewOrder` passes `getLatestVin(…, now − 30 days)`.
  - Alternatives for a `'vehicle'` order (sold out / rejected): `ORDER_TEXTS.vehicleNoAlternatives` (3 langs: no other options found, send VIN or code), no cards.
- [ ] **Step 1: Write the failing tests:** `order from a vehicle card is a vehicle order without a code in the summary`; `long vehicle search text is cut to 64` (Review Focus 5); `admin message has the vehicle line and the latest VIN`; `rejected vehicle order gets the vehicle no-alternatives text`; `getLatestVin returns the newest VIN in the window`; messages tests for both admin lines.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** **Step 4: Run** → PASS; `npm test` green; typecheck clean.
- [ ] **Step 5: Stop.**

### Task 6: Real data, eval cases, docs, final review

**Files:**
- Modify: `eval/ai-messages.json` (vehicle cases), `CLAUDE.md`, memory `project-status.md`, `product-vision-search.md`

- [ ] **Step 1:** `npm run enrich:load` → `part_type` and families filled for the real 40 files; report untyped names; add dictionary keywords if any (with a test line each).
- [ ] **Step 2:** Small read-only script: `searchByVehicle` for `TOYOTA 4RUNNER 2010 ball joint`, `TOYOTA LAND CRUISER PRADO 2012 stabilizer link`, `LEXUS RX350 2008 …` → print counts (no codes).
- [ ] **Step 3:** Add eval cases: `vehicle-hy` ("toyota 4runner 2010 sharavo uneq?", expect `search_by_vehicle`), `vehicle-ru-more` ("нужны тяги стабилизатора на прадо 150 2012", then "ещё"), `vehicle-vin-after` (vehicle request, then a VIN), `vehicle-not-found` ("kalodka opel astra 2016" → nothing fits → asks code/VIN). Update old car cases whose expected tool changes.
- [ ] **Step 4:** Update `CLAUDE.md` (core flow: car search with alert; AI tools list) and memory (the vision changed: car search shows results with an alert).
- [ ] **Step 5: Stop and ask Jora** to run `npm run eval:ai -- --thinking on` (~$0.03). Do not run without a yes.
- [ ] **Step 6:** Final whole-change review (fresh reviewer), fix Critical/Important with RED→GREEN tests, report. Restart the bot.
