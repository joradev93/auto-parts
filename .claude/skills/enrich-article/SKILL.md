---
name: enrich-article
description: Research one zapchast dealer article (brand + code) on the web and write its enrichment JSON file with sources, cross-references, fitment and photos (build step 5). Use for the enrichment pilot and full run.
---

# Enrich one dealer article

Dealers send us only brand, code, a short Russian description, quantity and
price. You research the article on the web **once** and write everything you
find into one JSON file, with the source of every fact. Spec:
`docs/superpowers/specs/2026-11-18-enrichment-design.md`.

You work inside Claude Code on Jora's Max subscription. Do not call the Claude
API or any paid service. Do not write to MySQL.

## Hard rules

1. **Never invent.** Every OEM number, analog, car, engine, year, country and
   photo must be shown by a source you opened. If you are not sure, leave it
   out or set it to `null`. A wrong cross-reference sells the wrong part.
2. **Every fact cites its sources** (`source_ids`). Only `name.hy` (your
   translation), `code_norm` (computed), `brand.is_car_maker` (your decision)
   and `notes` have no source.
3. The dealer's Russian description is a **hint** for the search, never a fact.
4. Conflicting sources: keep each version as its own row with its own
   sources and write a note. Never pick one silently.
5. Store facts (numbers, names, cars), not copied prose.
6. Every search query and every page you looked at goes into `searched`,
   useful or not.
7. Do not use sites whose terms forbid bots or scrapers (list below). Fetching
   a page from Claude Code counts as automated access, by WebFetch and by the
   browser alike.

## Procedure

1. **Usage check.** Before each batch, call `get_usage`
   (`mcp__ccd_session_mgmt__get_usage`). If the 5-hour window is at about 90%
   or more: finish the article in hand, start nothing new, report what is done
   and left and when the window resets. No automatic resume.
2. **Pick the article.** `npm run enrich:todo -- --limit N` (or `--code X`,
   `--brand B`) prints one JSON line per article without a file. Copy its
   fields into `article`. The output file is `data/enrichment/<file>`.
   If the file already exists, skip it unless Jora asked to redo it.
3. **Identify it.** Search brand + code in several spellings (`3003435120`,
   `300 343 5120`, `30-03435120`, with and without the brand). Confirm the part
   type matches the dealer description; if not, write a note.
4. **Sources, best first:**
   1. the article brand's own catalog (`brand_catalog`, set `"brand"`);
   2. car maker catalogs / EPC sites (`oem_catalog`) — for genuine parts, and
      to check OEM numbers;
   3. catalogs built on TecDoc or similar (`aggregator`);
   4. shops (`shop`); forums, blogs, marketplaces (`other`) only as hints.
5. **Collect:** names EN and RU, position on the car, brand country, country of
   manufacture, cross-refs (OEM and analogs), fitment per modification (make,
   model, chassis, modification, engine code, cc, kW, hp, fuel, body, years,
   months, position).
6. **Photos:** up to 3, only images the page clearly shows for **this** brand +
   code (not a generic picture of the part type). Any source kind is allowed;
   prefer brand and OEM catalog photos. Jora's decision (2026-11-18): download
   photos even when a site's terms forbid copying images or its image host is
   blocked in robots.txt (e.g. static.febest.de, amayama, MEYLE, GMB); always
   record the source. Download each with
   `npm run enrich:photo -- '<image_url>' '<brand>' '<code>'` (quote all three:
   brands like `HYUNDAI/KIA` and URLs with `&`) and copy the printed `file`,
   `sha256`, `bytes`, `image_url` plus the page's `source_id`. If you download
   a photo and then reject it, delete the file: `enrich:check` fails on photo
   files the JSON does not list. When redoing an article, empty its photo
   folder first.
7. **Armenian name:** translate the English name into Armenian script, using
   the words Armenian customers use; set `translated_from`.
8. **Write the file** and run `npm run enrich:check -- <file>` until it says
   `OK` (`<file>` is relative to `data/enrichment`, e.g.
   `articles/MEYLE/3003435120.json`).

File format details the checker enforces:

- Only the keys shown in the example are allowed; a misspelled key is an
  error. `position`, `made_in`, `brand.country`, `name.en`, `name.ru`,
  `name.hy` and `article.dealer_description_ru` must be present, `null` when
  unknown. `fitment_complete` / `cross_refs_complete` appear only when `false`.
- A source's `site` is the host of its `url` without a leading `www.`
  (`https://www.autodoc.de/x` → `autodoc.de`).
- `name.hy` must be written in Armenian script.
- Times are real UTC: `date -u +%Y-%m-%dT%H:%M:%SZ`.

**Tools — browser first (Jora's rule).** Read pages in Jora's real Chrome
(Claude in Chrome tools: `tabs_context_mcp`, then your own new tab with
`tabs_create_mcp`, `navigate`, `get_page_text`, `find`, `computer` to open
tabs/expand lists; close your tab at the end). A real browser is not blocked
like WebFetch/curl. WebSearch is fine for finding pages. Use WebFetch/curl only
as a fallback, and never call a site unreachable before trying it in the
browser. Expand collapsed lists ("Применяемость", "Compatible vehicles", "+")
before reading: most fitment is hidden behind them.

**Start with these two for every article** (TecDoc-style data, full fitment
per modification, OE numbers, analogs). Read both with the ready extractor
scripts in this folder, not with screenshots, screen clicks or
`get_page_text`:

1. `https://gutap.am/detail/<CODE_NORM>/<brand-lowercase>/` — Armenian shop
   catalog (e.g. `/detail/1072502/lemf%C3%B6rder/`). Run `gutap.js`: it opens
   «Оригинальные номера» and «Применяемость», expands every make and model,
   and returns OE numbers, fitment, analogs and the product photo URLs.
2. `https://www.trodo.com/` — search the brand + code
   (`/catalogsearch/result?q=<code>&product_list_limit=48&product_list_order=price`),
   then open the product from the results. Run `trodo.js` on the product page
   (technical info with fitting position, fitment of every vehicle group, OE
   numbers, photo URLs) and on search pages (one line per product: name and
   fitting position). Search trodo by each OE number to find analogs: the
   result list already shows each product's fitting position, so you do not
   need to open every analog to check its side. Reject non-essential cookies.

How to run an extractor: `Read` the script once, then pass its whole text as
the `text` of `javascript_tool` (in a `browser_batch` right after
`navigate`). The tool shows only ~1000 characters of a result; the script
keeps the full result in `window.__e` and prints its length. Read the rest in
the SAME `browser_batch` call or the next one with several
`javascript_tool` calls: `window.__e.slice(950, 1900)`,
`window.__e.slice(1900, 2850)`, and so on. The tool stops a call after 45 s,
so on big pages (many models) a script returns `models.complete: false`:
run the same script again on the same page (no reload) and it loads the
rest. Read `window.__e` only after `complete` is true. If the tool blocks a
result as "Cookie/query string data", read the same slice in two smaller
halves. If a script returns nothing
useful (the page layout changed), fall back to `get_page_text` once and say
so in the final report.

gutap.am is `shop`, trodo.com is `aggregator`, so a fact both show is
verified. Note in `notes` that both probably come from TecDoc data.

Browser tips: the gutap.am brand slug is not always the brand name (SAKURA is
`/detail/a17830/sakura-automotive/`); if the URL shows an empty page, use the
gutap search box. gutap photos are hosted on picture.new.by (robots has no
rules). amayama.com: `get_page_text` returns only "enable Javascript" — use
`read_page`. trodo.com: "Best Match" search order repeats items across pages,
so always sort by price with `product_list_limit=48`. Do not guess product
URLs; open them from search. trodo.com search results load late: the list
shows only empty loading placeholders for about 8-9 s after the page loads.
Wait ~10 s (`computer` `wait`) before you read a search page or run
`trodo.js` on it. Only an empty list after that wait means "no results".
febest.de: search results appear ~2 s after load (JavaScript). Parallel
researchers share one Chrome session, and the febest.de search form keeps the
code another researcher typed: the `/catalog?code=` URL can show "Total 0" or
another article. Press Clear, type your code into the form, and check that the
shown article code is yours before reading. Do not conclude "not on
febest.de" before doing this.

For a car maker's own part (Toyota, Nissan, Hyundai/Kia…) also read
**amayama.com** (`/en/part/<brand>/<code>`) and **partsouq.com** in Chrome:
they are OEM catalogs (`oem_catalog`) with per-frame fitment.

Parallel researchers share one Chrome tab group. If your tab disappears or a
tool says the tab/group does not exist, call `tabs_context_mcp` again and open
a new tab; do not worry about tabs you cannot close.

## Token budget

Every tool call makes the model read your whole context again, so the number
of calls and the size of what stays in context decide the cost. On 2026-11-21
an average article took ~93 calls with up to ~184k tokens of context, which
used Jora's 5-hour limit after 50-60 articles.

- Aim for about 40 tool calls per article.
- Put several browser actions into one `browser_batch` (navigate + extractor
  + the `window.__e` slices; or several trodo searches one after another).
- No screenshots, unless a page can only be read or clicked by position.
  Then use `scale: 0.5`. Each screenshot stays in context until the end.
- Prefer the extractor scripts and `find` to `get_page_text`/`read_page` of a
  whole page. Never read the same page twice.
- Do not read other articles' JSON files; the example below shows the format.
- Write the JSON once with one small Node script (scratch dir outside the
  repo) and run `enrich:check` in the same Bash call. Fix and rerun only when
  it fails.
- Time stamps: the extractor scripts return `at` (the real UTC time the page
  was read); use it as `fetched_at`. For pages read without an extractor, add
  a `javascript_tool` call `new Date().toISOString()` to the same
  `browser_batch` that reads the page. Do not reload a page or make a Bash
  call only to read the time.

## Status

- `done` — a name (en or ru) with a source, and at least one cross-ref or
  fitment row.
- `partial` — identified (a name with a source) but no cross-refs and no
  fitment.
- `not_found` — no reliable source identified the article: names `null`,
  `cross_refs`, `fitment`, `photos` empty, `sources` may be empty, `searched`
  lists everything you tried. This file stops anyone from searching again.

## `verified`

Set `verified` on every cross-ref and fitment row. `enrich:check` recomputes it
and fails on a mismatch. It is `true` when one of these holds for the sources
the fact cites:

1. two **independent** sources agree: different `site`, not both
   `aggregator` (autodoc, emex, exist.ru… share TecDoc data, so two of them
   count as one), and not both `shop`/`other`;
2. an `oem_catalog` source, and the article is a car maker's own part
   (`brand.is_car_maker: true`);
3. the article brand's own `brand_catalog` (source `"brand"` equals the
   article brand).

"Agree" means: cross-ref — same type, brand and code; fitment row — same make,
model, chassis, and the same modification or engine code, with overlapping
years (fields only one source gave stay; a year conflict goes into `notes`);
name/country — same meaning.

## Long lists

Store every cross-ref and fitment row the sources show. If a list is too long
to collect fully (more than ~300 rows, paginated), keep what you collected and
set `"fitment_complete": false` or `"cross_refs_complete": false` with a note.
Leave the flags out when the list is complete.

## Sites

Use these without further checks: gutap.am (`shop`), trodo.com
(`aggregator`), febest.de (`brand_catalog`), amayama.com and partsouq.com
(`oem_catalog`), and the brand's own catalog when `sites.md` lists it.
Before you use any other site, read `sites.md` (same folder): it lists the
blocked sites, the allowed ones with their `kind`, and the dealer-shop rule.
Check the terms of use and `robots.txt` of every site that is not in it, and
report each check (site, result, date) in your final report; only the main
session edits `sites.md`. Never click through a bot check or CAPTCHA. Never
change the User-Agent or use any other trick to get past a block.

Time stamps: every `at` and `fetched_at` must be a real reading taken when
you did it (`date -u`, or the `at` an extractor script returns). Never
estimate times.

## Example

Illustrative only: the sites and values below were not researched.

```json
{
  "schema_version": 1,
  "article": {
    "brand": "MEYLE",
    "code_raw": "3003435120",
    "code_norm": "3003435120",
    "dealer": "AUTOGO",
    "dealer_description_ru": "Сигнализатор, износ тормозных колодок"
  },
  "status": "done",
  "researched_at": "2026-11-18T14:05:00Z",
  "researched_by": "claude-code/claude-opus-5-5",
  "sources": [
    {
      "id": "s1",
      "url": "https://brand-catalog.example/product/3003435120",
      "site": "brand-catalog.example",
      "kind": "brand_catalog",
      "brand": "MEYLE",
      "fetched_at": "2026-11-18T14:01:00Z",
      "gave": ["name.en", "position", "brand.country", "cross_refs", "fitment"]
    },
    {
      "id": "s2",
      "url": "https://aggregator.example/meyle/3003435120",
      "site": "aggregator.example",
      "kind": "aggregator",
      "fetched_at": "2026-11-18T14:03:00Z",
      "gave": ["name.ru", "cross_refs"]
    }
  ],
  "name": {
    "en": { "value": "Brake pad wear sensor", "source_ids": ["s1"] },
    "ru": { "value": "Датчик износа тормозных колодок", "source_ids": ["s2"] },
    "hy": { "value": "Արգելակային կոճղակների մաշվածության տվիչ", "translated_from": "en" }
  },
  "position": { "value": "rear axle", "source_ids": ["s1"] },
  "brand": {
    "name": "MEYLE",
    "is_car_maker": false,
    "country": { "value": "Germany", "source_ids": ["s1"] }
  },
  "made_in": null,
  "cross_refs": [
    {
      "type": "oem",
      "brand": "BMW",
      "code": "34 35 1 165 580",
      "code_norm": "34351165580",
      "source_ids": ["s1", "s2"],
      "verified": true
    }
  ],
  "fitment": [
    {
      "make": "BMW",
      "model": "X5",
      "chassis": "E53",
      "modification": "3.0d",
      "engine_code": "M57D30",
      "engine_cc": 2926,
      "power_kw": 135,
      "power_hp": 184,
      "fuel": "diesel",
      "body": "SUV",
      "year_from": 2001,
      "month_from": 1,
      "year_to": 2003,
      "month_to": 9,
      "position": "rear axle",
      "source_ids": ["s1"],
      "verified": true
    }
  ],
  "photos": [],
  "notes": [],
  "searched": [
    { "what": "web search: \"MEYLE 300 343 5120\"", "at": "2026-11-18T13:58:00Z", "useful": true },
    { "what": "https://brand-catalog.example/product/3003435120", "at": "2026-11-18T14:01:00Z", "useful": true }
  ]
}
```
