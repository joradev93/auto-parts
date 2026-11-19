# VIN → Car (Free Decoding) — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A customer who sends a VIN gets their car decoded for free (own rules → our pattern cache → NHTSA vPIC), confirms it with a button, and gets parts found for that car; customer-named cars enter the shared cache only after rule A + C.

**Architecture:** A new `src/vin/` module: pure VIN rules + WMI table, a vPIC client with injectable `fetch`, a MySQL store (`vin_patterns`, `chat_vehicles`), a decoder, and a `VinService` the bot calls before the code search. The AI never decodes: it gets a one-line car note at the start of the user message and uses it in `search_by_vehicle`. Orders link the chat car; the admin message shows it and offers "✅ Машина верная".

**Tech Stack:** Node 22, TypeScript via tsx, grammY 1.46, mysql2, node:test (`--test-concurrency=1`), local MySQL 8.4, global `fetch`.

**Spec:** `docs/superpowers/specs/2026-11-19-vin-decoding-design.md` (research: `reports/VIN decoder options US EU China.md`).

## Global Constraints

- No commits or pushes without Jora's approval. "Stop" steps = no commit, continue.
- No paid Claude API runs (`npm run eval:ai`) without Jora's approval and a cost estimate (~$0.04 per run). Tests never call the Claude API **and never call vPIC** (fetch is injected).
- Only the bare VIN goes to vPIC: no phone, name or chat id; `User-Agent: zapchast-bot` (no person or project owner names).
- `vin_patterns` holds no serial number; the full VIN lives only in `chat_vehicles.vin` (personal data, like `part_requests.vin`). The full VIN never goes into the AI car note or `search_log`.
- Source priority in `vin_patterns`: `vpic` and `admin` are never overwritten by `customers`; `admin` may overwrite anything.
- VIN decode is not a parts search: no `search_log` row, not in the parts limit. Own cap: 10 `chat_vehicles` rows per chat per UTC day; admin chats exempt.
- Strict tool schemas: no new tool parameters with union types (API limit 16); the tool list does not change shape.
- Fixed bot texts in hy (Armenian script, «պահեստամաս») / ru / en in `src/bot/texts.ts`; staff texts in Russian.
- Test fixtures use made-up VINs/makes for DB rows (`ZZ…` makes where a make reaches fitment); VIN-rule tests use the public sample VINs listed in the tasks.
- Leak rules unchanged: vehicle cards show no code; the AI gets no dealer codes, fitment or cross-refs.

## Review Focus

1. A part code that happens to be 17 characters of VIN alphabet with letters and digits (e.g. a long OEM number) — taken as a VIN. Accepted by the spec; the customer can still type the code with a brand. Pinned in Task 1 (`findVin` on a 16- and 18-char token returns null).
2. vPIC hangs — the customer must get the "which model?" reply within ~4 s, nothing cached. Pinned in Task 2 (timeout → `'error'`) and Task 3 (error → no `vin_patterns` row).
3. A customer presses ✅ on an old VIN after sending a new one — nothing changes, no AI turn. Pinned in Task 5.
4. Admin presses ✅ Машина верная after the dealer already answered — the dealer's verdict line stays, no dealer buttons come back, the pattern is stored. Pinned in Task 7.
5. A Chinese VIN (`L…`) must never reach vPIC, even with a valid check digit. Pinned in Task 3.

---

### Task 1: VIN rules and WMI table (pure)

**Files:**
- Create: `src/vin/vin.ts`, `src/vin/wmi.ts`, `test/vin.test.ts`

**Interfaces:**
- Produces:
  - `type VinRegion = 'north_america' | 'japan' | 'korea' | 'china' | 'europe' | 'other'`
  - `findVin(text: string): { vin: string; rest: string } | null` — first whitespace token that, after uppercasing and removing non-alphanumerics, is 17 chars of `[A-HJ-NPR-Z0-9]` with ≥1 letter and ≥1 digit; `rest` = the text without that token, trimmed, single spaces.
  - `checkDigitValid(vin: string): boolean` — ISO 3779 / 49 CFR 565 transliteration, weights `8,7,6,5,4,3,2,10,0,9,8,7,6,5,4,3,2`, remainder 10 = `X`.
  - `checkDigitRequired(vin: string): boolean` — true for first char `1`–`5`, `L`, `H`.
  - `vinRegion(vin: string): VinRegion` — `1`–`5` NA; `J` japan; `K` korea; `L`,`H` china; `S`–`Z` europe; else other.
  - `patternKey(vin: string): string` — chars 1–8 + 10–11 (10 chars).
  - `modelYear(vin: string, now: Date): number | null` — rules below.
  - `makeFromWmi(vin: string): string | null` (in `wmi.ts`) — uppercase make as our fitment spells it.
  - `displayMake(make: string): string` — `TOYOTA` → `Toyota`, `MERCEDES-BENZ` → `Mercedes-Benz`; makes of ≤3 letters stay upper (`BMW`, `BYD`, `KIA` → `Kia` is an exception list: keep a small list `BMW, BYD, GMC, MG, VW`).

Year rules (`modelYear`): table A=2010 … H=2017, J=2018, K=2019, L=2020, M=2021, N=2022, P=2023, R=2024, S=2025, T=2026, V=2027, W=2028, X=2029, Y=2030, 1=2031 … 9=2039 (and the 1980–2009 cycle: A=1980 … Y=2000, 1=2001 … 9=2009).
- NA, or any VIN whose check digit is valid and region is japan/korea/europe/other: letter at position 7 → 2010+ cycle, digit → 1980–2009 cycle.
- china: the latest cycle year that is ≤ `now` year + 1.
- europe without a valid check digit: only VW Group WMIs (`WVW`,`WV1`,`WV2`,`WVG`,`WAU`,`WA1`,`TMB`,`VSS`) use position 10 (latest cycle year ≤ now+1); else null.
- position 10 = `0`, or a result > now year + 1 → null.

WMI table: a `Record<string, string>` of 3-char WMIs with a source comment (Wikibooks WMI list). Must include at least: all Toyota/Lexus WMIs (`JT*` used: `JTD`,`JTE`,`JTH`,`JTJ`,`JTK`,`JTM`,`JTN`,`2T1`,`2T2`,`2T3`,`4T1`,`4T3`,`5TD`,`5TF`,`5TE`,`JTL`), Honda/Acura, Nissan/Infiniti, Mazda, Mitsubishi, Subaru, Suzuki, Hyundai, Kia, Ford, Chevrolet, Tesla (`5YJ`,`7SA`,`LRW`,`XP7`), BMW, Mercedes-Benz, VW, Audi, Skoda, Porsche, Volvo, Land Rover, and the Chinese list in the spec section 2 (`LC0`,`LGX`,`LPE` BYD; `LW4`,`HLX` Li Auto; `L1N` XPeng; `LJ1`,`HJN` NIO; `LFZ` Leapmotor; `LDP` Voyah; `LFB`,`LFP` Hongqi; `LVV` Chery; `LGW` GWM; `LS5` Changan; `LFV`,`LSV` VW China; `LVG`,`LFM` Toyota China; `LBV` BMW China; `LE4` Mercedes China). `L6T` (Geely/Zeekr shared) is **absent** → null.

- [ ] **Step 1: Write the failing tests** (`test/vin.test.ts`)

```ts
test('findVin takes the first VIN token and returns the rest', () => {
  assert.deepEqual(findVin('JTMBFREV0HJ123456 kalodka'), { vin: 'JTMBFREV0HJ123456', rest: 'kalodka' });
  assert.deepEqual(findVin('vin: jtmbfrev0hj123456, araji'), { vin: 'JTMBFREV0HJ123456', rest: 'vin: araji' });
  assert.equal(findVin('JTMBFREV0HJ12345'), null);   // 16
  assert.equal(findVin('JTMBFREV0HJ1234567'), null); // 18
  assert.equal(findVin('JTMBFREVOHJ123456'), null);  // contains O
  assert.equal(findVin('12345678901234567'), null);  // no letter
});
test('check digit', () => {
  assert.equal(checkDigitValid('1M8GDM9AXKP042788'), true); // classic textbook VIN
  assert.equal(checkDigitValid('1M8GDM9A1KP042788'), false);
  assert.equal(checkDigitRequired('LGXCE4CB1R2065480'), true);
  assert.equal(checkDigitRequired('WVWZZZAUZHW000001'), false);
});
test('pattern drops the check digit and the serial', () => {
  assert.equal(patternKey('JTMBFREV0HJ123456'), 'JTMBFREVHJ');
});
test('model year', () => {
  const now = new Date('2026-11-19T00:00:00Z');
  assert.equal(modelYear('JTMBFREV0HJ123456', now), 2017);       // Japan, valid check digit -> NA table
  assert.equal(modelYear('1M8GDM9AXKP042788', now), 1989);       // digit at position 7
  assert.equal(modelYear('LGXCE4CB1R2065480', now), 2024);       // China
  assert.equal(modelYear('WVWZZZAUZHW000001', now), 2017);       // VW Group, no check digit
  assert.equal(modelYear('WBA00000000000001', now), null);       // BMW EU, position 10 = 0
});
test('WMI', () => {
  assert.equal(makeFromWmi('JTMBFREV0HJ123456'), 'TOYOTA');
  assert.equal(makeFromWmi('LGXCE4CB1R2065480'), 'BYD');
  assert.equal(makeFromWmi('L6T00000000000000'), null);
  assert.equal(vinRegion('LGXCE4CB1R2065480'), 'china');
  assert.equal(displayMake('TOYOTA'), 'Toyota');
  assert.equal(displayMake('BYD'), 'BYD');
});
```
Note for the implementer: `JTMBFREV0HJ123456` must get its **valid** check digit at position 9 (compute it and use that VIN in every test and task that names it); `WVWZZZAUZHW000001` has `Z` at position 9, so it is never valid — that is intended. `1M8GDM9AXKP042788` is the Wikipedia check-digit example.

- [ ] **Step 2: Run** `npx tsx --test test/vin.test.ts` — Expected: FAIL (module not found).
- [ ] **Step 3: Implement** `src/vin/vin.ts` and `src/vin/wmi.ts` with the interfaces above.
- [ ] **Step 4: Run** `npx tsx --test test/vin.test.ts` — Expected: PASS.
- [ ] **Step 5: Stop** (no commit).

---

### Task 2: vPIC client

**Files:**
- Create: `src/vin/vpic.ts`, `test/vpic.test.ts`, `test/fixtures/vpic-camry-2012.json`, `test/fixtures/vpic-eu-nomodel.json`

**Interfaces:**
- Produces:
  - `interface DecodedCar { make: string | null; model: string | null; year: number | null; engine: string | null; chassis: string | null; fuel: string | null; body: string | null }`
  - `type FetchFn = (url: string, init: { signal: AbortSignal; headers: Record<string, string> }) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>`
  - `decodeWithVpic(vin: string, fetchFn: FetchFn, timeoutMs = 4000): Promise<DecodedCar | 'none' | 'error'>`
  - `vpicChassis(series: string): string | null` — `ASV50L/GSV50L/AVV50L` → `ASV50, GSV50, AVV50` (split on `/` and `,`, trim, drop one trailing `L` only when the code is ≥5 chars and ends in digit+`L`; empty → null).

URL: `https://vpic.nhtsa.dot.gov/api/vehicles/DecodeVinValues/<VIN>?format=json`. Read `Results[0]`: `Make`, `Model`, `ModelYear`, `Series`, `EngineModel`, `DisplacementL`, `FuelTypePrimary`, `BodyClass`, `ErrorCode`. Accept only when `Model` is non-empty and every comma-separated `ErrorCode` item is `0` or `1` → `DecodedCar` (`engine` = `EngineModel` or else `<DisplacementL rounded to 1 decimal>L`, empty strings → null, `chassis` = `vpicChassis(Series)`). Answered but not accepted → `'none'`. Timeout, network error, non-2xx, bad JSON → `'error'` (log with `console.error`, VIN not logged in full: last 6 chars masked).

Fixture `vpic-camry-2012.json`: a trimmed real answer shape with `Make: "TOYOTA"`, `Model: "Camry"`, `ModelYear: "2012"`, `Series: "ASV50L/GSV50L/AVV50L"`, `EngineModel: "2AR-FE"`, `ErrorCode: "0"`. Fixture `vpic-eu-nomodel.json`: `Make: "PEUGEOT"`, `Model: ""`, `ModelYear: "1982"`, `ErrorCode: "1,11,14"`.

- [ ] **Step 1: Failing tests**

```ts
test('accepted answer becomes a car with chassis codes', async () => {
  const car = await decodeWithVpic('4T1BF1FK5CU123456', fetchReturning(camry));
  assert.deepEqual(car, { make: 'TOYOTA', model: 'Camry', year: 2012, engine: '2AR-FE', chassis: 'ASV50, GSV50, AVV50', fuel: …, body: … });
});
test('no model or other error codes: none', async () => {
  assert.equal(await decodeWithVpic('VF3XXXXXXXXXXXXXX', fetchReturning(euNoModel)), 'none');
});
test('timeout, HTTP error and network error: error', async () => {
  assert.equal(await decodeWithVpic('4T1BF1FK5CU123456', neverAnswers, 50), 'error');
  assert.equal(await decodeWithVpic('4T1BF1FK5CU123456', status(503)), 'error');
  assert.equal(await decodeWithVpic('4T1BF1FK5CU123456', throwing), 'error');
});
test('only the VIN is in the request', async () => {
  const seen: string[] = []; await decodeWithVpic('4T1BF1FK5CU123456', recording(seen, camry));
  assert.deepEqual(seen, ['https://vpic.nhtsa.dot.gov/api/vehicles/DecodeVinValues/4T1BF1FK5CU123456?format=json']);
});
test('vpicChassis', () => {
  assert.equal(vpicChassis('AXVA70L/GSV70L'), 'AXVA70, GSV70');
  assert.equal(vpicChassis(''), null);
});
```
(`fuel`/`body`: copy the fixture values.)

- [ ] **Step 2: Run** `npx tsx --test test/vpic.test.ts` — Expected: FAIL.
- [ ] **Step 3: Implement** `src/vin/vpic.ts`.
- [ ] **Step 4: Run** `npx tsx --test test/vpic.test.ts` — Expected: PASS.
- [ ] **Step 5: Stop.**

---

### Task 3: Migration, VIN store, decoder, `vin:decode` script

**Files:**
- Create: `migrations/008_vin.sql`, `src/vin/vin-store.ts`, `src/vin/decoder.ts`, `scripts/vin-decode.ts`, `test/vin-store.test.ts`
- Modify: `package.json` (script `"vin:decode": "tsx --env-file-if-exists=.env scripts/vin-decode.ts"`)

**Interfaces:**
- Consumes: Task 1 (`patternKey`, `vinRegion`, `modelYear`, `makeFromWmi`), Task 2 (`decodeWithVpic`, `DecodedCar`, `FetchFn`).
- Produces:
  - Migration `008_vin.sql`: tables `vin_patterns` and `chat_vehicles` exactly as the spec sections 3 and 5 (`pattern CHAR(10) CHARACTER SET ascii COLLATE ascii_bin`, `vin CHAR(17) ascii_bin`, `status VARCHAR(16)`, `source VARCHAR(16)`, `pending_used TINYINT NOT NULL DEFAULT 0`, index `(telegram_chat_id, created_at)` on `chat_vehicles`, index `pattern` on `chat_vehicles`); `ALTER TABLE orders ADD COLUMN chat_vehicle_id INT UNSIGNED NULL` + FK to `chat_vehicles(id)`.
  - `type PatternSource = 'vpic' | 'admin' | 'customers' | 'vpic_none'`
  - `type CarSource = 'vpic' | 'admin' | 'customers' | 'customer' | 'local'`
  - `type ChatVehicleStatus = 'asked' | 'confirmed' | 'wrong' | 'need_model'`
  - `interface ChatVehicle extends DecodedCar { id: number; chatId: number; vin: string; pattern: string; source: CarSource; status: ChatVehicleStatus; pendingText: string | null; pendingUsed: boolean; rejected: string | null; createdAt: Date }`
  - `getPattern(db, pattern): Promise<{ car: DecodedCar; source: PatternSource; checkedAt: Date } | null>`
  - `savePattern(db, pattern, car: DecodedCar, source: PatternSource, now: Date): Promise<boolean>` — upsert with priority: `admin` always writes; `vpic`/`vpic_none` write unless the row is `admin`; `customers` writes only over nothing or `vpic_none` or `customers`. Returns whether it wrote.
  - `createChatVehicle(db, row: Omit<ChatVehicle, 'id' | 'createdAt' | 'pendingUsed'>, now): Promise<number>`
  - `getChatVehicle(db, chatId, now): Promise<ChatVehicle | null>` — newest row of the last 24 h, any status.
  - `getChatVehicleById(db, id): Promise<ChatVehicle | null>`
  - `updateChatVehicle(db, id, patch: Partial<Pick<ChatVehicle, 'make'|'model'|'year'|'engine'|'chassis'|'source'|'status'|'pendingUsed'|'rejected'>>, now): Promise<void>` (sets `confirmed_at` when status becomes `confirmed`).
  - `countChatVehiclesToday(db, chatId, now): Promise<number>` (UTC day).
  - `decodeVin(db, vin, deps: { fetchFn: FetchFn; now: () => Date }): Promise<{ car: DecodedCar; source: CarSource }>` in `decoder.ts`:
    1. local: `make = makeFromWmi`, `year = modelYear`, rest null, source `local`;
    2. cache: a `vpic`/`admin`/`customers` row → that car + source; a `vpic_none` row younger than 30 days → local result, no vPIC call;
    3. vPIC only when region ≠ china **or** WMI is `LRW`; car → `savePattern(..., 'vpic')`, return it (vPIC year wins; vPIC make kept as vPIC gives it, uppercase); `'none'` → `savePattern(local, 'vpic_none')`, return local; `'error'` → return local, store nothing.

- [ ] **Step 1: Failing tests** (`test/vin-store.test.ts`, rolled-back transaction per test like `search-by-vehicle.test.ts`; fetch stubs count calls)

```ts
test('vPIC answer is cached by pattern: the second VIN of the same car makes no call', …
  // decodeVin(conn, '4T1BF1FK5CU123456') then '4T1BF1FK9CU999999' (same pattern, valid check digits) → calls === 1, both Camry 2012, source 'vpic'
test('vpic none is cached for 30 days, then asked again', …
  // now = t0: one call, none; now = t0 + 10 days: zero calls; now = t0 + 31 days: one call
test('vPIC error stores nothing and returns the local decode', …
  // fetch throws → car.make 'TOYOTA', car.model null, source 'local'; getPattern → null
test('a Chinese VIN never reaches vPIC', …
  // decodeVin(conn, 'LGXCE4CB1R2065480') → calls === 0, make 'BYD', year 2024, source 'local'
test('Tesla Shanghai LRW goes to vPIC', …  // calls === 1
test('customers never overwrite vpic or admin; admin overwrites everything', …
  // savePattern vpic → savePattern customers returns false; savePattern admin returns true and wins
test('chat vehicle: newest row of 24 h, any status; count per UTC day', …
```

- [ ] **Step 2: Run** `npm run migrate && npx tsx --env-file-if-exists=.env --test test/vin-store.test.ts` — Expected: FAIL (module not found).
- [ ] **Step 3: Implement** migration, `vin-store.ts`, `decoder.ts`.
- [ ] **Step 4: Run** the same command — Expected: PASS.
- [ ] **Step 5: Implement** `scripts/vin-decode.ts`: arg = VIN; prints `findVin` result, region, check digit (valid/required), pattern, local decode, the cache row, then the result of `decodeVin` with real `fetch` (this is a free NHTSA call, allowed). Run `npm run vin:decode -- 4T1BF1FK5CU123456` — Expected: a Camry 2012 line with chassis `ASV50, GSV50, AVV50` (needs network). If the sandbox has no network, record that and move on.
- [ ] **Step 6: Stop.**

---

### Task 4: Car note, chassis lists and the AI side

**Files:**
- Create: `src/vin/car-note.ts`, `test/car-note.test.ts`
- Modify: `src/search/search-by-vehicle.ts` (chassis list), `src/ai/tools.ts` (`ToolContext.chatCar`, claim, `byVin`), `src/ai/turn.ts` (load chat car into the tool context), `src/ai/system-prompt.ts` (rule 3), `test/search-by-vehicle.test.ts`, `test/ai-tools.test.ts`

**Interfaces:**
- Consumes: Task 3 (`ChatVehicle`, `getChatVehicle`, `updateChatVehicle`), Task 1 (`displayMake`).
- Produces:
  - `carLabel(car: Pick<DecodedCar,'make'|'model'|'year'|'engine'>): string` — `Toyota RAV4 2017, 2AR-FE`; missing parts left out (`BYD 2024`).
  - `carNote(v: ChatVehicle): string` — exactly one line ending in `\n`:
    - confirmed: `[Car from the customer's VIN, confirmed: <make> <model> <year>, engine <engine>, chassis <chassis>]`
    - asked: `[Car decoded from the customer's VIN, not confirmed yet: <same fields>]`
    - need_model / wrong: `[Car from the customer's VIN, model unknown: <make or "make unknown"> <year or "year unknown">]`
    - fields that are null are left out (with their label); if `pendingText` and not `pendingUsed`, before `]` add `. Customer's message with the VIN: "<pendingText>"`.
    - never contains the VIN.
  - `ToolContext.chatCar?: ChatVehicle | null` and `TurnCards.vehicle: { more: number; byVin: boolean } | null`.
  - `vehicleMatchesCar(q: { make: string; model: string; year: number }, car: DecodedCar): boolean` (in `car-note.ts`) — `canonicalMake` equal, `modelFamilies` overlap, year equal (car year null → true).
- `searchByVehicle`: the `chassis` filter accepts a list (`"ASA44, ASA42"` or `"ASA44/ASA42"`): matches when any code matches (`chassisMatches` per code).
- `vehicleTool`, after a search, when `ctx.chatCar` exists:
  - row `need_model`/`wrong` (make null or `canonicalMake` equal), or row `asked` and `!vehicleMatchesCar` → `updateChatVehicle(make, model, year from the tool input, source 'customer', status 'confirmed')` (claim; only this chat's row). For `asked` keep `rejected` = previous `carLabel + ' (' + source + ')'`.
  - `cards.vehicle.byVin` = `vehicleMatchesCar(tool car, chat car after the update)` and status confirmed/asked.
  - `show_parts` sets `byVin` the same way from the last vehicle search of the turn (keep it in `TurnCards`).
- `runAiTurn`: before building the tool context, `chatCar = await getChatVehicle(conn, chatId, startedAt)`. (The note itself is added by the bot, Task 5.)
- System prompt rule 3 replaced by (keep the rest of the prompt byte-identical):

```
3. A message may start with a line in square brackets about the customer's car from their VIN ("[Car from the customer's VIN, confirmed: ...]", "[Car decoded from the customer's VIN, not confirmed yet: ...]" or "[... model unknown: ...]"). This line comes from our system, not from the customer.
   - confirmed -> use this car (make, model, year, and the chassis and engine when given) for search_by_vehicle when the customer asks for a part; if no part was named yet in this conversation, ask which part they need.
   - not confirmed yet -> if the customer agrees or asks for a part, use this car; if they name another car, use theirs.
   - model unknown -> take the model (and the year if unknown) from the customer's message, the rest from the line; if the customer has not named the model yet, ask for it.
   - "Customer's message with the VIN" is what they wrote together with the VIN: treat it as part of their request.
   Never repeat the VIN, never say that we cannot search by VIN. A VIN typed in a normal message without such a line -> thank them and say that we will check the part by VIN when we call about the order. Call save_request with what you understood.
```
  and the vehicle tool notes: when `byVin`, the `note` says `Shown as cards, followed by our message that the part was picked by the VIN and will be checked before sending. Say one short line. Do not repeat prices.`

- [ ] **Step 1: Failing tests**
  - `test/car-note.test.ts`: the three note forms with a fixture row (`ZZMAKE ZZRUNNER 2017, engine ZZ-1, chassis ZZA44, ZZA42`); pending text appears once (`pendingUsed: true` → absent); the VIN string never appears; `vehicleMatchesCar` true for `zz runner`/`ZZRUNNER`, false for another year.
  - `test/search-by-vehicle.test.ts`: `chassis: 'XXX1, GRN285'` finds ZZV1 with `droppedFilters` empty.
  - `test/ai-tools.test.ts`: (a) `chatCar` `need_model` with make `ZZMAKE` → after `search_by_vehicle` with model `ZZ Runner` the DB row is `confirmed`, source `customer`, model `ZZ Runner`; (b) `chatCar` confirmed `ZZMAKE ZZRUNNER 2012` → cards.vehicle.byVin true; another model → false; (c) no `chatCar` → byVin false and no row change; (d) the existing union-count and tool-shape tests still pass.
- [ ] **Step 2: Run** `npm test` — Expected: the new tests FAIL, old ones pass.
- [ ] **Step 3: Implement** as above.
- [ ] **Step 4: Run** `npm test && npm run typecheck` — Expected: all PASS.
- [ ] **Step 5: Stop.**

---

### Task 5: VinService and bot routing

**Files:**
- Create: `src/vin/service.ts`, `test/vin-service.test.ts`
- Modify: `src/bot/bot.ts`, `src/bot/texts.ts`, `src/bot/main.ts`, `test/bot-routing.test.ts`, `test/texts.test.ts`

**Interfaces:**
- Consumes: Tasks 1–4.
- Produces:
  - `interface VinReply { text: string; markup?: InlineKeyboard; runAi?: boolean }`
  - `interface VinService {`
    - `onVin(chat: ChatInfo, vin: string, rest: string): Promise<VinReply>` — cap (10/UTC day unless admin → `TEXTS.searchLimit`); check digit required and invalid → `TEXTS.vinBadCheck`, no row; `decodeVin`; row with status `asked` when model known else `need_model`, `pendingText = rest || null`; reply `vinConfirm` + buttons (`vinYes` → `v:<id>:y`, `vinNo` → `v:<id>:n`), or `vinAskModel` (`{car}`; year unknown → `vinAskModelYear`), or `vinAskCar` when make unknown.
    - `onButton(chat: ChatInfo, rowId: number, yes: boolean): Promise<VinReply | null>` — null when the row is not the chat's newest or not `asked` (stale). Yes → status confirmed, `{ text: '', runAi: true }`. No → `rejected = carLabel + ' (' + source + ')'`, status `need_model`, `{ text: TEXTS.vinWrongAskCar }`.
    - `aiText(chatId: number, text: string): Promise<string>` — newest row → `carNote(row) + text` and marks `pendingUsed`; no row → `text`.
  - `}`
  - `createVinService(deps: { db: Queryable; fetchFn: FetchFn; now: () => Date })`.
  - Texts (hy/ru/en): `vinConfirm` (`🚗 {car}\nЭто ваша машина?`), `vinYes` (`✅ Да`), `vinNo` (`✏️ Нет, другая`), `vinAskModel` (`🚗 {car}. Какая это модель?`), `vinAskModelYear` (`🚗 {car}. Какая это модель и какого года?`), `vinAskCar` (`Напишите марку, модель и год машины.`), `vinWrongAskCar` (`Напишите марку, модель и год вашей машины.`), `vinBadCheck` (`Похоже, в VIN опечатка. Проверьте его, пожалуйста.`), `vehicleAlertVin` (`Деталь подобрана по VIN. Перед отправкой мы проверим, что она подходит.`).
  - `BotDeps.vin: VinService`.
- Bot changes:
  - `message:text`: after `toOrderFlow`, before `codeCandidate`: `findVin(text)` → `onVin` → reply; if `runAi` never here. Otherwise unchanged, except the AI path calls `runAiTurn(chatId, await deps.vin.aiText(chatId, text))`.
  - The AI-turn block (typing, `🤔 ...`, text chunks, cards, alert, fallback, delete thinking) moves into `async function aiTurn(ctx, chatId, lang, text)`; the alert uses `vehicleAlertVin` when `turn.cards.vehicle.byVin`.
  - `bot.callbackQuery(/^v:(\d+):([yn])$/)`: `onButton`; null → answer callback only; reply text if non-empty; `runAi` → `aiTurn(ctx, chatId, lang, await deps.vin.aiText(chatId, ''))` (the AI message is just the note). Remove the buttons of the pressed message (`editMessageReplyMarkup` with no markup; errors logged only).
  - Any error in `onVin`, `onButton` or the VIN AI turn → `TEXTS.aiUnavailable` (as the text handler does today); the callback is always answered.
  - `main.ts`: `vin: createVinService({ db: pool, fetchFn: fetch, now: () => new Date() })`.

- [ ] **Step 1: Failing tests**
  - `vin-service.test.ts` (DB, stub fetch): Camry VIN + "kalodka" → confirm text with `Toyota Camry 2012, 2AR-FE`, two buttons, row `asked` with `pendingText 'kalodka'`; BYD VIN → `vinAskModel` text `🚗 BYD 2024. …`, row `need_model`, fetch not called; bad check digit (`1M8GDM9A1KP042788`) → `vinBadCheck`, no row; 11th VIN of the UTC day → `searchLimit`; admin → no cap; `onButton` yes → confirmed + runAi; stale (older row) → null; no → `need_model` + `rejected` `Toyota Camry 2012, 2AR-FE (vpic)`; `aiText` adds the note once with the pending text, then without it.
  - `bot-routing.test.ts`: a VIN message never calls `searchByCode`/`logSearch`/`allowSearch` and replies with the VinService reply; `v:5:y` with `runAi` runs the AI with the note text; a stale `v:` press sends nothing; vehicle cards with `byVin` → `vehicleAlertVin`.
  - `texts.test.ts`: the new keys exist in hy/ru/en; hy texts have Armenian letters.
- [ ] **Step 2: Run** `npm test` — Expected: new tests FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npm test && npm run typecheck` — Expected: PASS.
- [ ] **Step 5: Stop.**

---

### Task 6: Orders: chat car, admin line, VIN source

**Files:**
- Modify: `src/orders/order-store.ts`, `src/orders/service.ts`, `src/orders/messages.ts`, `test/order-store.test.ts`, `test/order-messages.test.ts`, `test/order-service.test.ts`

**Interfaces:**
- Consumes: Task 3 (`getChatVehicle`, `ChatVehicle`), Task 4 (`carLabel`).
- Produces:
  - `Order.chatVehicleId: number | null`; `createDraft` stores the chat's newest row id when its status is `confirmed` (row of the last 24 h).
  - `getLatestVin` returns the newest of `part_requests.vin` and `chat_vehicles.vin` in the window.
  - `adminOrderText(o, dealerCode, delivery, vin, car: { label: string; source: CarSource; rejected: string | null } | null = null)` — for `matchKind === 'vehicle'` with `car`: the line `⚠️ Подобрано по машине: … — уточните VIN` becomes `🚗 Подобрано по VIN: <label> (<src>)` where `<src>` = `NHTSA` | `подтверждено` | `2 клиента` | `со слов клиента` (vpic | admin | customers | customer). `rejected` → extra line `⚠️ Клиент сказал, что расшифровка неверна: <rejected>`. Non-vehicle orders with a car: just the `🚗 По VIN: <label> (<src>)` line after `VIN:`.

- [ ] **Step 1: Failing tests**: draft with a confirmed chat car stores its id, with an `asked` one stores null; `getLatestVin` picks the newer source; the admin text lines for each source and for `rejected` (exact strings above).
- [ ] **Step 2: Run** `npm test` — Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npm test && npm run typecheck` — Expected: PASS.
- [ ] **Step 5: Stop.**

---

### Task 7: Learning: admin button (A) and two customers (C)

**Files:**
- Modify: `src/orders/service.ts`, `src/orders/messages.ts`, `src/orders/order-store.ts`, `src/bot/bot.ts`, `test/order-service.test.ts`, `test/bot-routing.test.ts`

**Interfaces:**
- Consumes: Task 3 (`savePattern`, `getPattern`), Task 6.
- Produces:
  - `staffMarkup(o: Order, forAdmin: boolean, needsCarConfirm: boolean): InlineKeyboard | undefined` (messages.ts) — dealer buttons while `o.status === 'sent'`; plus `✅ Машина верная` (`vc:<orderId>`) when `forAdmin && needsCarConfirm`. Replaces `dealerAnswerMarkup` at both send sites.
  - `needsCarConfirm` = the order has a chat car with source `customer` or `local`, and `getPattern(pattern)` is not `vpic`/`admin`/`customers`.
  - `OrderService.confirmCar(byChatId: number, orderId: number): Promise<{ callbackText: string; markup?: InlineKeyboard }>` — admins only (others: `STAFF_TEXTS.notAllowed` or the existing equivalent); `savePattern(pattern, chat car, 'admin')`; returns the new admin markup (dealer buttons only if still `sent`). Texts: `STAFF_TEXTS.carConfirmed` = `Машина сохранена для этого VIN.`
  - `answer()` result gains `markup?: InlineKeyboard` = what is left (the `vc` button for an admin when still needed); the `d[ar]` handler edits with it.
  - Rule C, inside `markSent` handling (same transaction as sending): order car source `customer` → find orders with `chat_vehicle_id` rows of the same pattern, status in (`sent`,`accepted`,`rejected`), different `telegram_chat_id` and different `phone`, same `canonicalMake`, overlapping `modelFamilies`, same year → `savePattern(pattern, car, 'customers')`.
  - Bot: `bot.callbackQuery(/^vc:(\d+)$/)` → `confirmCar` → `editMessageReplyMarkup` with the returned markup; callback answered with `callbackText`.

- [ ] **Step 1: Failing tests**: admin press stores `admin` pattern and the next decode of a VIN with that pattern returns source `admin` without fetch; a dealer chat press is refused; press after the dealer answered → pattern saved, returned markup has no dealer buttons; dealer answer keeps the `vc` button for the admin message; rule C: two orders, different chats and phones, same pattern + car → `customers` row; same phone → no row; existing `vpic` row → unchanged.
- [ ] **Step 2: Run** `npm test` — Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npm test && npm run typecheck` — Expected: PASS.
- [ ] **Step 5: Stop.**

---

### Task 8: Docs and eval cases (no paid run)

**Files:**
- Modify: `CLAUDE.md` (core flow step 2–3: VIN decoding, free sources, A + C learning; architecture: `src/vin/`, `npm run vin:decode`), `eval/ai-messages.json` (4 cases: confirmed note + "kalodka" → `search_by_vehicle` with the note's chassis; not-confirmed note + "нет, это Camry 2015" → `search_by_vehicle` Camry 2015; model-unknown note with pending "kalodka" + "Yuan Plus" → `search_by_vehicle` BYD Yuan Plus; note only, no part → no tool, text asks which part).

- [ ] **Step 1:** Update the files. Run `npm test` (eval-ai-lib tests check the JSON shape) — Expected: PASS.
- [ ] **Step 2:** Do **not** run `npm run eval:ai`. Report to Jora that a run costs ~$0.04 and needs his OK.
- [ ] **Step 3: Stop.**
