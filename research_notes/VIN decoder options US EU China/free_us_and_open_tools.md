# Free VIN decoding: NHTSA vPIC, corgi, and open tools (US focus, reach into EU and China)

Research date: 2026-11-19. Live tests were run on that date against the public vPIC API and against `@cardog/corgi` 2.0.4 installed locally. Test VINs were made-up (valid prefix, fake serial `123456`, so check digit fails = vPIC error code 1) or VINs already published in public docs or GitHub issues.

## 1. NHTSA vPIC: online API, standalone DB, fields, non-US behaviour

### Takeaway
vPIC is free, keyless, has no published numeric limits, and gives very rich data for US-market VINs. It returns make, model, year, engine code, displacement, body, drive, trim, and for Toyota/Lexus the `Series` field holds the chassis codes (e.g. `ASV50L/GSV50L/AVV50L`). It is updated monthly. A downloadable copy (Postgres 17 or SQL Server 2019) does the same decode locally. For EU-market and China-market VINs it returns at best make + a year that is often wrong, and nothing else.

### Cited Findings

**Online API**
- Base URL `https://vpic.nhtsa.dot.gov/api/vehicles/...`; endpoints include `DecodeVin`, `DecodeVinValues` (flat), `DecodeVinExtended`, `DecodeVinValuesExtended`, `DecodeVINValuesBatch`, `DecodeWMI`, `GetModelsForMakeYear`, `GetCanadianVehicleSpecifications`; output XML, CSV or JSON — [vPIC API docs](https://vpic.nhtsa.dot.gov/api/)
- Batch decode: max 50 VINs per call, input `vin,modelYear;vin,modelYear` (model year optional) — [vPIC API docs](https://vpic.nhtsa.dot.gov/api/)
- Rate limit: the docs say only that users "will be controlled by an automated traffic rate control mechanism"; no numbers published — [vPIC API docs](https://vpic.nhtsa.dot.gov/api/)
- The Downloads page says: "There are quotas and rate limits associated with the usage of the vPIC API, and you can avoid reaching the limits by using the standalone databases." No numbers given — [vPIC Downloads](https://vpic.nhtsa.dot.gov/Downloads)
- No API key, no sign-up needed (tested: plain `curl` worked) — live test, [vPIC API](https://vpic.nhtsa.dot.gov/api/)
- Optional model-year input exists because the decoder can guess the wrong 30-year cycle; vPIC itself says "The Model Year decoded for this VIN may be incorrect. If you know the Model year, please enter it and decode again" — live test response for `LRW3E7FA5MC123456`

**Standalone database (vPICList_lite)**
- Formats: MS SQL Server backup (`vPICList_lite_2026_11.bak.zip`, 180 MB, SQL Server 2019+), PostgreSQL custom (`vPICList_lite_2026_11.custom.zip`, 67.0 MB) and plain SQL (`vPICList_lite_2026_11.plain.zip`, 72.8 MB), PostgreSQL 17+; restores into schema `vpic` — [vPIC Downloads](https://vpic.nhtsa.dot.gov/Downloads)
- Latest file updated 2026-11-14 (vPIC version 4.11) — [vPIC Downloads](https://vpic.nhtsa.dot.gov/Downloads)
- Decode call: `SELECT * FROM vpic.spVinDecode('VIN');` and batch `vpic.spVinDecodeMultiple(ARRAY[...])` (max 100 VINs per execution); SQL Server: `EXEC dbo.spVinDecode 'VIN'` — [vPIC Downloads](https://vpic.nhtsa.dot.gov/Downloads), [vPIC FAQ](https://vpic.nhtsa.dot.gov/Downloads/FAQ)
- `spVinDecode` params: VIN, IncludePrivate, Year (optional model year override), IncludeAll, NoOutput — [vPIC FAQ](https://vpic.nhtsa.dot.gov/Downloads/FAQ)
- Standalone DB is "limited to VIN Decoding functionality only"; makes/models/variables lists still need the API — [vPIC Downloads](https://vpic.nhtsa.dot.gov/Downloads)
- Update cadence is monthly: releases 4.01 (2026-01-17), 4.02 (02-21), 4.03 (03-14), 4.04 (04-18), 4.05 (05-16), 4.06 (06-13), 4.07 (07-18), 4.08 (08-15), 4.09 (09-19, added `spVinDecodeMultiple`), 4.10 (10-17), 4.11 (11-14). Downloads module and PostgreSQL option were added in 3.67 (2025-12-12) — [vPIC Release Notes](https://vpic.nhtsa.dot.gov/Downloads/ReleaseNotes)
- No MySQL format is offered (only SQL Server and PostgreSQL) — [vPIC Downloads](https://vpic.nhtsa.dot.gov/Downloads)

**Fields returned for US-market VINs (live tests, `DecodeVinValues`, 2026-11-19)**

| VIN (test) | Make / Model / Year | Series (chassis) | Trim | EngineModel | Other |
|---|---|---|---|---|---|
| 4T1BF1FK5CU123456 | Toyota Camry 2012 | `ASV50L/GSV50L/AVV50L` | – | `2AR-FE` | 2.5 L, Sedan, 4x2, plant Kentucky |
| 4T1B11HK5KU123456 | Toyota Camry 2019 | `AXVA70L/GSV70L/AXVH70L/AXVH71L` | L/LE/SE/XLE | `A25A-FKS` | 2.5 L |
| JTMBFREV0HJ123456 | Toyota RAV4 2017 | `ASA44L/ASA42L/AVA44L` | LE (Trim2 "X Grade") | `2AR-FE` | 2.5 L, 4WD, 6AT, wheelbase, brakes text, base price |
| JTDKN3DU5A0123456 | Toyota Prius 2010 | `ZVW30L` | – | `2ZR-FXE+3JM` | Strong HEV |
| 2T2BZMCA5KC123456 | Lexus RX 2019 | `GYL25L/GGL25L/GGL20L/GYL26L/GGL21L/GGL26L` | 350 Standard | `2GR-FKS` | 3.5 L, plant Canada |
| 2HGFC2F59KH123456 | Honda Civic 2019 | – | LX | `K20C2` | 2.0 L, CVT (corgi) |
| 5NPE24AF5HH123456 | Hyundai Sonata 2017 | – | SE, Eco | – | 2.4 L, OtherEngineInfo "GDI, THETA-II" |
| 5XYPG4A31LG123456 | Kia Sorento 2020 | – | L, LX, S | `GDI THETA-II` | 2.4 L |
| 1FA6P8TH5J5123456 | Ford Mustang 2018 | – | I4 Coupe | `2.3L 4V Premium Fuel` | 2.3 L |
| 5YJ3E1EA7KF123456 | Tesla Model 3 2019 | – | – | – | BEV, "Single Motor - Standard", plant Fremont |
| WBA8E9G50GNT12345 | BMW 328i 2016 | Series `3-series` | SA | – | 2.0 L, 241 hp |

— all rows: live test against [vPIC API](https://vpic.nhtsa.dot.gov/api/vehicles/DecodeVinValues/4T1BF1FK5CU123456?format=json)

- Other fields seen: BodyClass, DriveType, Doors, EngineCylinders, EngineHP, FuelTypePrimary, ElectrificationLevel, TransmissionStyle/Speeds, PlantCountry/City, GVWR, ADAS flags, WheelBaseShort, WheelSize, SteeringLocation, ErrorCode/ErrorText — live tests, [vPIC API](https://vpic.nhtsa.dot.gov/api/)
- The BMW made-up VIN decoded to plant "ROSSLYN, SOUTH AFRICA", which looks odd for a US 328i; made-up VINs can decode to unexpected patterns — live test (treat BMW row with caution)

**Non-US VINs (live tests 2026-11-19)**

| VIN | Car (per source) | vPIC result |
|---|---|---|
| LGXCE4CB1R2065480 | BYD Yuan Plus 2024 ([cardog docs](https://cardog.app/docs/chinese-vins)) | Make BYD, year 2024, error 8 "No detailed data available currently" — no model |
| LGXCE4CB0P0123456 | BYD (test) | Make BYD, year 2023, no model |
| L6T7944S1MN123456 | Zeekr (test) | Make ZEEKR (US LLC registered), year **1991** (wrong), no model |
| LRW3E7FA5MC123456, LRWYGDFD3PC939701 | Tesla Shanghai | error 7 "Manufacturer is not registered with NHTSA for sale or importation in the U.S." — nothing |
| LFV2A2BUXL4123456 | FAW-VW (test) | error 7 — nothing |
| LB37624S8NX123456 | Geely (test) | error 7 — nothing |
| WVGZZZ5NZEW069297 | VW Tiguan EU ([corgi #30](https://github.com/cardog-ai/corgi/issues/30)) | Make VW, year 2014, errors 1,5,14,400 — no model |
| WF0KXXGCBKBJ13223 | Ford Focus EU (corgi #30) | Make Ford, Ford Werke AG, year 2019 — no model |
| VF38DRHC8CL054898 | Peugeot 508 (corgi #30) | Make Peugeot, year **1982** (wrong), Trim "GL", Body "Wagon" (likely wrong) |
| TMBNJ46Y964564271 | Skoda Fabia (corgi #30) | error 7 — nothing; `DecodeWMI/TMB` returns 0 results |
| WDD2050421R123456 | Mercedes C-class EU style (test) | Make, year **2001** (wrong), error 8 |
| SB1KV58E30F123456 | Toyota UK (test) | Make Toyota only; error 11 "Position 10 does not match valid model year codes" |
| KMHJ381ABJU123456 | Hyundai Korea (test) | Manufacturer only, year 1988 (wrong) |

— live tests via [vPIC API](https://vpic.nhtsa.dot.gov/api/)
- `DecodeWMI/LGX` returns BYD Auto, passenger car — [vPIC DecodeWMI](https://vpic.nhtsa.dot.gov/api/vehicles/DecodeWMI/LGX?format=json)
- corgi maintainers state "NHTSA VPIC only covers US-market vehicles. WMIs like TMB (Škoda) have no schema at all, and even present WMIs lack EU-market VDS patterns" — [corgi PR #38](https://github.com/cardog-ai/corgi/pull/38)
- ISO 3779 does not mandate a check digit and EU makers use position 9 freely (e.g. `WVGZZZ5NZEW069297`) — [corgi PR #38](https://github.com/cardog-ai/corgi/pull/38)

### Inferences
- For US auction cars (the main customer group), vPIC alone covers the core need: make, model, model year, engine code, displacement, body, drive, and often trim.
- For Toyota/Lexus, `Series` maps almost 1:1 to TecDoc chassis groups: `ASV50L` → "CAMRY (_V5_)", `ASA44L` → "RAV 4 IV (_A4_)" (TecDoc uses `ASA4#`), `GSV70L`/`AXVH70L` → "CAMRY (_V7_)". Strip the trailing `L` (US left-hand-drive suffix) and match the first 3-4 chars. Series often lists several codes (all engines of that VIN pattern); `EngineModel` picks the right one (`2AR-FE` → ASV/ASA, `2GR` → GSV, `A25A` → AXVA).
- For Honda, Hyundai, Kia, Ford, Tesla there is no chassis code field. Mapping must use Model + ModelYear (+ EngineModel / DisplacementL / Trim) to a TecDoc model range by year. For Honda the VIN itself carries the model code in positions 4-5 (`FC` in `2HGFC2F5…` = Civic FC generation) — this is my reading of the Honda VIN pattern, not a vPIC field; verify before use.
- Any vPIC year for a non-US VIN must be treated as unreliable (three wrong years seen in 13 tests: 1991, 1982, 2001, 1988). Only trust vPIC fully when `ErrorCode` is `0` or only `1` (bad check digit) AND Model is filled.
- Practical approach: call vPIC, accept the result only if Model is present; otherwise fall back to WMI → make, then ask the customer for model/year.
- For a MySQL-only stack, the standalone DB means running an extra Postgres 17 (or SQL Server). corgi's bundled SQLite (below) avoids that.

### Gaps
- No published numeric rate limit or quota for the online API. Not found in docs, release notes or FAQ.
- No measured accuracy figures (e.g. % correct) for vPIC on US VINs found from any primary source.
- Japanese-domestic-market cars (JDM imports) use frame numbers (e.g. `ZVW30-1234567`), not 17-character VINs; not tested and no primary source collected here.
- Canada-market VINs decode the same way (Lexus RX from Canada worked); Mexico/Korea-built US-market cars also decode; not tested for Gulf-market (GCC) export VINs.

## 2. @cardog/corgi (npm) and cardog Chinese-VIN docs

### Takeaway
corgi is an ISC-licensed offline Node decoder that ships an "optimized subset" of vPIC as SQLite (~25.5 MB gz). In tests it gave the same fields as the vPIC API, including Toyota `series` chassis codes, in ~40-90 ms per VIN. It adds Tesla China/Berlin patterns, but does NOT decode EU or Chinese-brand VINs in the released version. Cardog's Chinese-VIN decoding is a paid API, not part of corgi.

### Cited Findings
- Licence ISC; repo github.com/cardog-ai/corgi; description "Fast, offline VIN decoding for Node.js, browsers, and Cloudflare Workers. Powered by the NHTSA VPIC database." — [npm registry](https://registry.npmjs.org/@cardog/corgi)
- Versions: first published 2025-05-27; `latest` = 2.0.4 (2026-04-15); `alpha` 3.0.0-alpha.1 (2026-04-02), `beta` 3.0.1-beta.0 (2026-04-15). No npm release after April 2026 — [npm registry](https://registry.npmjs.org/@cardog/corgi)
- Dependencies: `better-sqlite3 ^9.4.1`, `commander`; unpacked size ~26.8 MB; install in test = 84 MB `node_modules`; DB file `dist/db/vpic.lite.db.gz` = 25.5 MB — [npm registry](https://registry.npmjs.org/@cardog/corgi), local install test
- About 14,170 downloads in the month to 2026-11-17 — [npm downloads API](https://api.npmjs.org/downloads/point/last-month/@cardog/corgi)
- README: SQLite ~20 MB gzipped / ~40 MB uncompressed; "updates monthly via an automated pipeline"; builds also on CDN `corgi.cardog.io`; output: vehicle {make, model, year, series, bodyStyle, driveType, fuelType, doors}, wmi, plant, engine {model, cylinders, displacement, fuel}, modelYear {year, source, confidence}, checkDigit, errors. README promotes the paid Cardog API for "comprehensive vehicle intelligence" — [corgi GitHub](https://github.com/cardog-ai/corgi)
- Usage: `import { createDecoder } from "@cardog/corgi"; const d = await createDecoder(); const r = await d.decode(vin); r.components.vehicle; await d.close();` — [corgi GitHub](https://github.com/cardog-ai/corgi)
- 332 stars, 6 open issues; last push 2026-04-25 — [GitHub API](https://api.github.com/repos/cardog-ai/corgi)
- Changelog: 2.0.3 = "Update vPIC database to March 2026 snapshot"; note "Transmission data for Toyota RAV4 2021+ requires VehicleSpecSchema tables (not yet supported)"; 2.0.0 added "community pattern system for WMIs not in VPIC" incl. "Tesla international patterns (LRW - China, XP7 - Berlin)"; 1.4.1 fixed F-150/F-550 misidentification — [CHANGELOG](https://raw.githubusercontent.com/cardog-ai/corgi/master/CHANGELOG.md)
- Accuracy issue: corgi decoded `1FTFW5L86RFB45612` as F-550 while NHTSA said F-150 — [issue #22](https://github.com/cardog-ai/corgi/issues/22) (fixed in 1.4.1 per changelog)
- EU support PRs #38 ("EU VIN support - community patterns for non-US manufacturers") and #40 (Tiguan, Focus, Dacia, Skoda) were closed **without merge** (2026-09); PR #36 (Node 24 support, better-sqlite3 v12) and #37 (year-cycle fix) also closed unmerged; issue #34 "Unable to install on Node.js v24.13.0" still open — [GitHub API PRs](https://api.github.com/repos/cardog-ai/corgi/pulls/38), [issues list](https://github.com/cardog-ai/corgi/issues)
- Live test of corgi 2.0.4 on Node 22.22.3 (2026-11-19): Toyota Camry 2012 → series `ASV50L/GSV50L/AVV50L`, engine `2AR-FE`; RAV4 2017 → `ASA44L/ASA42L/AVA44L`; Lexus RX 2019 and Camry 2019 same as vPIC API; Honda Civic → `K20C2`, CVT; Tesla `LRWYGDFD3PC939701` → Model Y 2023 RWD (vPIC API returns nothing for this); `XP7…` → Model Y; BYD `LGXCE4CB1R2065480` → invalid (error 400), no model; EU Tiguan `WVGZZZ5NZEW069297` → invalid (error 101, position 9). Hyundai Sonata `SE, Eco` came in `series`, not trim — local test
- Cardog Chinese-VIN docs: Chinese models are identified by descriptor (pos 4-8) + model year (pos 10) + plant (pos 11) together; example `LC0CE4CB` is BYD Yuan Up at plant 4 and Yuan Plus at plant 6 (2025); samples cover BYD, Zeekr, XPeng, Deepal, Chery, Jetour, Haval, Hongqi, LDV, Wuling; returns make, model, year, body, fuel, electrification, drive, seats. Price "the same price per call" (i.e. paid API); feedback endpoint free; offline grouping via `@cardog/entities` npm — [cardog docs: Chinese VINs](https://cardog.app/docs/chinese-vins)

### Inferences
- corgi is the easiest free way to decode US VINs inside a Node/TypeScript bot without network calls and without Postgres. But its data lags (last DB snapshot March 2026 in npm 2.0.4; vPIC is at November 2026), so 2026-2027 model years may be missing. Building our own SQLite from the monthly vPIC Postgres dump, or calling the vPIC API, keeps data fresh.
- Maintenance risk: no npm release for 7 months, Node 24 install broken, community PRs closed unmerged. Pin Node 22 if used.
- The cardog Chinese-VIN rule (descriptor + year + plant) is useful as a design hint for our own Chinese table even without paying for their API.

### Gaps
- No published accuracy comparison corgi vs vPIC API beyond issue #22 and my 11-VIN spot check (all US results identical).
- Pricing of the paid Cardog API not found (excluded by scope anyway).
- Contents of `@cardog/entities` package not checked.

## 3. Other free / open-source decoders and datasets

### Takeaway
Other npm/GitHub decoders only give WMI → maker/country, the year character and the check digit; a few have tiny hand-made VDS tables. No open dataset was found that maps VDS (positions 4-8) to models for European or Chinese makes at scale. Wikibooks has a large free WMI list that includes Chinese EV makers.

### Cited Findings
- `chassi` (npm 2.0.3, 2026-04-29, MIT): offline; WMI → manufacturer/country; model year with all possible years (30-year cycle); check digit only for North American VINs; model "inferred from known VDS patterns", "community-sourced, not official"; 4 stars — [npm](https://registry.npmjs.org/chassi), [GitHub dnnr1/chassi](https://github.com/dnnr1/chassi)
- `nitrovin`: not found on npm (404) — [npm registry](https://registry.npmjs.org/nitrovin)
- `vin-decode` (npm 0.2.0, 2017-08-07, MIT) — abandoned — [npm](https://registry.npmjs.org/vin-decode)
- `vindec` (npm 2.8.0, 2024-10-25, MIT) — [npm](https://registry.npmjs.org/vindec)
- `vin-decoder` (npm 1.3.0, 2023-04-24, ISC) — [npm](https://registry.npmjs.org/vin-decoder)
- `@shaggytools/nhtsa-api-wrapper` (npm 3.0.4, 2023-05-26, MIT): JS wrapper for the vPIC API — [npm](https://registry.npmjs.org/@shaggytools/nhtsa-api-wrapper)
- `python-libvin` (author: work in progress, ~90% model accuracy in informal test); `vininfo` (Python, BSD-3, ~119 stars, WMI + checksum); `php-local-vin-decoder` (small built-in VDS table for popular European models, custom VDS file supported); `opencars/vin-decoder-api` (Go, MIT) — [search summary of GitHub projects](https://awesome.ecosyste.ms/projects/github.com%2Fmmalyszko%2Fphp-local-vin-decoder), [python-libvin](https://github.com/h3/python-libvin), [vininfo](https://awesome.ecosyste.ms/projects/github.com%2Fidlesign%2Fvininfo)
- Wikibooks WMI list: well over 1,000 rows; includes `LC0` BYD (BYD, Denza), `LGX` BYD (BYD, Fangchengbao), `L6T` Geely/Lynk & Co/Zeekr, `HLX` Li Auto, `HJN` Nio/Firefly, `L1N` XPeng, `LGW` Great Wall (GWM, Haval, Ora, Tank, Wey), `LRW` Tesla Shanghai — [Wikibooks WMI](https://en.wikibooks.org/wiki/Vehicle_Identification_Numbers_(VIN_codes)/World_Manufacturer_Identifier_(WMI))
- vPIC also serves WMI lookups (`DecodeWMI`), but has no entry for some EU WMIs (e.g. `TMB` Škoda → 0 results) — [vPIC DecodeWMI](https://vpic.nhtsa.dot.gov/api/vehicles/DecodeWMI/TMB?format=json)
- China standard GB 16735-2019 defines model year as manufacturer-assigned, production cycle up to 24 months, including 1 January of the coded year — [chinesestandard.net GB16735-2019](https://www.chinesestandard.net/PDF-EN/GB16735-2019EN-P09P-H7528H-248371.pdf) (summary via search; full text is paid)
- Outside North America the 10th character is often not a year (EU often `0`/`Z`); Wikipedia text is contradictory on "required worldwide" — [Wikipedia mirror: VIN](https://ipfs.ssi.eecc.de/ipns/en.wikipedia-on-ipfs.org/wiki/Vehicle_identification_number)

### Inferences
- For EU and Chinese VINs, a free tool gives only: maker (from WMI), maybe the year (China: position 10 appears to be used as a real year, as cardog relies on it; EU: unreliable), and plant. Model must come from the customer or a paid/own table.
- A self-built table keyed on WMI + VDS (+ year + plant for China, per cardog's finding) and grown from customer answers ("what car is this?") is the only free path for Chinese EVs.

### Gaps
- No open, licensed dataset mapping EU or Chinese VDS → model found.
- Wikibooks licence not confirmed from the fetched page (Wikibooks normally uses CC BY-SA; not verified here).
- Whether GB 16735 makes position 10 a mandatory year code was not confirmed from the standard text.
- SAE WMI official list is paid (not checked).

## 4. Do vPIC results give engine / chassis codes for Toyota, Lexus, Honda, Hyundai, Kia, Ford, Tesla?

### Takeaway
Yes for Toyota/Lexus: `Series` holds model codes (`ASV50L`, `ASA44L`, `AXVA70L`, `ZVW30L`, `GYL25L`…) and `EngineModel` holds the engine code (`2AR-FE`, `A25A-FKS`, `2GR-FKS`). Honda gives engine code (`K20C2`) but no chassis. Hyundai/Kia give engine family text ("GDI THETA-II") and trim. Ford gives a text engine description. Tesla gives motor description only.

### Cited Findings
- See table in section 1 (Toyota Camry/RAV4/Prius, Lexus RX Series values; Honda `K20C2`; Hyundai "GDI, THETA-II"; Kia "GDI THETA-II"; Ford "2.3L 4V Premium Fuel"; Tesla "Single Motor - Standard") — live tests via [vPIC API](https://vpic.nhtsa.dot.gov/api/)
- Same fields are exposed by corgi as `vehicle.series` and `engine.model` — local test of [@cardog/corgi](https://github.com/cardog-ai/corgi)

### Inferences
- Toyota `Series` codes are full model codes (e.g. `MXUA52` style for newer RAV4 would appear the same way); TecDoc-style chassis wildcards (`ASA4#`, `GRN28#`) can be matched by prefix on the Series value.
- For other makes, map Model + ModelYear + DisplacementL/EngineModel → TecDoc model range (e.g. Civic 2019 + K20C2 → Civic X). This mapping table must be built by us.

### Gaps
- A RAV4 2019+ (`MXAA52`/`AXAH54`) test VIN was not run; the claim that newer Toyotas also fill `Series` is extrapolated from 2019 Camry/Lexus results.
- Hyundai/Kia sometimes put trim text into `Series` in corgi; field placement is not consistent across makes.

## 5. Privacy and terms of use

### Takeaway
vPIC has no key, no sign-up and no stated commercial-use ban; its docs show no terms beyond rate control. In EU law a VIN alone is not personal data, but it becomes personal data for a party that can link it to a person — a bot that stores VIN next to a customer's phone number is such a party. Sending only the VIN (no phone, no name) to NHTSA is low risk; storing it with the order is personal data on our side.

### Cited Findings
- vPIC API page shows no terms of use; it links only to nhtsa.gov "Web Policies & Notices" and "Privacy Policy" — [vPIC API docs](https://vpic.nhtsa.dot.gov/api/)
- NHTSA website-policies page returned HTTP 403 to automated fetch; contents not verified — [nhtsa.gov website policies](https://www.nhtsa.gov/about-nhtsa/website-policies)
- Works of the US federal government are not subject to copyright — [17 U.S.C. § 105](https://www.law.cornell.edu/uscode/text/17/105)
- CJEU C-319/22 (Gesamtverband Autoteile-Handel v Scania, 9 Nov 2023): VIN is not personal data per se, but "where independent operators may reasonably have at their disposal the means enabling them to link a VIN to an identified or identifiable natural person ... that VIN constitutes personal data for them" — [Mondaq](https://www.mondaq.com/germany/data-protection/1402908/cjeu-considers-whether-vehicle-identification-numbers-constitute-personal-data), [VBB](https://vbb.com/insights/cjeu-reiterates-relative-nature-of-what-is-personal-data-in-case-on-access-to-vehicle-spare-part-i)
- Commentators criticise the "indirect personal data" idea — [European Law Blog PDF](https://europeanlawblog.eu/wp-content/uploads/2024/02/240205_Blog-post_Gesamtverband-Autoteile-Handel_FIN.pdf)

### Inferences
- Commercial use of vPIC data (API or standalone DB) appears allowed: US federal data, no key, no terms found. The practical limit is the unpublished rate control; caching decoded VINs in our DB and/or using the standalone DB avoids it.
- Armenia is not in the EU, but the CJEU test is a reasonable guide. Keep the VIN in our DB with the same care as the phone number, and send NHTSA only the bare VIN.

### Gaps
- Exact NHTSA web policy wording (privacy, logging of API queries) not retrieved (403).
- Armenian personal-data law (Law on Protection of Personal Data, 2015) and whether VIN counts there was not researched.
