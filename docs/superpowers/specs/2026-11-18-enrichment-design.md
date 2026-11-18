# Enrichment: research dealer articles once, store as JSON — design (build step 5)

Date: 2026-11-18. Status: approved by Jora.

## Intent

Dealers send us only a brand, an article code, a short Russian description,
a quantity and a price. That is not enough to find the right part for a
customer: we do not know which OEM numbers the article replaces, which other
brands make the same part, which cars and engines it fits, or what it looks
like.

This step collects that data once per article from the internet and saves it
as one JSON file per article (plus downloaded photos). Jora reviews the files
and decides later how they go into MySQL. The data is the starting point for
better search in our own DB, so that later most customer questions are
answered from the DB without web search.

**Who does the research:** Claude Code itself, in a session on Jora's Claude
Max subscription, using web search, web fetch and the browser. There is no
Node script that calls the Claude API, and no paid API is used.

## Goals

- For each dealer article, one JSON file with:
  1. Cross-references: OEM numbers and analogs (other brands' articles for the
     same part).
  2. Part name in English, Russian and Armenian; position on the car
     (front/rear, left/right, upper/lower) when known.
  3. Brand name, brand country, country of manufacture (when known).
  4. Fitment per concrete modification: make, model, chassis, modification
     name, engine code, displacement, power, fuel, years — not just "F30".
  5. Photos, downloaded as files.
- Every fact records where it came from: source URL, site, date fetched, and
  which fields that source gave. One fact can have several sources.
- Every fact has a `verified` flag (rule below).
- When nothing reliable is found, the file says `not_found` and lists what was
  searched, so nobody searches again for nothing.
- Re-run safe: an article that already has a JSON file is skipped unless Jora
  asks to redo it.
- Pilot first: 10 articles (list below). Jora reviews the pilot before the full
  run.

## Non-goals (this step)

- **No MySQL writes.** No migration, no loader. Jora checks the JSON and
  decides about storage later. (Reading the product list from MySQL is fine.)
- No bot changes: search, AI prompts and cards stay as they are.
- No Claude API calls, no paid APIs (TecDoc license, Apify, web search API).
- No price or stock data from the internet. Prices and stock come only from
  dealers.
- No automatic scraper that runs without Claude Code.
- No Telegram `file_id` for photos yet (that comes with the MySQL step).

## Anti-goals

- An invented fact: an OEM number, a car, an engine, a country or a photo that
  no source showed. A wrong cross-reference sells a customer the wrong part.
- A fact without a source in the file (only the exceptions listed below).
- A photo of a different part (for example a generic "brake pads" stock image)
  saved as the photo of this article.
- Treating the dealer's Russian description as a researched fact. It is only a
  hint for the search.
- Using sites whose terms forbid bots/scrapers (7zap does — see "Sources").
- Copying long descriptive text from sites. We store facts (numbers, names,
  cars), not their prose.

## Approaches considered

| | Approach | Trade-off |
|---|---|---|
| **A (chosen)** | Claude Code researches; one JSON file per article; photos as files. A loader into MySQL comes later. | Jora can review every result in the IDE before anything reaches the DB; the files are the source log. Two steps instead of one. |
| B | Claude Code writes straight into MySQL. | One step, but hard to review, no validation, mistakes go straight into the DB. |
| C | A Playwright scraper per catalog site, no AI. | Fast and repeatable, but several sites forbid bots, it breaks when a site changes, it cannot judge what it found, and 269 brands need many parsers. |

Earlier options that were dropped: a TecDoc license (no public price, yearly
contract) and the Claude API with web search (paid per call). Jora chose to use
his Max subscription instead.

Jora picked A, with JSON only for now.

## Files

```
data/enrichment/
  articles/<BRAND_DIR>/<CODE_NORM>.json
  photos/<BRAND_DIR>/<CODE_NORM>/<n>.<ext>
```

- `BRAND_DIR` = normalized brand (`normalizeBrand`), Cyrillic transliterated
  to Latin, with every run of characters that are not `A-Z 0-9` replaced by
  `_` (`HYUNDAI/KIA` → `HYUNDAI_KIA`, `H+B JAKOPARTS` → `H_B_JAKOPARTS`,
  `ТОЧКА ОПОРЫ` → `TOCHKA_OPORY`). The real brand is inside the file.
- `CODE_NORM` = `normalizeCode(code_raw)` from `src/lib/normalize.ts`.
- JSON files are tracked by git (small text, reviewable). Photos are in
  `.gitignore` (the full run may be several hundred MB). *My call; can change
  when we decide MySQL/photo storage.*
- Nothing is committed without Jora's approval.

## JSON format (schema_version 1)

```jsonc
{
  "schema_version": 1,
  "article": {
    "brand": "MEYLE",                 // as in our products table
    "code_raw": "3003435120",
    "code_norm": "3003435120",
    "dealer": "AUTOGO",
    "dealer_description_ru": "Сигнализатор, износ тормозных колодок"  // hint only
  },
  "status": "done",                   // done | partial | not_found
  "researched_at": "2026-11-18T14:05:00Z",
  "researched_by": "claude-code/claude-opus-5-5",

  "sources": [
    {
      "id": "s1",
      "url": "https://...",
      "site": "meyle.com",
      "kind": "brand_catalog",        // see source kinds
      "fetched_at": "2026-11-18T14:01:00Z",
      "gave": ["name.en", "cross_refs", "fitment", "photos"]
    }
  ],

  "name": {
    "en": { "value": "Brake pad wear sensor", "source_ids": ["s1"] },
    "ru": { "value": "Датчик износа тормозных колодок", "source_ids": ["s2"] },
    "hy": { "value": "...", "translated_from": "en" }
  },
  "position": { "value": "rear axle", "source_ids": ["s1"] },   // or null

  "brand": {
    "name": "MEYLE",
    "is_car_maker": false,            // true for TOYOTA, NISSAN, HYUNDAI/KIA...
    "country": { "value": "Germany", "source_ids": ["s3"] }
  },
  "made_in": null,                    // { value, source_ids } when a source says it

  "cross_refs": [
    {
      "type": "oem",                  // oem | analog
      "brand": "BMW",
      "code": "34 35 1 165 580",      // as shown by the source
      "code_norm": "34351165580",
      "source_ids": ["s1", "s4"],
      "verified": true
    }
  ],

  "fitment": [
    {
      "make": "BMW", "model": "X5", "chassis": "E53",
      "modification": "3.0d", "engine_code": "M57D30",
      "engine_cc": 2926, "power_kw": 135, "power_hp": 184,
      "fuel": "diesel", "body": "SUV",
      "year_from": 2001, "month_from": 1, "year_to": 2003, "month_to": 9,
      "position": "rear axle",
      "source_ids": ["s1"],
      "verified": false
    }
  ],

  "photos": [
    {
      "file": "photos/MEYLE/3003435120/1.jpg",   // relative to data/enrichment/
      "image_url": "https://.../3003435120.jpg",
      "source_id": "s1",
      "sha256": "…",
      "bytes": 48213
    }
  ],

  "notes": ["Two sources disagree on year_to for E53: 2003 vs 2006; kept both."],

  "searched": [
    { "what": "web search: \"MEYLE 300 343 5120\"", "at": "2026-11-18T13:58:00Z", "useful": true },
    { "what": "https://www.meyle.com/...", "at": "2026-11-18T14:01:00Z", "useful": true }
  ]
}
```

Rules:

- Unknown values are `null` (or the field is left out of a fitment row). Never
  guessed.
- Every fact (name.en, name.ru, position, brand.country, made_in, each
  cross-ref, each fitment row, each photo) points to at least one source in
  `sources`.
- Exceptions without a source: `name.hy` (a translation, marked
  `translated_from`), `code_norm` (computed), `brand.is_car_maker` (we decide
  it), `notes`.
- `searched` lists every search query and page that was looked at, useful or
  not. For `not_found` it is the whole point of the file.
- Status:
  - `done` — names found and at least one of cross_refs / fitment found.
  - `partial` — the article was identified (a name with a source) but
    cross_refs and fitment are both empty.
  - `not_found` — no reliable source identified the article.
- Conflicting sources: keep each version as its own row with its own sources,
  and write a note. Do not pick one silently.

### Source kinds and `verified`

| kind | what it is | examples |
|---|---|---|
| `oem_catalog` | car maker's parts catalog (EPC) or a site that shows it, including genuine-parts dealer shops that show EPC data (Jora, 2026-11-18) | partsouq, amayama, toyotapartsdeal, hyundaipartsdeal |
| `brand_catalog` | the article brand's own catalog | meyle.com, febest catalog, lemfoerder (ZF) catalog |
| `aggregator` | catalog built on TecDoc or similar data | autodoc, exist.ru, emex |
| `shop` | a shop listing | online stores |
| `other` | forums, blogs, marketplaces | — |

A fact is `verified: true` when:

1. two **independent** sources agree on it, and at least one of them is not
   `shop`/`other`. Independent = different sites **and** not both
   `aggregator` (autodoc, emex, exist.ru… mostly show the same TecDoc data, so
   two of them count as one); or
2. it comes from an `oem_catalog` and the article is a car maker's own part
   (genuine number); or
3. it comes from the article brand's own `brand_catalog` (for example a MEYLE
   cross-ref shown on meyle.com for a MEYLE article).

Rule 3 is *my call*: the brand's own catalog is the best source for its own
article. Jora can drop it.

Otherwise `verified: false`. Unverified facts are still stored; they are not
thrown away.

What "agree" means (*my call*):

- Cross-ref: same `type`, same brand, same `code_norm`.
- Fitment row: same make, model, chassis, and the same modification or engine
  code; years overlap. Fields only one source gave (months, power, body) stay
  in the row; a year conflict goes into `notes`.
- Name, country, made-in: same meaning (wording may differ).

To check rule 3, each source has an optional `"brand"` field: the brand whose
catalog it is (`"MEYLE"` for meyle.com).

### Size limits

- Fitment and analogs: store **all** rows the sources show, no cap — more data
  helps search. *My call.*
- If a list is too long to collect fully (for example a paginated list of more
  than ~300 vehicles), stop, keep what was collected, and set
  `"fitment_complete": false` (or `"cross_refs_complete": false`) with a note.
  Both flags are `true` by default, so a short list never looks cut.

## Research procedure

Written once as a project skill (`.claude/skills/enrich-article/SKILL.md`) so
every session and every subagent follows the same steps:

1. Skip the article if its JSON exists (unless Jora asked to redo it).
2. Identify the article: search brand + code in several spellings
   (`3003435120`, `300 343 5120`, `30-03435120`). Confirm the part type
   matches the dealer description; if it does not, write a note.
3. Source order: brand catalog → OEM catalog (for genuine parts, and to check
   OEM numbers) → aggregators → shops. Forums only as a hint to find a real
   source.
4. Collect names, position, cross-refs, fitment per modification, brand
   country, made-in.
5. Photos: from any source kind (Jora's decision), but only an image that the
   page clearly shows for this exact article (brand + code). Prefer the brand
   catalog and OEM catalog photos when there are several. Up to 3 per article.
   Download with the helper (below). Jora (2026-11-18): download photos even
   when a site's terms forbid copying images or robots.txt blocks its image
   host. The photo's source is always recorded, so photos from a risky source
   can be removed later if needed.
6. Translate the English name to Armenian (Armenian script), using the local
   words customers use where they exist.
7. Write the JSON and run `npm run enrich:check`.

Tools: WebSearch and WebFetch first. When a page needs JavaScript and WebFetch
returns nothing useful, use the browser (Claude in Chrome, a new tab).

Sites whose terms forbid bots or scrapers are not used (7zap). Claude Code
fetching pages counts as automated access, through WebFetch and through the
browser alike. During the pilot I check the terms and `robots.txt` of every
site I use, and the skill keeps a list of allowed and blocked sites. The pilot
report says how many useful sites are left after this check. *My call.*

## Code (small, with tests)

All code is TypeScript in the existing project, tests with `node:test`.

1. `npm run enrich:todo -- [--limit N] [--brand B]` — reads products and offers
   from MySQL (read only) and prints articles that have no JSON file yet, as a
   list Claude Code works from.
2. `npm run enrich:photo -- <image_url> <brand> <code>` — downloads one image
   into the photos folder: checks the response is an image
   (`image/jpeg|png|webp`), max 5 MB, names it by the next number, prints
   `file`, `sha256`, `bytes` for the JSON.
3. `npm run enrich:check [-- <file>...]` — validates every JSON file and exits
   non-zero on any error:
   - schema: required fields, types, allowed values;
   - path matches `article.brand` / `article.code_norm`;
   - `code_norm` equals `normalizeCode(code)` for the article and every
     cross-ref;
   - every `source_ids` / `source_id` exists in `sources`; every fact has at
     least one source (except the listed exceptions);
   - `verified` matches the rule above;
   - photo files exist and their sha256 and size match;
   - `status` matches the content rule;
   - no duplicate cross-refs (same type + brand + code_norm).

## Pilot

10 articles from AUTOGO, chosen to cover different kinds of brands:

| # | Brand | Code | Dealer description | Why in the pilot |
|---|---|---|---|---|
| 1 | MEYLE | 3003435120 | wear sensor | from CLAUDE.md, BMW, EU aftermarket |
| 2 | TOYOTA | 4881821050 | stabilizer bushing | from CLAUDE.md, genuine |
| 3 | GMB | 01010675 | ball joint | from CLAUDE.md, Japanese aftermarket |
| 4 | FEBEST | TAB177 | lower arm bushing | largest brand in stock (362) |
| 5 | NISSAN | 54668EG001 | stabilizer link | genuine, 138 in stock |
| 6 | HYUNDAI/KIA | 4142132000 | release bearing | genuine, brand with `/` |
| 7 | LEMFORDER | 1072502 | tie rod | EU aftermarket, ZF catalog |
| 8 | PATRON | PBP1500 | brake pads | budget brand, weaker data |
| 9 | SAKURA | A-17830 | air filter | code with dash |
| 10 | GAZ | 66-16-3502040 | rear wheel cylinder | Russian, likely thin data |

Pilot result for Jora: the 10 JSON files, the photos, a passing
`enrich:check`, and a short table: status, number of cross-refs, fitment rows,
photos, verified share, and anything doubtful.

## Full run (after the pilot is approved)

- Work list from `enrich:todo`, in batches of 20–30 articles.
- Articles are independent, so a batch runs as parallel subagents, each with
  the skill. After each batch: `enrich:check`, then a short summary to Jora.
- It uses Max subscription limits, so the whole catalog (2767) takes several
  days.
- The work list comes only from the products in our DB (`products` +
  `offers`). Search history (`search_log`, `part_requests`) is not used: so far
  it holds only test data (Jora). Order: by brand, largest brands first.
- Stop rule (Jora): before each batch, check the plan usage with the app's
  usage tool (`get_usage`, shows the 5-hour window in percent). Subagents use
  the same limit, so batches stay small enough (20–30 articles) to finish
  inside the margin. When the 5-hour limit is at about 90%, finish the article
  in hand (a valid JSON file), start nothing new, and report what is done,
  what is left, and when the limit resets. No automatic resume unless Jora
  asks. Because every article is its own file and done articles are skipped,
  the next run continues where this one stopped.

## Left to the builder

- Exact TypeScript types and the validator implementation (hand-written checks
  or a schema library already in the project — there is none today, so
  hand-written is the default).
- How `enrich:todo` prints (one line per article is enough).
- Photo file extension from content type.
