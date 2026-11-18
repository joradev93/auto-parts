# Search by car (make, model, year + part) — design

Date: 2026-11-18. Status: for Jora's review (builder check done).
Builds on: `2026-11-18-enrichment-search-design.md` (enrichment tables, cards,
leak rules, search limit), `2026-11-17-ai-understanding-design.md` (AI layer).

## Intent

Today a customer without a part code is always asked for the code or the VIN.
Jora changed his mind: when the customer names the car (make, model, year,
maybe modification) and the part, and our DB has parts that fit that car,
**show them right away**, with an alert: "to make sure the part fits your car,
send the VIN or the part code". Only when nothing is found, ask for the code or
VIN as today.

Why: answer more customers from our own DB, without making them find a code
first. The fitment data from step 5 (`product_fitment`) makes this possible.

## Goals

- A new AI tool finds parts by car + part type in `product_fitment`.
- Cards found by car look like analog cards: **no dealer article code**, plus a
  fixed alert message after the cards.
- Part type is matched in two ways (hybrid, Jora's choice):
  - **B (main path):** each enriched product gets a `part_type` from a keyword
    dictionary at load time; the AI maps the customer's word to a type from a
    fixed list; the DB matches car + type. One step.
  - **A (fallback):** when B finds nothing but parts without a type fit the
    car, or the AI could not map the word to a type, the AI gets a short list
    of part names that fit the car and picks the matching ones.
- While the AI works, the customer sees a `🤔 ...` message, deleted when the
  answer is sent.

## Non-goals

- Search by VIN (decoding a VIN into a car). Still "send the code".
- Showing fitment ("fits these cars") or any code to the customer.
- Re-researching articles to add a part type (it is derived from names).
- Changing code search (step 5 search stays as it is).

## Anti-goals

- A car-search card or its order summary shows a dealer article code, or the
  AI gets one (same leak rules as analogs).
- The alert is missing under car-search cards.
- Car search lets a scraper read our fitment table faster than code search
  (car searches count toward the same per-chat limit).
- A customer sees parts for a different car (make/model/year must match).

## Decisions (Jora, 2026-11-18)

1. Show car-search results with an alert instead of always asking for the
   code/VIN first.
2. **Cards found by car have no dealer code** (variant 1). Order summary: brand
   and name only. Jora confirms the exact part when he calls.
3. **Hybrid matching**: dictionary part type first (B), AI choice from a list
   when not sure (A).
4. **Waiting indicator**: send `🤔 ...` before the AI works, delete it after.
5. **A fitment row with no end year means "still made"** (1b). Accepted risk:
   an old generation listed without an end year can show for a new car; the
   alert and Jora's call cover it.
6. **All fitment rows are used**, verified or not (2a): every card carries the
   alert anyway.
7. **A VIN sent after the alert is accepted** (3a): the AI thanks the customer
   and says the part will be checked by VIN when we call; the VIN is saved
   (`save_request`, as today) and shown in the admin order message.
8. **Pages of 10**: the first 10 cards are shown, then a message "and N more";
   the customer asks for the next 10 when they want them. "Show all" gets the
   answer that we send 10 at a time and the next 10 on request.

## Approaches (part-type matching)

| | Approach | Trade-off |
|---|---|---|
| A | AI picks from the list of parts that fit the car | Understands any name; +1 AI request (~1–2 s, ~$0.0005); AI can pick wrong. |
| B | Dictionary part type stored per product; AI passes a type from a fixed list | One step, fast, predictable; the dictionary needs new entries over time. |
| C | Text match on the name (`LIKE`) | Fragile ("tie rod" matches "tie rod end"). Rejected. |
| **A+B (chosen)** | B first, A as fallback | B's speed in the usual case; A covers what the dictionary misses. |

## Data

Migration `007_vehicle_search.sql`:
- `product_info.part_type VARCHAR(64) NULL` — set by the loader from the
  dictionary; NULL = no type found.
- `product_fitment_models (fitment_id, model_family)` — one or more clean model
  names per fitment row, filled by the loader (see "Model names"), indexed by
  `model_family`.
- `search_log.source` gets a third value `vehicle` (the column is VARCHAR(8);
  values are checked in code). For a vehicle search, `query` holds a readable
  text, e.g. `TOYOTA 4RUNNER 2010 · ball joint`, and `code_norm` is `''`.
- `orders.match_kind` gets a fourth value `vehicle`.

Fitment facts (from the 40 loaded files): 1969 rows; almost all TOYOTA/LEXUS
suspension and steering. `modification` is filled in 63% of rows, `chassis` in
92%, years in 97%. Model spelling differs in case (`4Runner` / `4RUNNER`).

## Model names (*my call*, from the builder check)

Real `product_fitment.model` values carry generations, markets, bodies and
slash lists: `4 RUNNER III`, `CAMRY (JPP)`, `CAMRY Saloon`, `HILUX VII Pickup`,
`RX330/350 (NAP)`, `GS300/400/430`, `Land Cruiser Prado`. Exact matching finds
nothing for "Prado 2012" or "Lexus RX350 2008"; a prefix match mixes cars
(`LAND CRUISER` would also match `LAND CRUISER PRADO`).

So the loader derives clean **model families** per fitment row:
- uppercase; drop a trailing generation in Roman numerals (`III`, `VII`);
  drop text in parentheses (`(JPP)`, `(NAP)`); drop body words (Saloon,
  Hatchback, Estate, Pickup, Platform/Chassis, Van, Coupe, Convertible, SUV,
  ... — list in code);
- split slash lists into separate families: `RX330/350` → `RX330`, `RX350`;
  `GS300/400/430` → `GS300`, `GS400`, `GS430` (the number parts reuse the
  letters before the first number);
- remove spaces and dashes for comparison: `4 RUNNER` = `4RUNNER`,
  `RAV 4` = `RAV4`;
- a small alias table for common short names (e.g. `PRADO` →
  `LANDCRUISERPRADO`), grown when real queries miss.
- The customer's model goes through the same function. Match = equal family.
  `LANDCRUISER` and `LANDCRUISERPRADO` stay different cars.

## Part-type dictionary

`src/enrichment/part-types.ts`: an ordered list of `{ type, keywords }`, where
`type` is a short English name (`ball joint`, `tie rod end`, `tie rod`,
`stabilizer link`, `stabilizer bushing`, `cv joint`, `cv boot`,
`control arm bushing`, `clutch release bearing`, `air filter`,
`brake pad wear sensor`, `brake pads`, `camber bolt`, ...). The first type
whose keywords match `name_en` (else `name_ru`) wins; more specific types come
first ("tie rod end" before "tie rod"). Case-insensitive.

- The loader sets `product_info.part_type` and reports every enriched product
  without a type (name + file), so Jora/Claude can add keywords.
- Adding a type = one line + re-running `npm run enrich:load` (files whose
  sha did not change must still get the new type: the loader recomputes
  `part_type` for all rows, cheap).
- Contents for the current 40 files are the builder's: every current name
  should get a type.

## Tool: `search_by_vehicle`

Input (strict schema):
- `make` (string), `model` (string), `year` (integer) — required.
- `part_type` — one of the dictionary types, or null when the customer's word
  does not map to any of them.
- `part_as_written` (string) — the customer's word, for path A and the log.
- `chassis`, `engine`, `modification` — nullable; narrow the match when given.
- `position` — nullable: front / rear / left / right / upper / lower words.
- `reply_language`.

Car matching (SQL on `product_fitment`):
- make: case-insensitive, with the brand alias list from step 5 search where it
  fits (LEXUS is its own make in the data; do not merge with TOYOTA).
- model: equal model family (see "Model names").
- year: `year_from <= year` (or NULL) and `year <= year_to`; a NULL `year_to`
  means "still made" (decision 5). Rows with no years at all match any year.
- chassis / engine / modification, when given: keep rows where the field is
  NULL or matches (chassis lists like `GRN28#, TRN28#`: `#` = any one
  character, split on commas). If this removes every row, ignore that filter
  (the customer's extra detail may be written differently); *builder's call*
  how to report it to the AI.
- position, when given: drop products whose name or fitment position clearly
  says the opposite side/axle (front vs rear, left vs right).
- Only products with in-stock offers of active dealers.

Paths:
1. **B:** `part_type` given → products of that type that fit the car →
   cards. Found → result `{ found, items: [{ brand, title, match: 'vehicle' }] }`.
2. **A:** B found nothing (or `part_type` is null) **and** the car has fitting
   products without a type, or of any type when `part_type` is null → result
   `{ found: 0, candidates: [{ ref: 'c1', name, position }] }`, at most 30,
   names only. The AI then calls `show_parts({ refs })` in the same turn; the
   bot shows those products as cards. Refs live only for this turn (kept in
   memory with the turn's cards); an unknown ref → tool error "search again".
3. Nothing fits the car → `{ found: 0 }`; the AI asks for the code or VIN, as
   today.

Limits and pages (decision 8):
- Each `search_by_vehicle` call is one search for the per-chat limit (10/h,
  30/day) and is logged in `search_log` with `source = 'vehicle'`.
  `show_parts` is not a new search.
- Results are offers (one product can have several dealers), sorted as today
  (cheapest first). A page is 10 offers. The tool takes `page` (1-based,
  default 1) and returns `{ found, shown, more }`.
- After a page with more results the bot sends a fixed text in the customer's
  language, e.g. ru: "Ещё N вариантов. Напишите «ещё», чтобы увидеть следующие 10."
  The customer asks ("еще", "next", "show more") → the AI calls the same
  search with `page + 1` (*my call*: a next page counts as a search for the
  limit, so paging cannot be used to read the fitment table for free).
- "Show all" → the AI answers that we send 10 at a time and the next 10 on
  request (prompt rule). Never more than 10 cards per tool call.

Tool results never contain dealer codes, dealer descriptions or fitment rows.

## Cards and the alert

- Card: like an analog card without the customer-code line: name (customer's
  language), `BRAND · country`, made-in, price. No dealer code, no dealer
  description (same `cardTitle` rule as analogs). Photo as usual.
- `CodeSearchResult.match` gets `'vehicle'`; `displayCode` is empty for it and
  not shown.
- After the cards of a vehicle search the **bot** (not the AI) sends a fixed
  alert text in the customer's language, e.g. ru: "⚠️ Чтобы точно подобрать
  деталь к вашей машине, пришлите VIN или код детали." When there are more
  results, the "Ещё N вариантов…" line is part of the same message. Exact
  wording: builder, reviewed by Jora.
- Cards carry the search log id like other cards.

## Orders

- An order from a vehicle card: the search log row has `source = 'vehicle'` →
  `match_kind = 'vehicle'`, `searched_code` = the log's readable text
  (`TOYOTA 4RUNNER 2010 · ball joint`), `customer_title` = card title.
- Customer summary: brand + name only (no code), like an unconfirmed order.
- Dealer message: unchanged (real article).
- Admin message: `⚠️ Подобрано по машине: TOYOTA 4RUNNER 2010 · ball joint — уточните VIN`.
- Admin message, any order: `VIN: <vin>` when the chat saved a VIN in
  `part_requests` in the last 30 days (latest one) (decision 7).
- Alternatives after sold out / rejection: re-run the vehicle search is not
  possible from the log text, so alternatives for vehicle orders: the "no
  alternatives" text and the ask for VIN/code. *My call* (keeps it simple;
  revisit if needed).

## AI prompt

- Rule 2 changes: when the customer names a part and the car make, model and
  year are known → call `search_by_vehicle`. When found, say one short line;
  the cards and the alert follow automatically. When `candidates` come back,
  pick the ones that match the customer's part and call `show_parts`; if none
  match, say so and ask for the code or VIN. When nothing fits, ask for the
  code or VIN (as today). Missing make/model/year → ask for them (as today).
- Rule 3 changes (decision 7): a VIN → thank the customer, say the part will be
  checked by VIN when we call about the order; save it with `save_request`.
  Do not say "we cannot search by VIN".
- Pages: when the customer asks for more, call the search again with the next
  page; "show all" → we send 10 at a time, the next 10 on request.
- Keep: never write a part code the customer did not write; never say that the
  request is saved.
- The prompt and tools change → `npm run eval:ai` with new vehicle cases.
  **Paid: ask Jora first, with the cost (~$0.03 per mode).**

## Waiting indicator

- Before an AI turn the bot sends `🤔 ...` and remembers its message id.
- After the turn (answer, cards, fallback or error) the bot deletes it. A failed
  delete is logged, never shown.
- The existing `typing` action stays (it is free and shows under the bot name).
- Only the AI path; direct code search answers at once.

## Testing

- Dictionary: every current name in the 40 files gets a type; specific before
  general ("Steering tie rod end left" → `tie rod end`, "Steering tie rod" →
  `tie rod`); unknown → null.
- Loader: sets `part_type`, reports untyped products, recomputes types for
  unchanged files.
- Model families: `4 RUNNER III` → `4RUNNER`; `CAMRY (JPP)` → `CAMRY`;
  `RX330/350 (NAP)` → `RX330`, `RX350`; `LAND CRUISER` ≠ `LAND CRUISER PRADO`;
  `PRADO` alias.
- Vehicle search (DB fixtures): make/model case and spacing; year inside/outside
  range, NULL end = still made; pages of 10 with `more`; chassis `#` wildcard; filter dropped when it removes all;
  position front vs rear; only in-stock; max 10; logs `source = 'vehicle'` and
  counts for the limit.
- Paths A/B: B hit; B miss + untyped fit → candidates without codes;
  `show_parts` with valid and unknown refs; nothing fits → found 0.
- Leak tests: tool results and cards contain no dealer code/description.
- Bot: alert (and "N more" when there are more) sent after vehicle cards only;
  `🤔 ...` sent and deleted (also on AI error).
- Admin message shows the chat's latest VIN.
- Orders: vehicle order summary without code; admin line.

## Left to the builder

Dictionary contents and order, exact alert/indicator wording (Jora reviews the
Armenian), module layout, how a dropped filter is reported to the AI, eval
cases for the vehicle path.
