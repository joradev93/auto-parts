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
per modification, OE numbers, analogs):

1. `https://gutap.am/detail/<CODE_NORM>/<brand-lowercase>/` — Armenian shop
   catalog (e.g. `/detail/1072502/lemf%C3%B6rder/`). Tabs: «Оригинальные
   номера», «Применяемость» (click «+ MAKE» and each model row), «Аналоги».
2. `https://www.trodo.com/` — search the brand + code; product URLs look like
   `/rod-assembly-lemforder-10725-02`. Expand every group under "Tie rod
   assemblies for these vehicles" (or the matching category) and read "OE
   Numbers". Reject non-essential cookies.

gutap.am is `shop`, trodo.com is `aggregator`, so a fact both show is
verified. Note in `notes` that both probably come from TecDoc data.

Browser tips: the gutap.am brand slug is not always the brand name (SAKURA is
`/detail/a17830/sakura-automotive/`); if the URL shows an empty page, use the
gutap search box. gutap.am tab links may ignore clicks by element ref — click
by screen position. gutap photos are hosted on picture.new.by (robots has no
rules); the page does not expose image URLs to `get_page_text`, so a single
`curl` of the gutap `/detail/` page (robots allows it) is fine to find them.
amayama.com: `get_page_text` returns only "enable Javascript" — use
`read_page` or screenshots.
trodo.com: vehicle groups open more reliably by screen-position clicks; open a
model row with a separate click after its group has opened. Search results in
"Best Match" order repeat items across pages — filter by category, sort by
price and add `product_list_limit=48`. If `get_page_text` returns only the
footer, use `read_page`. Do not guess product URLs; open them from search.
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

Check the terms of use and `robots.txt` of every new site before using it.
Report each check (site, result, date) in your final report; only the main
session adds rows here, so parallel researchers never edit this file.

Blocked (terms forbid bots/scrapers):

| site | checked | why |
|---|---|---|
| 7zap.com | 2026-11-18 | terms forbid bots, scrapers, crawlers |
| tachka.ru | 2026-11-17 | user agreement forbids automated data collection |
| web2.carparts-cat.com | 2026-11-17 | robots.txt `Disallow: /` (MEYLE's catalog) |
| realoem.com | 2026-11-17 | robots.txt `Disallow: /` for ClaudeBot |

Gave 403 / bot protection to WebFetch or curl on 2026-11-17 — try them in the
browser before giving up: autoparts.toyota.com, amayama.com, partsouq.com,
toyotapartsnow.com, leebmann24.com, spareto.com, turnermotorsport.com,
fcpeuro.com, ecstuning.com, parts.olathetoyota.com (bot check page),
parts.infinitiusa.com, finditparts.com, group1autoparts.com, febest.ru.
Also blocked: autopartsmarket.ae (terms forbid scraping), aftermarket.zf.com (ZF/LEMFÖRDER terms 4.1 forbid
bots), partsavatar.ca (terms forbid robots), autoopt.ru (captcha; asks to use
its official MCP instead of scraping). robots.txt disallows ClaudeBot /
anthropic-ai / Claude-Web on: sakurafilter.com, filterfinder.co.uk, roffix.com,
twlnz.co.nz, avtoparts.biz, spareza.com, euroauto.ru.
Gave 403 / errors to WebFetch or curl (2026-11-17), try in the browser: autodoc.co.uk, avto.pro, plenty.parts, chipdip.by,
technolux.dp.ua, sparox.ru, port3.ru, autocode.ru, emex.pro,
alpha-carparts.com.

Never change the User-Agent or use any other trick to get past a block.

Allowed:

| site | kind | checked | notes |
|---|---|---|---|
| avtoall.ru | oem_catalog (its `/catalog/` GAZ/UAZ factory catalogs) / shop (product pages) | 2026-11-17 | robots allows product and `/catalog/` pages; no bot ban; footer forbids copying materials (Jora: download photos anyway); same company as autoopt.ru |
| patron.ru | brand_catalog | 2026-11-17 | PATRON's own catalog (Shate-M, Belarus); robots allows all; curl 403, works in Chrome; full OE numbers and fitment per engine |
| amayama.com | oem_catalog | 2026-11-17 | works in Chrome; robots allows `/en/part/`; no bot ban; copyright clause on content (Jora: download photos anyway); EPC diagram pages show a CAPTCHA — leave them |
| partsouq.com | oem_catalog | 2026-11-17 | works in Chrome; robots blocks only `/cdn-cgi/`; terms (`/en/terms-2.html`) have no bot ban; compatibility tables per car |
| gutap.am | shop | 2026-11-17 | robots allows `/detail/`; Armenian catalog with TecDoc-style applicability, OE numbers, analogs; START HERE |
| trodo.com | aggregator | 2026-11-17 | "TecDoc Inside"; full fitment per modification with kW/PS/months, OE numbers; Cloudflare blocks curl/WebFetch, works in Chrome; START HERE |
| winparts.co.uk | aggregator | 2026-11-17 | robots allows product pages; terms have no bot ban; TecDoc-style cross-refs and fitment |
| exist.ru | aggregator | 2026-11-17 | robots allows `/Price/`; no terms page found; good for Russian names |
| meyle.com | brand_catalog | 2026-11-17 | robots OK, no bot ban; terms forbid storing catalog images (Jora: download photos anyway) |
| toyotapartsdeal.com | oem_catalog | 2026-11-17 | robots allows `/oem/`; no bot ban; curl gets 403, readable in the browser; US genuine-parts dealer with EPC-style fitment |
| mylparts.com | oem_catalog | 2026-11-17 | robots allows Claude-User (crawl-delay 10); no bot ban; Lexus genuine-parts dealer |
| masuma.com | brand_catalog | 2026-11-17 | robots disallows only search/filter pages |
| nissanpartsdeal.com | oem_catalog | 2026-11-17 | robots allows `/parts/`; WebFetch works (curl 403); same operator as toyotapartsdeal.com |
| autopartsprime.com | oem_catalog | 2026-11-17 | sales policy has no bot ban; same platform as nissanpartsdeal (not independent) |
| hyundaipartsdeal.com | oem_catalog | 2026-11-17 | robots open for `/genuine/`; no bot ban; WebFetch works |
| kiapartsnow.com | oem_catalog | 2026-11-17 | same operator and rules as hyundaipartsdeal.com (not independent) |
| febest.de | brand_catalog | 2026-11-17 | robots empty; no bot ban; search `/catalog?code=TAB-177`; photos on static.febest.de (robots-blocked; Jora: download anyway) |
| catalog.gmb.jp | brand_catalog | 2026-11-17 | GMB catalog (JavaScript, use the browser); gmb.jp terms forbid copying photos (Jora: download anyway) |
| gmb.jp | brand_catalog | 2026-11-17 | robots OK; terms have no bot ban |
| emex.ru | aggregator | 2026-11-17 | robots allows `/products/`; buyer offer has no bot ban |
| apex.ru | shop | 2026-11-17 | robots allows `/autoparts`; offer has no bot ban |
| metaco.parts | brand_catalog | 2026-11-17 | METACO catalog; no robots.txt, no terms found |
| agroteh26.ru | shop | 2026-11-17 | robots allows product pages; no bot ban |
| inter-agro.com.ua | shop | 2026-11-17 | robots open; offer has no bot ban; same platform as mtz.in.ua |
| mtz.in.ua | shop | 2026-11-17 | robots allows product pages |
| performanceparts.com.au | shop | 2026-11-17 | robots blocks only cart/admin; terms have no bot ban |
| cj-motor.com | shop | 2026-11-17 | robots OK; no terms page found |

Genuine-parts dealer shops (*partsdeal.com, *partsnow.com, autopartsprime.com,
mylparts.com…) count as `oem_catalog` (Jora, 2026-11-18: "yes on this phase") —
they show the car maker's EPC data. They
often run on one platform and show the same data: treat sites of one
operator as ONE source.

Never click through a bot check or CAPTCHA. If a page shows one, leave it.

Time stamps: every `at` and `fetched_at` must be a real `date -u` reading
taken when you did it. Never estimate times.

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
