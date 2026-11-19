# VIN → car (free decoding) — design

Date: 2026-11-19. Status: for Jora's review (builder check done).
Builds on: `2026-11-18-vehicle-search-design.md` (search by car, vehicle cards,
alert), `2026-11-18-orders-design.md` (order flow, admin message),
`2026-11-18-enrichment-search-design.md` (leak rules, search limit).
Research behind it: `reports/VIN decoder options US EU China.md`.

## Intent

Customers send a VIN. Today the bot only saves it ("we will check by VIN when
we call"). Now the bot decodes the VIN into make, model, model year (and for
many US cars engine and chassis code), asks the customer to confirm the car,
and then searches parts by car with the existing search by car.

Why now: Jora wants a working demo for investors. It must cost **$0** — paid
decoders (Cardog for Chinese cars, Vincario for European cars) come later as
extra sources, without a redesign.

Why it works well for the demo: most of our fitment data is Toyota/Lexus, and
the free US database (NHTSA vPIC) decodes US-market Toyota/Lexus VINs down to
the chassis code (`Series` = `ASA44L`), which matches our fitment chassis lists
(`ASA4#`).

## Goals

1. Detect a VIN in a customer message and do **not** search it as a part code.
2. Decode it for free, in this order:
   1. **Our own rules** (no network): format, check digit, maker from the WMI
      (characters 1–3), model year from character 10, plant (character 11).
   2. **Our cache** of decoded VIN patterns (see "VIN pattern").
   3. **NHTSA vPIC** online API — only for VINs that can be US-market
      (see routing). Never for Chinese (`L`, `H`) VINs.
3. Ask the customer to confirm the car with buttons; when a part was named,
   search parts for the confirmed car.
4. When we cannot get the model (most European and Chinese VINs), ask the
   customer for it (and the year if unknown).
5. **Learn** from customers safely: a customer's answer goes into the shared
   cache only after it is confirmed (rule "A + C" below).
6. Jora sees the decoded car and its source in the admin order message.

## Non-goals

- Paid decoders (Cardog, Vincario, 17vin, parts-catalogs.com, TecDoc). The
  decoder has a "source" interface so they can be added later.
- Japanese-market frame numbers (`GRJ150-0012345`): not a 17-character VIN.
- VIN → OEM part numbers (parts catalogs).
- Showing the dealer the VIN (unchanged: dealer sees part, qty, price only).
- Gulf-spec (UAE) VIN special handling (they go through the same routing).

## Anti-goals

- A VIN is searched as a part code, or uses up the parts-search limit.
- One customer (or a scammer) can change the car that other customers see for
  a VIN pattern by typing a wrong car.
- Customer data leaves our system: only the bare VIN goes to NHTSA, never the
  phone, name or chat id.
- vPIC being slow or down breaks the chat.
- A wrong car is shown as certain: the customer always confirms first.

## Decisions (Jora, 2026-11-19)

1. Free only for now. Paid services later.
2. Own tables first, then free services, chosen by region: a Chinese VIN never
   goes to the US service.
3. Save every decoding result so the same car is not decoded again.
4. Learn the car from customers **only after it is confirmed**:
   - **A:** Jora presses "✅ Машина верная" in the admin order message, or
   - **C:** two different customers (different chat and different phone) sent
     orders for the same VIN pattern with the same car.
5. vPIC **online** API (not the offline package). Only the VIN is sent.

## Approaches considered

| Approach | Trade-off | Chosen |
|---|---|---|
| vPIC online API + our cache | Free, no install, always current data. Needs network; NHTSA publishes no rate limit. The cache keeps calls rare. | **Yes** |
| Offline vPIC (`@cardog/corgi`, SQLite) | No network, 40–90 ms. But 84 MB install, data from March 2026, project looks unmaintained, does not install on Node 24. | No (fallback idea only) |
| Official vPIC DB download | Monthly data, but PostgreSQL 17 / SQL Server only — a second DB engine for us. | No |
| Paid APIs now | Cover EU/China, but cost money and Jora wants $0 for the demo. | Later |
| Decode inside the AI (a `decode_vin` tool) | Extra AI round per VIN (cost, time), the AI may guess. | No |
| **Decode in code before the AI**, confirm with buttons, then give the AI the confirmed car | Deterministic, no AI cost for the decode, works when the AI is down. | **Yes** |

## How it works

### 1. Detecting a VIN

A token of the message (split on spaces) is a VIN when, after `normalizeCode`:
- it has exactly 17 characters from `A–H J–N P R–Z 0–9` (no I, O, Q),
- it has at least one letter and at least one digit.

Check digit (position 9, standard weights): compulsory for North America
(first character `1`–`5`) and China (`L`, `H`).
- Region with a compulsory check digit and the digit is wrong → the bot replies
  "the VIN looks wrong, please check it" (in the customer's language) and does
  nothing else with it. Not counted against the limit.
- Other regions: no check (European makers do not use it).

Routing in `message:text` (after the order flow, **before** `codeCandidate`):
the message has a VIN → VIN flow. A message with two VINs: the first one is
used.

### 2. Local decode (no network)

`src/vin/` module, pure functions:

- **Region** by the first character: `1`–`5` North America; `J` Japan; `K`
  Korea; `L`, `H` China; `S`–`Z` Europe (`W` Germany, `V` France/Spain, `T`
  Czech/Hungary/Switzerland, `Z` Italy, `Y` Sweden/Finland, `S` UK/Poland);
  other → unknown.
- **Make** from a WMI table (`src/vin/wmi.ts`): 3-character WMI → make in the
  spelling our fitment uses (`TOYOTA`, `LEXUS`, `VOLKSWAGEN`, `BYD`...). A WMI
  can also be a 2-character prefix with `9` at position 3 for small makers —
  the builder may ignore those. Start with the makers sold in Armenia (all
  makers in our fitment data, the big Japanese/Korean/US/German brands, the
  Chinese makers in the research: BYD `LC0`/`LGX`/`LPE`, Geely/Zeekr `L6T`
  (make = "GEELY OR ZEEKR" is not allowed — store `null` make and let the
  customer name it), Li Auto `LW4`/`HLX`, XPeng `L1N`, NIO `LJ1`/`HJN`,
  Leapmotor `LFZ`, Voyah `LDP`, Hongqi `LFB`/`LFP`, Tesla Shanghai `LRW`,
  Chery `LVV`, GWM `LGW`, Changan `LS5`, joint ventures `LFV`, `LSV`, `LVG`,
  `LFM`, `LBV`, `LE4`). Sources: Wikibooks WMI list and maker docs; a comment
  in the file names the source. Unknown WMI → make `null`.
- **Model year** from character 10:
  - North America: the standard table (A=2010 … Y=2030, 1=2031…; for
    passenger cars a **letter at position 7 means 2010+**, a digit means
    1980–2009).
  - China: same letters, assume the 30-year cycle that ends at "next year"
    (e.g. `R` = 2024, never 1994).
  - Europe: only VW Group (`WVW`, `WV1`, `WV2`, `WVG`, `WAU`, `WA1`, `TMB`,
    `VSS`) uses position 10; else `null`. `0` at position 10 → `null`.
  - Any other VIN (Japan, Korea, Europe) whose check digit is valid is
    probably a US-market car (the check digit is compulsory there): use the
    North American table. Otherwise → `null` unless vPIC gives a year.
  - A year more than 1 year in the future → `null`.
- **VW Group model code**: characters 7–8 (e.g. `AU` = Golf 7). Out of scope
  for now (builder may skip; no table in this step).

### 3. VIN pattern and cache

**Pattern key** = VIN characters 1–8 + 10–11 (10 characters; drops the check
digit and the 6-character serial number). Cars with the same pattern are the
same model/engine/year/plant, so one decode serves every customer with that
car. The pattern is not personal data (no serial); the full VIN is.

New table `vin_patterns` (migration `008_vin.sql`):

| Column | Meaning |
|---|---|
| `pattern` CHAR(10) ascii_bin PK | the key above |
| `make`, `model` | `model` NULL = unknown |
| `year` SMALLINT NULL | |
| `engine` VARCHAR(64) NULL | vPIC `EngineModel`, else displacement text like `2.5L` |
| `chassis` VARCHAR(255) NULL | vPIC `Series` (Toyota/Lexus), US suffix `L` removed per code: `ASA44L/ASA42L` → `ASA44, ASA42` |
| `fuel`, `body` VARCHAR(64) NULL | display only |
| `source` VARCHAR(16) | `vpic` \| `admin` \| `customers` \| `vpic_none` |
| `checked_at` DATETIME | when the source answered |

- `vpic_none`: vPIC answered but gave no usable model. Re-asked after 30 days.
  Network errors and timeouts are **not** stored.
- Source priority: `vpic` and `admin` are never overwritten by customer data.
  `admin` may overwrite `vpic` (Jora corrects a wrong decode).

### 4. vPIC

- `GET https://vpic.nhtsa.dot.gov/api/vehicles/DecodeVinValues/<VIN>?format=json`,
  timeout 4 s, one call per VIN, no retry.
- Called when the cache has no answer, for **every VIN except Chinese ones**
  (`L`/`H`), plus `LRW` (Tesla Shanghai, which vPIC decodes). European,
  Japanese and Korean VINs go too: cars built there for the US market
  (BMW, Mercedes, VW, Land Rover from US auctions) decode well; for
  non-US-market VINs vPIC returns no model, and the accept rule below drops
  the answer (its wrong years are never used).
- Accept only when `Model` is not empty **and** `ErrorCode` contains only `0`
  and/or `1` (comma-separated list). Otherwise store `vpic_none`.
- vPIC's `ModelYear` wins over our local year when accepted.
- Only the VIN is sent. A `User-Agent` without project or person names.
- `npm run vin:decode -- <VIN>` prints the local decode, the cache row and the
  vPIC answer (for testing and for the demo). It uses the cache like the bot.

### 5. The chat's car

New table `chat_vehicles`: one row per VIN a chat sent.

| Column | Meaning |
|---|---|
| `id` PK | |
| `telegram_chat_id` | |
| `vin` CHAR(17) | personal data, like `part_requests.vin` |
| `pattern` CHAR(10) | |
| `make`, `model`, `year`, `engine`, `chassis` | the car as shown / confirmed |
| `source` | `vpic` \| `admin` \| `customers` \| `customer` (this chat said so) \| `local` (make/year only) |
| `status` | `asked` (waiting for the buttons) \| `confirmed` \| `need_model` (model unknown, or the customer pressed "No") |
| `pending_text` TEXT NULL | the customer's message without the VIN, if it had other words |
| `pending_used` TINYINT | 1 once `pending_text` was given to the AI (it is given once) |
| `rejected` VARCHAR(255) NULL | the decoded car the customer said was wrong ("Toyota RAV4 2017 (vpic)"), kept for the admin line |
| `created_at`, `confirmed_at` | |

**The chat's VIN row** = its **newest** row (any status) of the last 24 hours.
Only this row matters: a new VIN replaces the old one, and the buttons of
older rows become stale (they change nothing).

**VIN decode cap:** a VIN decode is **not** a parts search: it adds no
`search_log` row and does not use the parts-search limit (the vehicle search
after it counts as today, once). Its own cap: at most 10 VIN rows per chat
per UTC day (admins exempt); over the cap → the search-limit text. This keeps
vPIC calls and our learned patterns from being scraped.

### 6. Conversation

Customer sends a message with a VIN, alone or with a part
(`JTMBFREV0HJ123456 kalodka`). Often the VIN comes alone, because our alert
under vehicle cards asked for it — the part is then already in the AI
conversation.

1. Cap check (section 5). Decode (local → cache → vPIC). Save the chat's VIN
   row with `pending_text` (status `asked`, or `need_model` when the model is
   unknown).
2. The admin still gets the VIN in the order: `getLatestVin` also reads
   `chat_vehicles`; the newest VIN wins.
3. Reply in `clientLang` (the AI's language rule is not available here):

   **Model known** (status `asked`):
   ```
   🚗 Toyota RAV4 2017, 2AR-FE
   Это ваша машина?
   [✅ Да]  [✏️ Нет, другая]
   ```
   **Only make (and maybe year) known** (status `need_model`):
   ```
   🚗 BYD, 2024. Какая это модель?
   ```
   **Nothing known** (unknown WMI, status `need_model`): "Напишите марку,
   модель и год машины."

4. **✅ Да** (`v:<id>:y`, only for the chat's newest row with status
   `asked`): status → `confirmed`, then **always run an AI turn** with the car
   note (step 7) as the user message. The AI knows the conversation: if a
   part was already asked for, it searches for this car; if not, it asks
   which part. The AI-turn rendering in `message:text` (thinking message,
   text, cards, alert, fallback) is moved into one function used by both.
5. **✏️ Нет, другая** (`v:<id>:n`): `rejected` = the decoded car and its
   source, status → `need_model`, reply "Напишите марку, модель и год вашей
   машины."
6. **The customer types instead of pressing** (row still `asked`): the text
   goes to the AI with a note saying the decoded car is not confirmed yet;
   the AI follows the customer's words (a "да" or a part request → use the
   decoded car; another car named → use that car).
7. **Car note for the AI.** While the chat has a VIN row, every AI user
   message starts with one line built from the newest row:
   - `confirmed`: `[Car from the customer's VIN, confirmed: Toyota RAV4 2017, engine 2AR-FE, chassis ASA44, ASA42]`
   - `asked`: `[Car decoded from the customer's VIN, not confirmed yet: Toyota RAV4 2017, …]`
   - `need_model`: `[Car from the customer's VIN, model unknown: BYD 2024]`
     (or `make unknown`).
   If `pending_text` is set and `pending_used` is 0, the line adds
   `Customer's message with the VIN: "<pending_text>"` and `pending_used`
   becomes 1. So "JTM… kalodka" on a BYD keeps "kalodka" when the customer
   answers only "Yuan Plus".
   The full VIN is never in the note.
   System prompt rule 3 changes: with a car note → use that car in
   `search_by_vehicle` (pass the chassis and engine from the note); if no part
   was named, ask which part; with "model unknown" → take the model (and year
   if missing) from the customer's message, the rest from the note. Never say
   we cannot search by VIN; never repeat the VIN back.
   The note is plain text inside the user message: append-only history and
   the static system prompt stay as they are (prompt cache safe). A customer
   who types a fake note only changes their own search.
   `search_by_vehicle` splits a chassis list ("ASA44, ASA42") and narrows by
   any of its codes (`chassisMatches` takes one code).
8. **Customer named the model.** The first `search_by_vehicle` of the chat
   while the row is `need_model` (or `asked` and the tool's car differs from
   the decoded car), with the same make (or any make when the row's make is
   null), fills that row: `make`, `model`, `year` from the tool input,
   `source = customer`, `status = confirmed`. This is a **claim**, used only
   in this chat.
9. **Alert after vehicle cards.** When the tool's car matches the row's car
   (canonical make + model family + year, status `confirmed` or `asked`), the
   alert is "Деталь подобрана по VIN. Перед отправкой мы проверим, что она
   подходит." (hy/ru/en); `TurnCards.vehicle` carries `byVin: true`. Other
   vehicle cards keep today's alert.

### 7. Orders and learning (A + C)

- `orders.chat_vehicle_id` (NULL): set when the draft is created and the chat
  has a `confirmed` VIN row (last 24 h).
- Admin order message: for a vehicle order with a chat car, the line
  `⚠️ Подобрано по машине: … — уточните VIN` becomes
  `🚗 Подобрано по VIN: Toyota RAV4 2017 (NHTSA)`. Source shown as NHTSA /
  подтверждено / 2 клиента / **со слов клиента**. If `rejected` is set:
  `⚠️ Клиент сказал, что расшифровка неверна: <rejected>`.
- **A:** when the source is `customer` or `local`, the admin message has an
  extra button `✅ Машина верная` (`vc:<orderId>`). Admins only (not the
  dealer). Press → upsert `vin_patterns` with `source = admin` from the
  order's chat car; that button goes away. Pressing a button edits the
  message and **keeps the other buttons** (today `d[ar]` removes them all).
- **C:** when an order with a `customer`-source car reaches the dealer
  (status `sent`), look for another order of the same pattern with the same
  make + model family (`modelFamilies`) + year, from a **different chat and a
  different phone**, status `sent`/`accepted`/`rejected`. Found → upsert
  `vin_patterns` with `source = customers`.
- Customer claims never overwrite `vpic` or `admin` rows. `customers` may be
  overwritten by `admin`.

### 8. Failure handling

- vPIC timeout / network error / HTTP error → treat as "no answer": use the
  local decode (make, year) and ask for the model. Log the error. Nothing
  stored in `vin_patterns`.
- DB error in the VIN flow → the usual `aiUnavailable` text (like today).
- Old buttons (`v:` of a row that is not `asked`, or not the chat's newest
  row) → answer the callback with nothing and change nothing.

## Constraints

- Node 22, TypeScript via tsx, grammY, mysql2, `node:test` with DB tests in
  rolled-back transactions (as today). `fetch` from Node, injectable for tests
  (no network in tests).
- No new paid service, no new npm dependency needed.
- Strict tool schemas: no new union-typed tool parameters (limit 16).
- Texts in hy/ru/en in `src/bot/texts.ts`; Armenian uses «պահեստամաս».
- Leak rules unchanged: vehicle cards show no code; the AI never gets dealer
  codes, fitment or cross-refs. The car note has only what the customer's own
  VIN says.
- Every real AI eval run needs Jora's approval with a cost estimate.
- No commit without Jora's approval.

## Calls made after the builder check (not discussed with Jora)

1. ✅ always runs an AI turn with the car note (the part is often already in
   the conversation, because our alert asked for the VIN).
2. The text sent with the VIN (`pending_text`) goes to the AI once, inside
   the car note, so "VIN + kalodka" still works when the model is unknown.
3. Typed answers instead of buttons go to the AI with a "not confirmed yet"
   note; the AI follows the customer's words.
4. Only the chat's newest VIN row counts; a new VIN makes old buttons stale.
5. vPIC gets every non-Chinese VIN (US-market European/Japanese/Korean cars
   decode well; the accept rule drops answers without a model).
6. A VIN decode is not a parts search; it has its own cap of 10 per chat per
   day. The vehicle search after it counts once, as today.
7. The "by VIN" alert and admin line apply only when the searched car
   matches the VIN car.

## Left to the builder

- Exact WMI list size and file layout; exact text wording (keep it short).
- Whether VW position 7–8 model codes are added (default: no).
- How `pending_text` language is chosen (default: `clientLang`).
- Eval cases for the car note (to run only after approval).
