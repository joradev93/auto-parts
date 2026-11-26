# Auto Parts Telegram Bot (Armenia)

## What we're building
A Telegram bot where anyone in Armenia can ask for a car part in free text and get
available options with prices from several local dealers. No human operator: the
whole conversation is AI-driven (Claude API). Orders are forwarded to the dealer,
who handles delivery.

Owner: Jora (senior fullstack dev; stack: Node.js, React/Next.js, PHP/Laravel, MySQL, Redis, Claude API).

## Core flow
1. User writes anything: a part code, or free text like `2006 tiv opel astra kalodka`
   or `2018 f30 radiatori patrubka`.
2. Claude parses it into structured data (part type, make, model, year, position)
   and asks clarifying questions if needed (front/rear, engine, or VIN).
   A VIN is decoded by the bot, not by Claude, for free: our own rules (maker from
   the WMI, model year), our pattern cache (`vin_patterns`, VIN chars 1-8 + 10-11,
   no serial), then NHTSA vPIC (never for Chinese `L`/`H` VINs; only the VIN is sent).
   The customer confirms the car with buttons; the AI gets a one-line car note.
   European/Chinese models usually come from the customer: such a car enters the
   shared cache only after Jora presses "✅ Մեքենան ճիշտ է" on the order or two
   different customers (chat and phone) named the same car. Max 10 VINs per chat per day.
3. Search runs against OUR database only. Claude must NEVER invent prices or stock.
   By code (dealer article or a cross-ref), or by car (make, model, year + part type,
   from the enrichment fitment data). Cards found by car carry no code and are followed
   by an alert asking for the VIN or the part code; 10 cards at a time, more on request.
4. Bot shows several options (different brands/dealers) with prices, photo, and
   inline "🛒 В корзину" buttons. The cart (`/cart`) holds parts from any dealers.
   Under the input field a reply keyboard shows "🛒 Корзина (N)" (N = lines in the cart)
   and "📦 Мои заказы"; every add or removal sends a short line with the new count.
5. At checkout the customer shares phone (Telegram request_contact button) and
   address (both remembered for repeat orders). One checkout makes ONE order
   (`orders` is the header, `order_lines` the parts). `/orders` shows the history
   with "🔁 Повторить" (puts the lines back in the cart).
6. The customer pays (NOT BUILT: for now Jora gets the order in the admin chat
   with all details and presses "💰 Վճարված է" in its place). Then each dealer gets
   ONE message with only its own lines: part, quantity and the dealer's own price —
   no phone, no address, no customer price. The dealer accepts or rejects each
   line with a button. On a reject only Jora is told; he settles it by hand
   (cancels the line, refunds by hand). The customer is not told about a reject.
   Dealer must NOT chat with the customer directly.
   All staff texts (admin and dealer messages, their buttons and notes) are in
   Armenian only; customer texts follow the customer's language.
   `/support` and the AI give the office phone `SUPPORT_PHONE` (.env).
   Delivery: NOT DONE YET — Jora contacts the customer by hand.

## Language rules (important)
Users write in Armenian (Armenian script), Armenian transliterated in Latin letters,
Russian, English, or a mix, often with local slang (kalodka = brake pads,
patrubka = hose, "2006 tiv" = model year 2006).
- Armenian script OR Armenian in Latin letters → reply in Armenian, ARMENIAN SCRIPT only.
- Russian → reply in Russian.
- English → reply in English.
- If the user switches language, follow the language of their latest message.
- Keep a synonyms table for local slang part names and grow it from failed queries.

## Dealer data
Dealers provide stock exports. First sample: `AUTOGO.xlsx` with columns:
`BRAND | OEM | PART TYPE | COUNT | RATE`
- RATE = price in AMD, COUNT = stock qty, PART TYPE = Russian description.
- WARNING: the "OEM" column is mostly aftermarket ARTICLE numbers (MEYLE, GMB,
  FEBEST...), not real OEM codes. Only genuine-brand rows (e.g. TOYOTA 4881821050)
  are real OEM numbers.
  Examples verified online:
  - MEYLE 3003435120 = rear brake pad wear sensor, BMW X5 E53; OEM BMW 34351165580
  - TOYOTA 4881821050 = rear stabilizer bushing (Camry 04-06, Lexus ES 02-06, RX300...)
  - GMB 01010675 (0101-0675) = front lower ball joint, Toyota Hilux 2015-2020, Fortuner
- Therefore we need a cross-reference table: article ↔ OEM ↔ analogs
  (source options: TecDoc or a parts API). Then a search by OEM finds dealer articles.
- Normalize codes: uppercase, strip spaces/dashes/dots.

Plan: enrich dealer items ONCE (description, fitment, photos, cross-refs) and store
in our own DB, so most answers come from the DB without AI/web search each time.
Enrichment JSON files (data/enrichment/articles) are loaded with `npm run enrich:load`
(safe to re-run after every batch).

## Protect our data (important)
Cross-references and fitment are sold by other companies; other dealers must not use
the bot as a free catalog. The bot uses them to FIND parts, never to SHOW them:
- A part found through a cross-ref is shown with the code the customer wrote and our
  brand only — never the dealer's article code, never the dealer's description
  (it may contain the code), never the cross-ref list. The AI tool result follows
  the same rule. Unverified cross-refs are shown with a warning badge.
- No fitment list ("fits these cars") in the customer chat. A yes/no check for the car the
  customer names is fine (check_fit): only for parts shown in that chat (`card_messages`),
  and it counts against the search limit.
- About a shown part the AI may tell what its card shows plus position, brand country and
  made-in (the tool result items); never OEM numbers, cross-refs or fitment.
- The dealer and Jora see the real dealer article in orders.
- Code searches are limited per chat (`SEARCH_LIMIT_PER_HOUR`=10,
  `SEARCH_LIMIT_PER_DAY`=30); admin chats are not limited.

## Dealer sync (later)
Dealers use 1C or the Armenian ՀԾ (HC) accounting software. Read-only access is enough.
- 1C: OData with a read-only user.
- ՀԾ: likely SQL Server read access or scheduled export (to be confirmed with vendor).
- Fallback: scheduled Excel/CSV export.
Sync into our DB on a schedule (e.g. hourly); never query dealer systems per user request.

## Minimal architecture (MVP)
1. Telegram bot: Node.js + grammY, long polling (runs on local machine, no domain needed).
2. AI layer: Claude API with tools: search_by_code (code + the brand the customer wrote),
   search_by_vehicle (+ show_parts for candidates without a part type),
   set_car (the model the customer named for a VIN car without a model), clear_car (forget
   the VIN car when the customer asks), check_fit (yes/no/unknown: does a part shown in this chat
   fit the car the customer named; counts as a search), save_request
   (orders are a plain bot flow, not an AI tool). Part types come from a keyword dictionary
   (src/enrichment/part-types.ts); `npm run enrich:load` lists names without a type.
   VIN decoding lives in src/vin/ (no AI); `npm run vin:decode -- <VIN>` shows each step.
3. DB: MySQL — dealers, products (normalized code, brand, description), prices/stock,
   cart (cart_items), orders (header) + order_lines + order_messages (Telegram message ids),
   enrichment (product_info, product_cross_refs, product_fitment, product_photos),
   VIN (vin_patterns, chat_vehicles), synonyms.
4. Import: script that loads dealer Excel into MySQL (later: cron sync).
5. Orders: cart checkout saves one order and notifies Jora; after "💰 Վճարված է" each
   dealer's Telegram chat gets its lines (connected once with `npm run link -- admin` /
   `npm run link -- dealer <CODE>`). Real payment and delivery: not done yet.
No admin panel / website for MVP. Telegram Mini App maybe later.

## Monetization (not final)
Markup on dealer price for orders via the bot. Jora's initial idea: ~$2 per item.
Alternative discussed: percentage markup (10–15%) with a minimum, and/or commission
from dealers. Delivery extras later.

## Build order
1. Bot skeleton (grammY, long polling) + import AUTOGO.xlsx into MySQL.
2. Search by code (normalized) → reply with options and prices.
3. Claude API layer for free-text, multilingual queries.
4. Order flow + dealer notification.
5. Enrichment (cross-refs, fitment, photos), then more dealers.
6. OPTIONAL (nice to have): a Telegram Mini App for the cart — a web page inside
   Telegram with part cards and − / + next to each part. Needs a public HTTPS URL
   (tunnel for dev, a server for production), a small cart API in the bot process
   that checks Telegram `initData`, and the same data-protection rules as the chat.
   The chat cart stays as the fallback; checkout may stay in the chat. Design first
   (brainstorming), then plan.
- TODO: understand customer photos (old part, label, VIN plate) — the AI must
  tell what part it is and read any code or VIN on it. Step 3 only replies
  "please write the code or VIN as text" to non-text messages.
- TODO: manual Telegram test of the cart and orders. Set `ADMIN_LINK_SECRET` and
  `SUPPORT_PHONE` in .env, restart the bot, connect the admin (`npm run link -- admin`)
  and each dealer from another account (`npm run link -- dealer <CODE>`). Then check:
  1. The menu shows Корзина / Мои заказы / Связаться с нами.
     After /start the keyboard under the input field shows "🛒 Корзина" and "📦 Мои заказы".
  2. Add 2 parts from 2 dealers (one analog found by code, one found by car): the
     cart shows the cars and the total.
  3. Checkout: the admin gets the order with "💰 Վճարված է".
  4. Press it: each dealer chat gets only its own lines.
  5. One dealer accepts a line, the other rejects: the customer gets nothing for the
     reject. The admin cancels the line; the customer sees "отменено" in `/orders`.
  6. "🔁 Повторить" in `/orders` refills the cart.
  7. `/support` shows the phone. Asking the AI for the phone is a normal AI turn
     (paid, small).
  The test changes stock; restore it with
  `npm run import:dealer -- --dealer AUTOGO --file AUTOGO.xlsx`.

## Open questions
- Which catalog/API for cross-references, fitment and photos (TecDoc or alternative)?
- How dealers get paid / how customer pays (not done yet).
- Delivery: who delivers and how (not done yet). Decided for now: the dealer does
  not see the customer's phone or address.
