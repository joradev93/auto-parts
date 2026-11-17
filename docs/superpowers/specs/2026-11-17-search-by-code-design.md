# Search by code — design (build step 2)

Date: 2026-11-17. Status: approved by Jora.

## Intent

A customer sends a part code to the bot and immediately sees every in-stock
option we have for that exact code, with our customer price. This is the first
useful thing the bot does, and the search function becomes the
`search_by_code` tool for the Claude layer in step 3.

## Goals

- Exact match on the normalized code (`products.code_norm`, same
  `normalizeCode()` as the import).
- Show **all** in-stock offers for that code, cheapest first.
- Customer price = dealer price + per-dealer markup percent.
- One Telegram message ("card") per offer, each with an "Order" button.
- "Order" button is a stub for now.

## Non-goals (this step)

- Partial / prefix / fuzzy code matching.
- Brand + code in one message (`MEYLE 300-343-5120`) — the whole message is
  normalized as one code, so this does not match. Step 3 (Claude) extracts the
  code from free text.
- Cross-references (real OEM -> aftermarket articles) — step 5.
- Brand aliases (`HYUNDAI/KIA` vs `HYUNDAI` show as two products) — later.
- Photos — step 5. Translated descriptions — descriptions stay Russian (dealer
  data) for all customers until enrichment.
- Order flow — step 4.

## Anti-goals

- Never show the dealer name or anything that identifies the dealer.
- Never show the exact stock quantity — only "in stock".
- Never show a price below the dealer price.
- Never invent a result: everything comes from our DB.

## Decisions by Jora

| Topic | Decision |
|---|---|
| Price | Dealer price + markup. New column on `dealers`, each dealer has its own percent. AUTOGO = 5%. |
| Default markup | Env key `DEFAULT_MARKUP_PERCENT`, default 15. Used for dealers without their own percent. |
| Dealer name | Never shown. |
| Quantity | "In stock" only. |
| Many results | Show all. |
| Same brand + code at several dealers | Show every offer (option B), even though rows look identical except price. |
| Order button | Add now as a stub. |
| Partial codes | Exact match only. |

## Approaches considered

**How results are shown**

1. **One message per offer** with its own "Order" button — *picked*. Photos
   can be added to each card in step 5; it is clear which button belongs to
   which item. Downside: N messages for N results; in AUTOGO data an exact
   code has 1–2 results.
2. One message with a numbered list and "Order 1 / Order 2…" buttons —
   compact, but no per-item photos and a 4096-char message limit.

**Same product at several dealers**

- A. Show only the cheapest offer per product — rejected by Jora.
- **B. Show every offer** — *picked*.

## Design

### Data

Migration `002_dealer_markup.sql`:

- `dealers.markup_percent DECIMAL(5,2) NULL` — `NULL` means "use the default"
- `UPDATE dealers SET markup_percent = 5 WHERE code = 'AUTOGO'`

Default markup comes from env `DEFAULT_MARKUP_PERCENT` (15 when not set),
added to `.env.example`. Effective markup = `dealers.markup_percent` if not
NULL, else the env default. Changing the env value changes every dealer that
has no own percent. Invalid env value (not a number, negative) fails at
startup. New dealers created by the import get `NULL`. On a fresh DB, AUTOGO
gets 15% until its percent is set in the DB.

### Pricing — `src/lib/pricing.ts`

`customerPriceAmd(dealerPriceAmd, markupPercent)`:
`dealer × (1 + markup/100)`, **rounded up to the next 10 AMD**
(1428 × 1.05 = 1499.4 → 1500). Integer math only (markup converted to basis
points) — floating point would turn 800 × 1.05 into 840.0000000000001 and
round it up to 850. *(Rounding to 10 AMD is Claude's call; Jora can change it.)*

### Search — `src/search/search-by-code.ts`

`searchByCode(db, query)` → list of results, cheapest first:

```ts
{ offerId, brand, codeRaw, title, priceAmd }   // priceAmd = customer price
```

- `products.code_norm = normalizeCode(query)`
- `offers.qty > 0`, `dealers.is_active = 1`
- `title` = `products.description`, falling back to `offers.dealer_title`
- markup = `dealers.markup_percent`, or the env default when NULL
- No dealer fields in the result type, so they cannot leak into a reply.
- Takes the DB pool/connection as a parameter so tests and the step-3 tool can
  reuse it.

### Message handling — `src/bot/`

For each text message *(Claude's call)*:

1. `code = normalizeCode(text)`. If `code` is 3–20 chars, run `searchByCode`.
2. Results found → send one card per result.
3. No results and the message is a single word (no spaces) → "not found,
   check the code or describe the part".
4. Otherwise → "search by description is coming soon" (step 3).

Known effect: a message like `2006` can match a short code (e.g. AIRTEX
`1229`-style 4-digit codes). Accepted for step 2; Claude handles intent in
step 3.

Card text (language from Telegram `language_code`, hy / ru / en, as in the
current skeleton):

```
MEYLE 300-343-5120
Сигнализатор, износ тормозных колодок
840 ֏ · в наличии
[ Заказать ]
```

Price formatted with a thousands separator (`1 500 ֏`).

Button `callback_data = "order:<offerId>"`. Handler answers the callback with
"orders are coming soon" (localized). Step 4 only needs to replace that
handler.

### Tests

- `pricing` — unit tests incl. the float case (800 → 840) and rounding up.
- Message classification (search / not found / free text) — unit tests on a
  pure function.
- `searchByCode` — integration test on the local MySQL: inserts its own
  dealers/products/offers inside a transaction and rolls back, covering
  qty = 0, inactive dealer, two dealers with the same product, sort order,
  title fallback, markup.

## Left to the builder

File/function names, card text wording in Armenian, test helper layout.
