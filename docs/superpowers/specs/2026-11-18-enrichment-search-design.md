# Enrichment in MySQL and search by cross-reference — design

Date: 2026-11-18. Status: for Jora's review (builder check done).
Builds on: `2026-11-18-enrichment-design.md` (the JSON files),
`2026-11-17-search-by-code-design.md`, `2026-11-18-orders-design.md`.

## Intent

Step 5 produces one JSON file per dealer article (names, position, brand
country, cross-references, fitment, photos), in `data/enrichment/articles/`.
The bot does not see this data yet. This task loads it into MySQL and uses it
so that:

1. A customer who sends **any** code (the dealer's article, an OEM number, or
   another brand's article) finds the dealer's part, as long as our data links
   that code to it.
2. Result cards are richer: a name in the customer's language, the brand
   country, where it is made, and a photo.

Why: more questions answered from our own DB, without AI or web search
(see the product vision: the DB is the long-term asset).

**Protecting the data is part of the goal.** Cross-reference tables and
fitment lists are sold by other companies. Other dealers must not be able to
use the bot as a free catalog. So the bot uses this data to *find* parts, but
never *shows* it.

## Goals

- `npm run enrich:load` loads every valid JSON file into MySQL. Re-running it
  is safe and picks up new and changed files (the research run in another
  session keeps adding files).
- Search by code also matches cross-references (OEM and analog codes).
- Cards show a localized name, brand + brand country, made-in, and one photo.
- An order placed from a cross-reference match keeps what the customer
  searched, so the dealer and admin know it.
- Per-chat search limit against bulk scraping.

## Non-goals (this task)

- Search by car + part (fitment search). Fitment is **loaded** now, used in a
  later task.
- Showing fitment ("fits these cars") to anyone in the customer chat.
- Showing cross-reference lists to anyone in the customer chat.
- Checking photos for visible codes.
- Web-search fallback.

## Anti-goals (a failure even if it works)

- The customer, or the AI model, gets the dealer's article code of an analog,
  or any cross-reference code the customer did not write.
- A fitment list reaches the customer chat.
- An unverified analog is shown without the warning badge.
- Any price or stock that does not come from dealer data (unchanged rule).

## Decisions (Jora, 2026-11-18)

1. **Show only the customer's code.** When a dealer part is found through a
   cross-reference, the card shows the code the customer wrote, not the
   dealer's article code, and never the cross-reference list.
2. **Brand without code.** The card shows the analog's brand (and brand
   country), but not its article code.
3. **Unverified cross-refs are used too**, with a warning badge on the card.
4. **Photos always**, also for analog matches (accepted risk: a photo may
   show the analog's code on the box or the part).
5. **No fitment on code search.** A customer with a code knows the car.
   Fitment is for the later search by car.
6. **Dealer and admin see the real dealer article** in the order. The dealer
   needs it to find the part in stock.
7. **The AI model gets only what the customer sees**: the customer's code,
   the analog brand, name, match kind. Not the dealer's article code. The
   system prompt also gets a rule never to write a part code the customer did
   not write (second line of defence).
8. **Search limit: 10 code searches per hour and 30 per day per chat.**
9. **Storage approach A** (below).
10. **Unverified analog orders go to the dealer at once** (no hold). Jora
    calls every customer anyway (payment and delivery are manual) and checks
    the part then. The badge says the match is not confirmed and will be
    confirmed when we call; it does not promise a check before the dealer.
11. **Cross-ref matching needs a code of at least 6 characters** (normalized),
    and **uses the brand when the customer wrote one** (through the AI tool).
    Reason: 527 of 1815 cross-ref codes in the first 40 files are 6 characters
    or shorter, and 27 codes appear under more than one brand; an analog card
    shows no dealer code, so the customer cannot spot a wrong match.
12. **Analogs never use the dealer's description**, anywhere (card, AI tool
    result, order summary, alternatives). Dealer descriptions can contain the
    dealer's article (e.g. GAZ 66163502040: "..., 66-16-3502040"). Analogs use
    the name from the file; with no name, no title.

## Approaches

| | Approach | Trade-off |
|---|---|---|
| **A (chosen)** | Separate tables: `product_info`, `product_cross_refs`, `product_fitment`, `product_photos`. A loader script replaces one product's rows in one transaction. | Cross-ref search is a plain indexed lookup; fitment is already in rows for the later car search. More schema. |
| B | The whole JSON in one column on `products`, plus a cross-ref index table. | Less schema, but the car search would need JSON queries; would be redone later. |
| C | The bot reads the JSON files into memory at start, no DB. | No migration, but against the plan "store in our own DB", and no good for the car search. |

## Data model (migration `006_enrichment.sql`)

All tables hang off `products.id`. A product is shared by all dealers; the
enrichment file is keyed by (brand, code_norm) — the same key as `products`.

- `product_info` (PK `product_id`): `status` (done | partial | not_found),
  `name_en`, `name_ru`, `name_hy`, `position`, `brand_country` (as in the
  file, English), `made_in` (English), `is_car_maker`, `researched_at`,
  `file_sha256` (of the JSON file, to skip unchanged files), `loaded_at`.
- `product_cross_refs`: `id`, `product_id`, `type` (oem | analog), `brand`,
  `code` (as written in the file), `code_norm` (ascii_bin, indexed),
  `verified`. Unique (`product_id`, `type`, `brand`, `code_norm`).
- `product_fitment`: `id`, `product_id`, and the fitment fields from the file
  (`make`, `model`, `chassis`, `modification`, `engine_code`, `engine_cc`,
  `power_kw`, `power_hp`, `fuel`, `body`, `year_from`, `month_from`,
  `year_to`, `month_to`, `position`, `verified`). Indexes for the later car
  search are left to that task; add only (`product_id`) now.
- `product_photos`: `id`, `product_id`, `seq` (order in the file), `file`
  (path relative to `data/enrichment/`), `sha256`, `telegram_file_id` NULL.
- `orders`: add `searched_code` VARCHAR(64) NULL (as the customer wrote it)
  and `match_kind` ENUM('exact','analog','analog_unverified') NOT NULL
  DEFAULT 'exact'.

Sources, `searched`, `notes` stay in the JSON files only (the files are the
source log).

## Loader: `npm run enrich:load`

- Reads every `data/enrichment/articles/**/*.json`. Runs the existing
  validation (`src/enrichment/validate.ts`); an invalid file is skipped with a
  message, never loaded.
- Finds the product by (`article.brand`, `article.code_norm`). No product →
  skip with a message (the dealer removed it, or a spelling mismatch).
- Unchanged file (same `file_sha256`) → skip.
- Otherwise, in one transaction per product: upsert `product_info`; delete and
  re-insert its cross-refs, fitment and photos. Keep `telegram_file_id` for a
  photo whose `sha256` did not change.
- Cross-refs whose `code_norm` equals the product's own `code_norm` are not
  stored (they add nothing).
- Prints a summary: loaded, unchanged, skipped (with reasons).
- `--dry-run` validates and reports without writing.
- A product whose file was deleted keeps its rows (rare; *my call*).

## Search

`searchByCode(db, query, markup, brand?)` keeps its result order rules and
gets an optional `brand` (the brand the customer wrote next to the code). It
returns matches of three kinds:

| kind | how it matches | card shows |
|---|---|---|
| `exact` | `products.code_norm = code` (today's search) | brand + dealer code, as today |
| `analog` | `product_cross_refs.code_norm = code`, `verified = 1` | customer's code + analog brand |
| `analog_unverified` | same, `verified = 0` | same + warning badge |

- Only in-stock offers of active dealers (unchanged).
- Cross-ref matching only when the normalized code has **at least 6
  characters** (`exact` has no minimum, as today).
- When `brand` is given, cross-ref matches keep only rows whose cross-ref
  `brand` equals it (both normalized with `normalizeBrand`). If none remain,
  there are no analog matches (no fallback to brand-less matching). `exact`
  matching ignores `brand`, as today (the card shows the brand, so the
  customer sees it). Brand spelling variants (VW/VAG, HYUNDAI/KIA,
  MERCEDES-BENZ/MERCEDES): a small alias list in code, *builder's call* which
  aliases.
- The direct path (bare code, no AI) passes no brand.
- A product matched both exactly and by cross-ref counts once, as `exact`.
  A product matched by a verified and an unverified cross-ref counts as
  `analog`.
- Order: `exact` first, then `analog`, then `analog_unverified`; inside each
  group by customer price (then the existing tie-breakers).
- Only direct links from the files. No chains (OEM → other analogs of that
  OEM). *My call:* chains multiply wrong matches.
- `CodeSearchResult` gets `match`, `searchedCode` (the query as written),
  `nameEn/Ru/Hy`, `brandCountry`, `madeIn`, `photo` (first photo: file +
  `telegram_file_id`, or null). For `analog*`, `codeRaw` is **not** the
  dealer code in anything that reaches the customer or the AI — the type
  makes this explicit (see "Leak boundary").

### Leak boundary

The dealer article code of an analog must not reach the customer or the AI.
To make that hard to break by accident, the result shown to the customer/AI
carries a `displayCode` (dealer code for `exact`, customer's code for
`analog*`) and no dealer code at all. The order flow looks up the real
article from `offerId` in the DB when it builds the dealer/admin messages.
A test asserts that, for an analog match, neither the card text, the AI tool
result, nor the customer's order summary contains the dealer code.

## Cards

One message per offer, as today, now a photo with a caption when a photo
exists (`sendPhoto`; the order button stays on it). Caption:

```
4333009295
Առջևի ներքևի գնդային հոդ
GMB · Ճապոնիա
Արտադրված է՝ Թայվան          (only if made_in is known)
⚠️ <unverified warning>        (only for analog_unverified)
12 600 ֏ · <in stock>
```

- First line: `displayCode` (for `exact`: `BRAND CODE` as today).
- Name: in the customer's language (`name_hy` / `name_ru` / `name_en`), then
  `name_ru`, then `name_en`. For `exact`, if all are missing, the dealer
  description (today's title). For `analog*`, never the dealer description:
  no name → no name line (decision 12).
- For `exact` the brand is already on line 1; the brand line shows only the
  country.
- Country names (brand country, made-in) are translated with a small
  dictionary in code for hy/ru/en; an unknown country is shown in English.
- Warning badge text (3 languages), meaning: "The match with your code is not
  confirmed. We will confirm it when we call you about the order." It must not
  promise a check before the dealer (decision 10). Exact wording is the
  builder's, reviewed by Jora.
- Photo sending: if `telegram_file_id` is set, send by it; otherwise upload
  the file and store the returned `file_id`. If the file is missing or the
  upload fails, send the text card (and log). Only the first photo is shown.
- No fitment, no cross-refs on cards.

## AI layer

- `search_by_code` tool result items: `{ code: displayCode, brand, title,
  match }`. No dealer code for analogs; `title` follows the same rule as the
  card (no dealer description for analogs). Cards are still sent by the bot,
  not written by the model.
- `search_by_code` input gets an optional `brand`: the brand the customer
  wrote next to the code (for "MEYLE 300-343-5120": code "300-343-5120",
  brand "MEYLE"). The prompt explains it.
- System prompt: add a rule — never write a part code the customer did not
  write; for analogs, refer to the brand and the customer's code only.
- The prompt change is checked with `npm run eval:ai`. **That is a paid run:
  ask Jora first, with a cost estimate.**

## Orders

- The order button carries the search: `order:<offerId>:<lang>:<searchLogId>`
  (callback data ≤ 64 bytes). Old buttons `order:<offerId>[:<lang>]` still
  work and mean `exact`.
- When the draft is created, the service reads the search log row (must belong
  to the same chat; otherwise treat as `exact`) and recomputes the match kind
  for that offer's product and the searched code. Stores `searched_code` and
  `match_kind` on the order.
- Customer texts (summary, confirmations): show `searched_code` + brand for
  analog orders, as on the card, and the analog name rule (no dealer
  description). The order snapshot keeps the real `code_raw`/title for the
  dealer and admin messages only.
- Dealer message: unchanged (real article, his price, no customer data).
- Admin message: adds a line for analog orders, e.g.
  `Клиент искал: 4333009295 (аналог)` or
  `⚠️ Клиент искал: 4333009295 (непроверенный аналог — проверьте)`.
- If the offer disappears during the draft, the alternatives search uses
  `searched_code` (so the customer gets other analogs of their own code).

## Search limit

- Counted per chat from `search_log` (every code search is logged: the direct
  path and the AI tool). Limit: `SEARCH_LIMIT_PER_HOUR=10`,
  `SEARCH_LIMIT_PER_DAY=30` in `.env` (these defaults).
- Checked before searching. Over the limit:
  - direct path: reply a "too many searches, try again later" text (3
    languages), no search;
  - AI tool: returns a "limit reached" result, the model tells the customer.
- Admin chats are not limited.
- The admin chat gets one message the first time a chat hits the limit in a
  day: chat id, name, username, counts. Not one per blocked search.
- The direct path today logs a search only when it found something or the
  text has a digit; the limit counts what is logged. *My call:* a word with no
  digit and no result is not a code search.

## Testing

- Loader: valid file → rows; invalid file skipped; unknown product skipped;
  unchanged file skipped; changed file replaces rows; `telegram_file_id` kept
  for an unchanged photo; self cross-ref not stored.
- Search: exact / analog / unverified kinds; dedup rules; order; out-of-stock
  and inactive dealers excluded; a 5-character code gets no analog matches;
  brand filter keeps only that brand's cross-refs, and a brand with no match
  gives no analogs; exact match ignores the brand.
- Leak tests (see Leak boundary): card, AI tool result, customer summary,
  alternatives — with a dealer description that contains the dealer code.
- Cards: photo by file_id, upload + store file_id, fallback to text.
- Orders: search log id → match kind stored; foreign or missing log id →
  exact; admin line for analogs; alternatives by searched code.
- Limit: hour and day limits, admin exempt, one admin notice per chat per day.
- DB tests run in rolled-back transactions, as today. No paid AI runs in
  tests.

## Left to the builder

Exact migration column sizes, module layout, country dictionary contents
(countries present in the files), exact badge/limit wording (Jora reviews the
Armenian), log format of the loader.
