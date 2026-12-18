# Auto Parts Bot (Armenia)

A Telegram bot that finds car parts across several Armenian dealers. A customer
writes in free text, in any of the local languages, and gets real offers from
dealer stock: brand, price, photo and an "add to cart" button. Orders go to the
dealers automatically. There is no human operator in the conversation; it is
driven by the Claude API with tool use.

> **Status:** working MVP, tested locally against a real dealer stock export
> (about 2,800 items). Payments and delivery are not built yet; see
> [Roadmap](#roadmap).

## The problem

In Armenia, people look for car parts by calling shops or writing in chats.
They describe the part the way they speak:

```
2006 tiv opel astra kalodka        -> 2006 Opel Astra, brake pads
2018 f30 radiatori patrubka        -> 2018 BMW 3 Series (F30), radiator hose
```

The messages mix Armenian (in Armenian or Latin script), Russian and English,
plus local slang (`kalodka` = brake pads, `patrubka` = hose). Dealers keep their
stock in 1C, the local ՀԾ accounting software or Excel, with aftermarket article
numbers rather than OEM codes. This bot connects the two sides.

## What it does

- **Understands free text.** Claude parses the message into part type, make,
  model, year and position, and asks a short follow-up question when something
  is missing (front or rear, engine, VIN).
- **Answers in the customer's language.** Armenian (always in Armenian script),
  Russian or English, following the language of the latest message.
- **Searches only our database.** Search by part code (dealer article, OEM code
  or cross-reference) or by car (make, model, year and part type, using fitment
  data). The model is never allowed to invent a price or stock level.
- **Decodes VINs for free.** Own rules (maker from the WMI, model year), then a
  pattern cache, then the public NHTSA vPIC API. Chinese VINs are not sent to vPIC.
  The customer confirms the car with buttons.
- **Shows offer cards.** Each offer is a rendered PNG card (brand, price,
  photo) with an inline "add to cart" button.
- **Cart and orders.** One cart for parts from several dealers, phone via
  Telegram's contact button, saved address, order history with "repeat order".
- **Dealer flow.** After payment is confirmed, each dealer gets one message
  with only its own lines and its own prices, and accepts or rejects each line
  with a button. Dealers never see the customer's phone or address.
- **Protects the catalog data.** Cross-references and fitment data are used to
  find parts, never shown to the customer (details below).

## How it works

```mermaid
flowchart LR
    U[Customer in Telegram] --> B[grammY bot]
    B -->|free text| AI[Claude API<br/>tool use]
    AI -->|search_by_code<br/>search_by_vehicle<br/>check_fit ...| S[Search layer]
    B -->|VIN| V[VIN decoder<br/>rules, cache, vPIC]
    S --> DB[(MySQL<br/>stock, cross-refs,<br/>fitment, photos)]
    V --> DB
    S --> C[Card renderer<br/>satori + resvg]
    C --> U
    B --> O[Cart and orders]
    O --> A[Admin chat]
    O --> D[Dealer chats]
    X[Dealer Excel export] -->|import:dealer| DB
    E[Enrichment JSON] -->|enrich:load| DB
```

1. The bot receives a message (grammY, long polling, so no public URL is
   needed).
2. Claude gets the conversation and a set of tools: `search_by_code`,
   `search_by_vehicle`, `show_parts`, `check_fit`, `set_car`, `clear_car` and
   `save_request`. The system prompt is cached.
3. The tools query MySQL. Results are sent to the customer as cards; the model
   only receives a safe summary of them.
4. The cart and checkout are a plain bot flow, not an AI tool, so ordering is
   deterministic and costs no tokens.

## Engineering notes

Some decisions that shaped the code:

| Topic | Decision |
|---|---|
| No invented data | Prices and stock come only from tool results. The model cannot write a price it did not get from the database. |
| Data protection | A part found through a cross-reference is shown with the code the customer typed and our brand name only. The dealer's article, the dealer's description and the cross-reference list never reach the customer or the model. Fitment is only a yes/no check for a part already shown in that chat. |
| Abuse limits | Code searches are limited per chat (10 per hour, 30 per day by default) so the bot cannot be used as a free catalog. Admin chats are not limited. AI turns are limited per chat per day. |
| Cost control | Default model is Claude Haiku with low effort and a cached system prompt. Long conversations are reset. VIN decoding uses no AI and no paid API. |
| Money math | Customer prices use integer math in basis points and round up to 10 AMD, so `800 * 1.05` never becomes `850`. |
| Code normalization | Part codes are uppercased and stripped of spaces, dashes and dots before storage and search. |
| Card images | Cards are drawn with satori (flexbox layout to SVG) and resvg (SVG to PNG). Fonts ship with the repo (Noto Sans, Noto Sans Armenian), so output is the same on every machine. No headless browser. |
| Staff language | All admin and dealer messages are in Armenian; customer messages follow the customer's language. |
| Testing | 700+ tests with Node's built-in test runner. Database tests run inside a transaction that is rolled back, so they use real MySQL without leaving data behind. The Claude API is faked in tests. |
| AI evaluation | `npm run eval:ai` runs a fixed set of sample customer messages against the real API and writes a Markdown report, to catch prompt regressions. |

## Data enrichment

Dealer exports have only brand, article, a short Russian description, quantity
and price. Most "OEM" values in them are aftermarket article numbers. To search
by OEM code or by car, each article is enriched once with:

- description and part type,
- cross-references (article to OEM to analogs),
- vehicle fitment,
- photos.

Each article is stored as a JSON file with its sources in
[`data/enrichment/articles`](data/enrichment/articles) (about 250 articles so
far), validated, and loaded into MySQL with `npm run enrich:load`. The research
itself is done with Claude Code agents in a browser; the agent and its rules
are in [`.claude/`](.claude).

## Tech stack

- **Runtime:** Node.js 22+, TypeScript (run with `tsx`, checked with `tsc`)
- **Telegram:** [grammY](https://grammy.dev) with `@grammyjs/runner`
- **AI:** Claude API via `@anthropic-ai/sdk` (tool use, streaming, prompt caching)
- **Database:** MySQL with `mysql2`, plain SQL migrations
- **Images:** satori + `@resvg/resvg-js`
- **Import:** ExcelJS for dealer stock files
- **Tests:** `node:test`

## Project structure

```
src/
  ai/          Claude client, system prompt, tools, turn loop, conversation store
  bot/         grammY bot, routing, commands, texts (hy / ru / en)
  cards/       offer card view and PNG rendering
  cart/        cart storage and service
  orders/      checkout, order storage, admin and dealer messages
  search/      search by code, by vehicle, brand aliases, search limits
  vin/         VIN parsing, WMI table, pattern cache, NHTSA vPIC client
  enrichment/  enrichment JSON validation, part types, loading
  import/      dealer Excel reading and normalization
  lib/         code normalization, pricing, countries
scripts/       CLI entry points (migrate, import, link, enrich, eval, vin)
migrations/    SQL migrations, applied in name order
test/          unit and database tests
data/          enrichment JSON files
docs/          design specs, implementation plans and research notes
eval/          AI evaluation messages
```

## Getting started

Requirements: Node.js 22+, MySQL, a Telegram bot token from
[@BotFather](https://t.me/BotFather) and a Claude API key.

```bash
npm install
cp .env.example .env        # then fill in BOT_TOKEN, ANTHROPIC_API_KEY, DB_*
npm run migrate             # create the tables
npm run import:dealer -- --dealer AUTOGO --file AUTOGO.xlsx
npm run enrich:load         # load cross-refs, fitment and photos
npm run dev                 # start the bot with reload on change
```

Dealer stock files contain real prices and are not part of this repository.
The importer expects an `.xlsx` file with the columns
`BRAND | OEM | PART TYPE | COUNT | RATE` (RATE is the price in AMD, COUNT the
quantity in stock).

To receive orders, connect the admin chat and each dealer chat with a deep link:

```bash
npm run link -- admin
npm run link -- dealer AUTOGO
```

All settings are documented in [`.env.example`](.env.example).

## Scripts

| Command | What it does |
|---|---|
| `npm run bot` / `npm run dev` | Start the bot (`dev` restarts on file change) |
| `npm run migrate` | Apply new SQL migrations |
| `npm run import:dealer -- --dealer <CODE> --file <xlsx> [--dry-run]` | Import a dealer stock file as a full snapshot |
| `npm run link -- admin` / `-- dealer <CODE>` | Print a deep link that connects a Telegram chat |
| `npm run enrich:check` | Validate enrichment JSON files |
| `npm run enrich:todo` | List dealer articles that are not enriched yet |
| `npm run enrich:load` | Load enrichment files into MySQL (safe to re-run) |
| `npm run vin:decode -- <VIN>` | Decode a VIN and show each step |
| `npm test` | Run the test suite (needs MySQL) |
| `npm run typecheck` | Type-check the project |
| `npm run eval:ai -- --thinking on\|off` | Run the AI evaluation set (calls the real API, costs money) |

## Roadmap

Build order and current state:

- [x] Bot skeleton and dealer stock import
- [x] Search by part code
- [x] Free-text understanding with Claude (Armenian, Russian, English)
- [x] Cart, checkout, order history, admin and dealer messages
- [x] VIN decoding without paid APIs
- [ ] Enrichment of the full dealer catalog (in progress)
- [ ] More dealers and scheduled sync from 1C / ՀԾ (read-only)
- [ ] Online payment (today an admin confirms payment with a button)
- [ ] Delivery
- [ ] Recognize parts, labels and VIN plates from customer photos
- [ ] Telegram Mini App for the cart

## Documentation

Every feature started with a design spec and an implementation plan:

- Design specs: [`docs/superpowers/specs`](docs/superpowers/specs)
- Implementation plans: [`docs/superpowers/plans`](docs/superpowers/plans)
- Research notes: [`docs/research`](docs/research), [`reports`](reports)
- Project rules for AI coding agents: [`CLAUDE.md`](CLAUDE.md)

## Author

Built by [Zhora Shahbazyan](https://github.com/joradev93), senior full-stack
developer (Node.js, React / Next.js, PHP / Laravel, MySQL, Redis, Claude API).

## License

Copyright (c) 2026 Zhora Shahbazyan. All rights reserved. The code is published for viewing
only; see [LICENSE](LICENSE).
