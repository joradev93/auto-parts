# Enrichment Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Tooling and a research procedure so Claude Code can research each dealer article once and save the result as one validated JSON file (plus downloaded photos), then a 10-article pilot.

**Architecture:** Pure modules under `src/enrichment/` (paths, types, the `verified` rule, the validator), one read-only DB query for the work list, and a photo downloader with an injected `fetch`. Three thin CLI scripts wrap them (`enrich:todo`, `enrich:photo`, `enrich:check`). The research itself is a project skill (`.claude/skills/enrich-article/SKILL.md`) that Claude Code follows; a test keeps the skill's JSON example valid.

**Tech Stack:** Node 22, TypeScript via tsx, mysql2 promise pool, node:test. No new dependencies.

**Spec:** `docs/superpowers/specs/2026-11-18-enrichment-design.md`

## Global Constraints

- **No commits.** Every "Stop" step = stop and report changed files; Jora reviews the working tree and approves commits per change.
- **No Claude API calls, no paid services.** Research runs inside Claude Code on Jora's Max subscription.
- **No MySQL writes.** The only DB access is the read-only work-list query.
- Repo text (code, comments, docs, skill) in English.
- Root folder `data/enrichment/`; JSON at `articles/<BRAND_DIR>/<CODE_NORM>.json`; photos at `photos/<BRAND_DIR>/<CODE_NORM>/<n>.<ext>`. `data/enrichment/photos/` is in `.gitignore`; JSON is not ignored.
- `BRAND_DIR` = `normalizeBrand(brand)` with every char not `A-Z0-9` replaced by `_`. `CODE_NORM` = `normalizeCode(code_raw)` (`src/lib/normalize.ts`).
- `schema_version` is `1`. Status values `done | partial | not_found`. Source kinds `oem_catalog | brand_catalog | aggregator | shop | other`. Cross-ref types `oem | analog`.
- Photos: content type `image/jpeg | image/png | image/webp` only, max 5 MB (5 * 1024 * 1024 bytes), max 3 per article.
- `verified` rule (spec "Source kinds and verified"): true iff (1) two sources with different `site`, not both `aggregator`, at least one not `shop`/`other`; or (2) a source of kind `oem_catalog` and `brand.is_car_maker` is true; or (3) a `brand_catalog` source whose `brand` equals `normalizeBrand(article.brand)`.
- Run `npm test` and `npm run typecheck` at the end of every task; both must pass.

## Review Focus

1. Brands with `/`, `+`, spaces (`HYUNDAI/KIA`, `H+B JAKOPARTS`) map to safe folder names, and two brands that map to the same folder are reported, not merged. → Task 1 test `brandDir`, Task 3 test `reports brand folder collisions`.
2. A cross-ref code typed with spaces, dashes or Cyrillic look-alikes (`34 35 1 165 580`, `О3002`) must have `code_norm` = `normalizeCode(code)`; a mismatch is an error. → Task 2 test `cross-ref code_norm must match normalizeCode`.
3. Fitment row with unknown end year (`year_to: null`, still produced) is valid; `year_from > year_to` is not. → Task 2 test `fitment years`.
4. Image URL answers 200 with an HTML page (hotlink protection): nothing saved, clear error. → Task 4 test `rejects non-image content type`.
5. One JSON file with broken syntax: `enrich:check` names the file and the parse error, still checks the other files, exits 1. → Task 2 test `checkFiles reports parse errors and continues`.

---

### Task 1: Paths, types and the `verified` rule

**Files:**
- Create: `src/enrichment/paths.ts`, `src/enrichment/types.ts`, `src/enrichment/verified.ts`
- Test: `test/enrichment-paths.test.ts`, `test/enrichment-verified.test.ts`

**Interfaces:**
- Produces:
  - `ENRICHMENT_ROOT = 'data/enrichment'`
  - `brandDir(brand: string): string`
  - `articleRelPath(brand: string, codeNorm: string): string` → `articles/<BRAND_DIR>/<CODE_NORM>.json`
  - `photoRelDir(brand: string, codeNorm: string): string` → `photos/<BRAND_DIR>/<CODE_NORM>`
  - Types in `types.ts` mirroring the spec's JSON exactly (snake_case field names): `ArticleFile`, `Source`, `SourceKind`, `SourcedValue = { value: string; source_ids: string[] }`, `CrossRef`, `FitmentRow`, `Photo`, `SearchedEntry`, `Status`, plus `SOURCE_KINDS`, `STATUSES`, `CROSS_REF_TYPES` as `const` arrays. `ArticleFile` also has optional `fitment_complete?: boolean`, `cross_refs_complete?: boolean`; `Source` has optional `brand?: string`.
  - `expectedVerified(sources: Source[], sourceIds: string[], article: { brand: string; isCarMaker: boolean }): boolean` — only the sources named in `sourceIds` count.

- [ ] **Step 1: Write the failing tests**

`test/enrichment-paths.test.ts`:
```ts
test('brandDir', () => {
  assert.equal(brandDir('meyle'), 'MEYLE');
  assert.equal(brandDir('HYUNDAI/KIA'), 'HYUNDAI_KIA');
  assert.equal(brandDir('H+B JAKOPARTS'), 'H_B_JAKOPARTS');
  assert.equal(brandDir(' blue  print '), 'BLUE_PRINT');
});
test('article and photo paths', () => {
  assert.equal(articleRelPath('HYUNDAI/KIA', '4142132000'), 'articles/HYUNDAI_KIA/4142132000.json');
  assert.equal(photoRelDir('SAKURA', 'A17830'), 'photos/SAKURA/A17830');
});
```

`test/enrichment-verified.test.ts` (helper `src(id, site, kind, brand?)` builds a `Source`):
- `two different non-aggregator sites agree` → true (`brand_catalog` meyle.com + `aggregator` autodoc.de, article brand FEBI so rule 3 does not apply)
- `same site twice` → false
- `two aggregators` → false (autodoc.de + emex.ru)
- `aggregator + shop` → true; `shop + other` → false
- `oem catalog for a car maker part` → true with one `oem_catalog` source and `isCarMaker: true`; false with `isCarMaker: false`
- `brand's own catalog` → true for article brand `meyle` with one `brand_catalog` source `brand: 'MEYLE'`; false when source brand is `FEBI`
- `ignores sources not in sourceIds` → two good sources in the list, only one id passed → false

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npx tsx --test test/enrichment-paths.test.ts test/enrichment-verified.test.ts`
Expected: FAIL, modules not found.

- [ ] **Step 3: Implement `paths.ts`, `types.ts`, `verified.ts`**

`brandDir` = `normalizeBrand(brand).replace(/[^A-Z0-9]+/g, '_').replace(/^_|_$/g, '')`. Rule 1 checks every pair of the named sources.

- [ ] **Step 4: Run the tests, then `npm test` and `npm run typecheck`**

Expected: all PASS.

- [ ] **Step 5: Stop** — report the new files.

---

### Task 2: Validator and `npm run enrich:check`

**Files:**
- Create: `src/enrichment/validate.ts`, `src/enrichment/check-files.ts`, `scripts/enrich-check.ts`
- Modify: `package.json` (script `"enrich:check": "tsx scripts/enrich-check.ts"`)
- Test: `test/enrichment-validate.test.ts`, `test/enrichment-check-files.test.ts`

**Interfaces:**
- Consumes: Task 1 (`ArticleFile`, `expectedVerified`, `articleRelPath`, `photoRelDir`, `brandDir`, the const arrays).
- Produces:
  - `validateArticle(data: unknown, relPath: string): string[]` — pure; returns error messages (empty = valid). Each message starts with a JSON path, e.g. `cross_refs[2].code_norm: expected "34351165580"`.
  - `checkPhotoFiles(article: ArticleFile, root: string): Promise<string[]>` — every `photos[].file` exists under `root`, sha256 and byte size match.
  - `checkFiles(root: string, relPaths?: string[]): Promise<{ file: string; errors: string[] }[]>` — default: every `*.json` under `<root>/articles/`; runs JSON.parse, `validateArticle`, then `checkPhotoFiles` when the schema is valid.
  - CLI: `npm run enrich:check [-- <relPath>...]` prints `OK <file>` or `FAIL <file>` plus one indented line per error, a final `N files, M with errors`, exit code 1 if any error.

Validation rules (all from the spec; one test per bullet, each mutating a valid fixture `validArticle()` defined in the test file and asserting `validateArticle` returns exactly one error that contains the named path):
- `schema_version` must be `1`; `status` in `STATUSES`; `researched_at`, `sources[].fetched_at`, `searched[].at` are ISO-8601 UTC strings (`/^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d)?Z$/`); `researched_by` non-empty.
- `article.code_norm === normalizeCode(article.code_raw)`; `relPath === articleRelPath(article.brand, article.code_norm)`.
- `sources[].id` unique; `url` starts with `http://` or `https://`; `kind` in `SOURCE_KINDS`; `gave` is a string array.
- `name.en`, `name.ru`, `position`, `made_in`, `brand.country`: `null` or `SourcedValue` with non-empty `value` and non-empty `source_ids`. `name.hy`: `null` or `{ value, translated_from: 'en' | 'ru' }`.
- Every id in any `source_ids` / `source_id` exists in `sources`.
- `cross_refs[]`: `type` in `CROSS_REF_TYPES`; `code_norm === normalizeCode(code)`; no duplicate `type + normalizeBrand(brand) + code_norm`; `verified === expectedVerified(...)`.
- `fitment[]`: `make`, `model` non-empty; numeric fields (`engine_cc`, `power_kw`, `power_hp`, `year_*`, `month_*`) are integers or null/absent; years 1900–2100, months 1–12; `year_from <= year_to` when both set; `verified === expectedVerified(...)`.
- `photos`: at most 3; `file` starts with `photoRelDir(...) + '/'`; `sha256` is 64 hex chars; `bytes` positive integer; `image_url` http(s).
- `fitment_complete`, `cross_refs_complete`: boolean when present.
- `searched` non-empty; each `{ what: non-empty string, at, useful: boolean }`.
- Status consistency: `done` needs a name (`en` or `ru`) and at least one cross-ref or fitment row; `partial` needs a name and empty `cross_refs` and `fitment`; `not_found` needs `name.en`, `name.ru` null and empty `cross_refs`, `fitment`, `photos`.

- [ ] **Step 1: Write the failing tests**

`test/enrichment-validate.test.ts`: `validArticle()` returns a full `done` article (MEYLE 3003435120, two sources: `brand_catalog` meyle.com with `brand: 'MEYLE'` and `aggregator` autodoc.de; one OEM cross-ref `BMW 34 35 1 165 580` with `verified: true`; one fitment row; no photos), and `test('valid fixture has no errors')`. Then one test per rule above, including:
- `cross-ref code_norm must match normalizeCode` (Review Focus 2): `code: '34 35 1 165 58О'` with Cyrillic О and `code_norm: '3435116558O'` → valid; `code_norm: '34351165580X'` → error at `cross_refs[0].code_norm`.
- `fitment years` (Review Focus 3): `year_to: null` → valid; `year_from: 2005, year_to: 2003` → error at `fitment[0]`.
- `verified flag must follow the rule`: set the cross-ref's `verified: false` → error.
- `not_found file is valid with only searched entries`.

`test/enrichment-check-files.test.ts` (temp dir via `fs.mkdtemp(os.tmpdir())`):
- `photo sha256 and size must match`: write a 3-byte file, a photo entry with the right sha → no errors; wrong sha → one error.
- `checkFiles reports parse errors and continues` (Review Focus 5): one valid file and one file containing `{"schema_version": 1,` → two results, the broken one has an error mentioning `JSON`, the valid one has none.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npx tsx --test test/enrichment-validate.test.ts test/enrichment-check-files.test.ts`
Expected: FAIL, modules not found.

- [ ] **Step 3: Implement `validate.ts`, `check-files.ts`, `scripts/enrich-check.ts`; add the npm script**

Hand-written checks, no schema library. The script resolves `root` as `ENRICHMENT_ROOT` from the project directory.

- [ ] **Step 4: Run the tests, then `npm test`, `npm run typecheck`, and `npm run enrich:check`**

Expected: tests PASS; `enrich:check` on the empty folder prints `0 files, 0 with errors`, exit 0.

- [ ] **Step 5: Stop** — report the new files.

---

### Task 3: Work list and `npm run enrich:todo`

**Files:**
- Create: `src/enrichment/todo.ts`, `scripts/enrich-todo.ts`
- Modify: `package.json` (script `"enrich:todo": "tsx --env-file-if-exists=.env scripts/enrich-todo.ts"`)
- Test: `test/enrichment-todo.test.ts` (DB integration, rolled-back transaction, fixture brands `ZZTEST`, `ZZ/TEST`, `ZZ TEST`, dealer code `ZZ_A`, like `test/search-by-code.test.ts`)

**Interfaces:**
- Consumes: `Queryable` from `src/search/search-by-code.ts`; `articleRelPath` (Task 1).
- Produces:
  - `interface TodoItem { brand: string; code_raw: string; code_norm: string; dealer: string; dealer_description_ru: string | null; file: string }` — field names match `ArticleFile.article` so a line can be pasted into the JSON.
  - `listTodo(db: Queryable, opts: { limit?: number; brand?: string; codes?: string[] }, fileExists: (relPath: string) => boolean): Promise<{ items: TodoItem[]; collisions: string[] }>`
  - CLI: `npm run enrich:todo -- [--limit N] [--brand B] [--code CODE ...]`; prints one JSON object per line, then collisions (if any) to stderr; exit 0.

Query: one row per product that has at least one offer; `dealer` = code of the dealer of the lowest offer id; `dealer_description_ru` = `COALESCE(p.description, o.dealer_title)`; order by number of products of the same brand DESC, then brand, then code_norm. `brand` filter compares `normalizeBrand`; `codes` filter compares `normalizeCode`. Skip items whose `file` exists. `limit` applies after skipping. `collisions` lists folder names that two different brands map to.

- [ ] **Step 1: Write the failing tests**
- `lists products without a JSON file, biggest brand first`: 2 products of `ZZTEST`, 1 of `ZZOTHER` (both with offers) → order ZZTEST, ZZTEST, ZZOTHER; `file` is `articles/ZZTEST/<code>.json`.
- `skips articles that already have a file`: `fileExists` returns true for one path → it is not listed.
- `filters by brand and codes, then limits`.
- `product without offers is not listed`.
- `reports brand folder collisions` (Review Focus 1): products of `ZZ/TEST` and `ZZ TEST` → `collisions` contains `ZZ_TEST`.

Because the real DB also has AUTOGO data, every test passes `brand` or `codes` filters for the fixtures, except the collision test, which checks `collisions` contains `ZZ_TEST`.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npx tsx --env-file-if-exists=.env --test test/enrichment-todo.test.ts`
Expected: FAIL, module not found.

- [ ] **Step 3: Implement `todo.ts` and the script; add the npm script**

- [ ] **Step 4: Run the tests, `npm test`, `npm run typecheck`, then `npm run enrich:todo -- --limit 3`**

Expected: tests PASS; the command prints 3 FEBEST lines (largest brand).

- [ ] **Step 5: Stop** — report the new files.

---

### Task 4: Photo download and `npm run enrich:photo`

**Files:**
- Create: `src/enrichment/photo.ts`, `scripts/enrich-photo.ts`
- Modify: `package.json` (script `"enrich:photo": "tsx scripts/enrich-photo.ts"`), `.gitignore` (add `data/enrichment/photos/`)
- Test: `test/enrichment-photo.test.ts` (temp dir, fake fetch)

**Interfaces:**
- Consumes: `photoRelDir`, `ENRICHMENT_ROOT` (Task 1).
- Produces:
  - `downloadPhoto(url: string, brand: string, codeNorm: string, root: string, fetchFn: typeof fetch = fetch): Promise<{ file: string; sha256: string; bytes: number }>` — `file` is relative to `root`; throws `Error` with a clear message on failure and writes nothing.
  - CLI: `npm run enrich:photo -- <image_url> <brand> <code>`; `code` is normalized inside; prints the result as one JSON line; exit 1 with the error message on failure.

Rules: only `http(s)` URLs; non-2xx → error; content type (before `;`) must be `image/jpeg|image/png|image/webp` → extension `jpg|png|webp`; body over 5 MB → error; next number = highest existing `<n>` in the folder + 1; refuses a 4th photo (max 3); creates folders as needed.

- [ ] **Step 1: Write the failing tests**
- `saves the image and returns file, sha256, bytes`: fake fetch returns 200, `image/jpeg`, bytes `[1,2,3]` → `file === 'photos/MEYLE/3003435120/1.jpg'`, sha256 of `[1,2,3]`, `bytes === 3`, file exists.
- `numbers photos after existing ones`: folder already has `1.jpg`, `2.png` → returns `3.webp` for a webp.
- `refuses a fourth photo`.
- `rejects non-image content type` (Review Focus 4): `text/html` → throws `/not an image/`, folder empty.
- `rejects files over 5 MB` and `rejects non-http urls` and `rejects non-2xx`.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npx tsx --test test/enrichment-photo.test.ts`
Expected: FAIL, module not found.

- [ ] **Step 3: Implement `photo.ts` and the script; add the npm script and the `.gitignore` line**

- [ ] **Step 4: Run the tests, `npm test`, `npm run typecheck`**

Expected: all PASS.

- [ ] **Step 5: Stop** — report the new files.

---

### Task 5: Research skill `enrich-article`

**Files:**
- Create: `.claude/skills/enrich-article/SKILL.md`
- Test: `test/enrichment-skill-example.test.ts`

**Interfaces:**
- Consumes: `validateArticle` (Task 2), the three npm scripts.
- Produces: the skill Claude Code and subagents follow for every article.

Content of the skill (from the spec's "Research procedure", "Rules", "Source kinds and verified", "Size limits"):
- Frontmatter: `name: enrich-article`, description "Research one dealer article on the web and write its enrichment JSON (zapchast step 5)".
- Steps 1–7 of the spec's procedure, with the exact commands (`enrich:todo`, `enrich:photo`, `enrich:check`).
- Hard rules: never invent; every fact needs a source; `null` when unknown; dealer description is only a hint; conflicts → separate rows + note; facts not prose; all looked-at pages go to `searched`.
- How to decide `verified` (the three rules, "agree" definitions, aggregators count as one), and `fitment_complete` / `cross_refs_complete` (> ~300 rows).
- Photo rules: any source kind, only images clearly of this brand + code, prefer brand/OEM catalog, max 3.
- Armenian name: Armenian script, words customers use; `translated_from`.
- Sites: blocked list (`7zap.com` — terms forbid bots); allowed list starts empty and grows during the pilot after checking each site's terms and `robots.txt`; record the check date.
- Tools: WebSearch/WebFetch first; browser (Claude in Chrome, new tab) when a page needs JavaScript.
- Stop rule: check `get_usage` before each batch; at ~90% of the 5-hour window finish the article in hand and stop.
- One complete example JSON in a ```json fenced block (the `done` MEYLE example from the spec, no photos).

- [ ] **Step 1: Write the failing test**

`test/enrichment-skill-example.test.ts`: reads the SKILL.md, takes the first ```json block, `JSON.parse`, and asserts `validateArticle(example, articleRelPath(example.article.brand, example.article.code_norm))` returns `[]`.

- [ ] **Step 2: Run it to verify it fails**

Run: `npx tsx --test test/enrichment-skill-example.test.ts`
Expected: FAIL, SKILL.md not found.

- [ ] **Step 3: Write the skill**

- [ ] **Step 4: Run the test, `npm test`, `npm run typecheck`**

Expected: all PASS.

- [ ] **Step 5: Stop** — report the new files.

---

### Task 6: Pilot on 10 articles (research, done by Claude Code)

Not code. Follow the skill.

- [ ] **Step 1: Check usage** with `get_usage`; if the 5-hour window is at ~90% or more, stop and tell Jora.
- [ ] **Step 2: Get the pilot list**

Run: `npm run enrich:todo -- --code 3003435120 --code 4881821050 --code 01010675 --code TAB177 --code 54668EG001 --code 4142132000 --code 1072502 --code PBP1500 --code A-17830 --code 66-16-3502040`
Expected: the 10 articles from the spec's pilot table (if a code exists for two brands, keep only the brand in the table).

- [ ] **Step 3: Research each article** per the skill, one at a time, checking terms of each new site; write the JSON; download photos with `enrich:photo`.
- [ ] **Step 4: Validate**

Run: `npm run enrich:check`
Expected: `10 files, 0 with errors`.

- [ ] **Step 5: Report to Jora** (in Russian): a table per article — status, cross-refs (verified / total), fitment rows (verified / total), photos, doubts; the list of allowed and blocked sites after the terms check; how long the pilot took and how much of the 5-hour window it used, so the full run can be estimated. Stop and wait for Jora's review.
