# Decoding European and Chinese VINs (free / near-free methods), as of Nov 2026

Research scope: VIN structure for Chinese and European makers, what can be decoded for free and how reliably, free sites and open-source tools, LLM decoding risk, and Armenia/Georgia import mix. About 15 search/fetch calls. Several key facts (GB 16735 position-10 rule, BMW type-code tables, vindecoder.eu terms) could NOT be confirmed from primary text; these are flagged in Gaps.

## 1. Chinese VINs: structure, WMIs, position 10, check digit, VDS-to-model mapping

### Takeaway
Chinese VINs follow a North-American-like layout: the check digit (position 9) is compulsory, and in practice position 10 carries the model year (cardog's BYD examples show P=2023, R=2024). Position 11 is the plant. The maker is reliable from the WMI (first 3 characters). The model is NOT reliable from the VDS (positions 4-8) alone: the same descriptor can mean different models at different plants, so a model decode needs descriptor + year + plant matched against a data table that no one publishes for free.

### Cited Findings
- Current standard is GB 16735-2019 (replaces GB 16735-2004), in force since 1 January 2020; its Appendix A (normative) defines the check-digit computation — [chinesestandard.net GB16735-2019](https://www.chinesestandard.net/PDF.aspx/GB16735-2019); [GB16735-2019 EN PDF listing](https://www.chinesestandard.net/PDF-EN/GB16735-2019EN-P09P-H7528H-248371.pdf)
- Check digit (position 9) is "compulsory for vehicles in North America and China, but not so in Europe" — [Wikipedia: Vehicle identification number](https://en.wikipedia.org/wiki/Vehicle_identification_number)
- Wikipedia country table assigns both L and H ranges to China (codes "as of April 2019") — [Wikipedia: VIN](https://en.wikipedia.org/wiki/Vehicle_identification_number); [Wikibooks WMI list](https://en.wikibooks.org/wiki/Vehicle_Identification_Numbers_(VIN_codes)/World_Manufacturer_Identifier_(WMI))
- cardog docs: position 10 = model year (example `P` = 2023; sample `LGXCE4CB1R2065480` has `R` and decodes to a 2024 BYD Yuan Plus, BEV, FWD, 5 seats); position 11 = plant; positions 4-8 = "descriptor" — [cardog: Chinese VINs](https://cardog.app/docs/chinese-vins)
- cardog: the same descriptor can denote different cars at different plants. Example, 2025: descriptor `LC0CE4CB` = Yuan Up at plant 4, Yuan Plus at plant 6. Descriptor + year + plant = their "nano" grain; offline grouping via npm package `@cardog/entities` — [cardog: Chinese VINs](https://cardog.app/docs/chinese-vins)
- cardog decodes Chinese VINs through the same paid per-call endpoint as other VINs (no price on that page); reporting an unrecognized Chinese VIN via `POST /v2/feedback` is free — [cardog: Chinese VINs](https://cardog.app/docs/chinese-vins)
- WMIs per maker (Wikibooks list; partial, community-maintained):
  - BYD: LC0 (BYD, Denza), LGX (BYD, Fangchengbao), LPE (BYD Auto), LA9
  - Geely group: L6T (Geely, Lynk & Co, Zeekr), LB3 (Zhejiang Geely Holding), L10 (Geely Emgrand); HES = smart (Mercedes-Geely JV)
  - Li Auto: LW4 and HLX
  - Chery: LUR (Chery, iCar), LNN (Chery, Omoda, Jaecoo), LVT (Chery, Exeed, Jetour), LVU, LVV; L2C (Chery Jaguar Land Rover); HJR (Chery commercial / Jetour)
  - Changan: LS4, LS5, LS6 (Changan, Deepal, Avatr); LVS (Changan Ford), LVR (Changan Mazda)
  - Great Wall: LGW (GWM, Haval, Ora, Tank, Wey)
  - XPeng: L1N (LMV = G3 built by Haima)
  - NIO: LJ1; HJN (Nio, Firefly)
  - Leapmotor: LFZ
  - Voyah / Dongfeng: LDP (plus many Dongfeng codes: LGA, LGB Dongfeng Nissan, LVH Dongfeng Honda, LHM Dongfeng Renault...)
  - FAW / Hongqi: LFB, LFP; FAW-VW: LFV; FAW Toyota: LFM, LTV
  - Tesla Shanghai: LRW
  - SAIC-VW: LSV (VW, Skoda, Audi); VW Anhui: HVW
  - GAC Toyota: LVG; GAC Honda: LHG; GAC Aion: LNA / HAC; GAC Trumpchi: LMG
  - BMW Brilliance: LBV; Beijing Benz: LE4; SAIC-GM: LSG; SAIC-GM-Wuling: LZW, LK6
  - Others: LNB (BAIC, Arcfox, Xiaomi SU7 built by BAIC), HXM (Xiaomi), LSJ (SAIC MG, Roewe, IM), LUZ (Hozon/Neta), LM8 (Seres/AITO), LPS (Polestar), LYV/LVY (Volvo China)
  — all from [Wikibooks WMI list](https://en.wikibooks.org/wiki/Vehicle_Identification_Numbers_(VIN_codes)/World_Manufacturer_Identifier_(WMI))
- cardog sample WMIs agree on several: LGX/LC0 BYD, L6T Zeekr, L1N XPeng, LS6 Deepal, LNN Chery, LVT Jetour, LGW Haval, LFB Hongqi, LK6 Wuling — [cardog: Chinese VINs](https://cardog.app/docs/chinese-vins)
- 17vin (commercial Chinese VIN platform since 2015) marks results as `exact_match` (OEM EPC data) vs `in_exact_match` (algorithm inference, "cross-validation recommended"); for L/H VINs it adds whether the result is linked to MIIT announcement (工信部公告) data (`实码解析`) or not — [17vin accuracy statement](https://en.17vin.com/faq/official-statement-on-vin-code-decoding-accuracy-for-17vin.html)
- 17vin website results require login; no public free quota stated; pricing via sales contact — [17vin about](https://en.17vin.com/aboutus.html); [17vin China make/model DB](https://en.17vin.com/car_make_model_database/china.html)
- Chinese commercial VIN APIs (e.g. ihuyi) need APIID/APIKEY, contracts and paid quotas; their request includes VIN, engine number and the MIIT announcement number (公告号) — [ihuyi VIN API doc](https://www.ihuyi.com/doc/vehicle-travel/vinveh/api/Submit.html)
- MIIT publishes the 《道路机动车辆生产企业及产品》 announcement in numbered batches (e.g. batch 407 on 11 June); media coverage (MarkLines) is mostly members-only — [MarkLines news](https://www.marklines.com/cn/news/339152)

### Inferences
- For the bot: WMI -> maker (and often brand group) can be done offline from a small table copied from Wikibooks. This is reliable. Some WMIs cover several brands (L6T = Geely/Lynk/Zeekr; LVT = Chery/Exeed/Jetour), so the brand may still be ambiguous.
- Position 10 -> model year is very likely usable for Chinese VINs (cardog examples, and Chinese VINs follow the US-style VIS). Treat as "probable", not guaranteed, until the GB 16735-2019 text is checked.
- Position 9 check digit can be validated for L/H VINs (same algorithm as US). A failed check digit on a Chinese VIN is a strong sign of a typo — useful to ask the customer to re-type.
- VDS -> exact model for BYD/Zeekr/Li Auto: no free public table found. Best free path is to build our own table over time (descriptor + year + plant -> model) from VINs customers send plus confirmed answers; cardog's model shows this is the right grain.
- Li Auto appears with two WMIs (LW4 older, HLX newer). Newer makers are moving to the H range, so the WMI table must be updated.

### Gaps
- Could not read GB 16735-2019 itself (paid PDF). Whether it makes position 10 = model year mandatory is unconfirmed; only cardog examples support it.
- No free public VDS-to-model mapping found for BYD, Zeekr, Li Auto, Xpeng, NIO, Leapmotor, Voyah, Hongqi.
- Whether the MIIT announcement catalogue can be searched free by VIN: not found. Search results showed only batch news; no free VIN-query site on miit.gov.cn was confirmed.
- No WMI found for Zeekr separate from L6T; Leapmotor (LFZ) and Voyah (LDP) codes come from one community source only.

## 2. European VINs: model year at position 10, VW/Audi, BMW, Mercedes decoding rules and open tables

### Takeaway
European (ISO 3779) VINs have no compulsory check digit and no compulsory model year. VW Group usually puts the model year in position 10 and the model code in positions 7-8 (e.g. 1K, 3C, AU, CD), but EU-market VW VINs often have "ZZZ" in positions 4-6. BMW EU VINs may have "0" in position 10. Mercedes position-10 practice for EU cars is not confirmed. Free model-code tables exist only as scattered enthusiast pages; no maintained open dataset for EU VDS codes was found.

### Cited Findings
- "Outside of North America the 10th digit is usually 0." EU layout: makers >500 vehicles/year use WMI+VDS+VIS; small makers use "9" in position 3 — [Wikipedia: VIN](https://en.wikipedia.org/wiki/Vehicle_identification_number)
- Check digit compulsory in North America and China, "but not so in Europe"; VW used a control digit 2009-2015 for selected models, "not in all brand-models" (Audi A1 example); VW "started to encode bigger chunks of information during 1995–1997" — [Wikipedia: VIN](https://en.wikipedia.org/wiki/Vehicle_identification_number)
- VW: position 10 is generally the model year; for VW the model year runs 1 August to 31 July; EU VW Group VINs often show `ZZZ` in positions 4-6 — [youcanic VW VIN decoder](https://www.youcanic.com/vw-vin-decoder/); [mvwautotechniek chassis number](https://www.mvwautotechniek.nl/en/chassis-number)
- VW positions 7-8 = model code: 1K = Golf/Jetta 5-6; 3C = Passat B6/B7 (some lists add B8/CC); Golf 7 = AU; Golf 8 = CD; Passat 5 = 3B — [youcanic VW VIN decoder](https://www.youcanic.com/vw-vin-decoder/); [Heritage Parts Centre: watercooled VW chassis numbers](https://www.heritagepartscentre.com/uk/blog/how-to-read-watercooled-vw-chassis-numbers.html); [clubvw.org.au VW VIN codes](https://clubvw.org.au/vwvin) — sources disagree on some Golf/Jetta/Passat details
- BMW: some Euro-spec BMWs use `0` in position 10 instead of a year letter; for EU cars use the factory build date — [bmwblog VIN article](https://www.bmwblog.com/?p=516016)
- BMW has not published a complete public master list of VDS codes; sources disagree on what positions 4-6 mean; RealOEM suggested for series/body/engine codes — [bmwblog](https://www.bmwblog.com/?p=516016); [forcar.org BMW](https://forcar.org/vin-decoder/bmw/); [vincheckpro BMW guide](https://www.vincheckpro.com/blog/vin-lookup-decoder/bmw-vin-decoder-guide-warranty-specs-factory-codes)
- Mercedes (Wikibooks, North-America chart, 1981+): position 4 = series, 5 = body (F sedan, H wagon, J coupe), 6-7 = model within series (e.g. W205 "WF" + "8D" = C300 sedan 2019-2021), 8 = restraints, 9 = check digit, 10 = model year, 11 = plant (A-D Sindelfingen). Page states it does NOT apply to non-North-American market cars — [Wikibooks Mercedes-Benz VIN codes](https://en.wikibooks.org/wiki/Vehicle_Identification_Numbers_(VIN_codes)/Mercedes-Benz/VIN_Codes)
- A forum thread concluded Mercedes model year "has nothing to do with VIN coding" for EU cars (anecdotal) — [mbworld forum](https://mbworld.org/forums/m-class-w166/477359-vin-question.html)
- European WMIs (Wikibooks): VW WVW/WVG/WV1/WV2; Audi WAU/WA1/WUA/TRU; BMW WBA/WBS/WBX/WBY; Mercedes WDB/WDD/WDC/W1K/W1N/W1V; Opel W0L/W0V; Renault VF1; Peugeot VF3; Citroen VF7; Skoda TMB; SEAT/Cupra VSS; Porsche WP0/WP1; Volvo YV1 — [Wikibooks WMI list](https://en.wikibooks.org/wiki/Vehicle_Identification_Numbers_(VIN_codes)/World_Manufacturer_Identifier_(WMI))
- Wikibooks BMW VIN page URL `/BMW/VIN_Codes` returned 404 (page moved or removed) — [Wikibooks (404)](https://en.wikibooks.org/wiki/Vehicle_Identification_Numbers_(VIN_codes)/BMW/VIN_Codes)
- Open-source projects:
  - `@cardog/corgi` (MIT): offline Node/browser/Workers decoder, a trimmed NHTSA vPIC SQLite — US-data based — [corgi README](https://unpkg.com/@cardog/corgi@2.0.4/README.md); [cardog: DB from 1.5GB to small](https://cardogio.substack.com/p/database-optimization-corgi)
  - `php-local-vin-decoder`: offline PHP 8, returns brand, model, year, country incl. Europe; VDS model table partial and replaceable — [ecosyste.ms entry](https://awesome.ecosyste.ms/projects/github.com%2Fmmalyszko%2Fphp-local-vin-decoder)
  - `chassi` (MIT) offline VIN splitter — [ecosyste.ms entry](https://awesome.ecosyste.ms/projects/github.com%2Fdnnr1%2Fchassi)
  - `python-libvin`: author reports ~90% model-lookup accuracy in an informal test, work in progress — [github h3/python-libvin](https://github.com/h3/python-libvin)
  - `vin-decoder-dart` (ISO 3779/3780 validation and WMI/VDS/VIS split) — [ecosyste.ms entry](https://awesome.ecosyste.ms/projects/github.com%2Fadaptant-labs%2Fvin-decoder-dart)
  - No project with a verified Chinese WMI/VDS table or a full EU VDS database was found.

### Inferences
- Safe free rules for EU VINs: WMI -> maker; for VW/Audi/Skoda/SEAT, positions 7-8 -> model family (small hand table) and position 10 -> model year (VW model year, Aug-Jul). For BMW and Mercedes EU VINs, do not trust position 10 as a year.
- For BMW and Mercedes, the practical free path is the parts-catalog style lookup (last 7 characters on RealOEM-type sites) rather than VDS rules. Automated use of those sites was not checked.
- The US NHTSA vPIC database (and corgi, built on it) only covers US-market VINs well; on EU-spec VINs it can give wrong years (one unverified claim: vPIC returned 1983 for a 2013 Audi — [search summary, carwhere/vindecoder pages](https://www.carwhere.com/european-vin-decoder)).

### Gaps
- No primary list of which EU makers encode model year at position 10, and since when (beyond VW/Audi). Renault, PSA, Opel practice not verified.
- No BMW type-code table (positions 4-7, e.g. "VS71") found from a citable public source. The task's example could not be checked.
- Mercedes EU position 10 practice and the link from VIN to the 205.042-style model code: not confirmed from a primary source.

## 3. Free websites/APIs for EU/China VINs: what is free, limits, automated use

### Takeaway
There is no truly free, automation-friendly EU/China VIN decoder. Free web tools are teasers: vindecoder.eu (now Vincario) gives 3 free reports per month; 17vin needs login and contracts; cardog is pay-per-call. The free open-source tools are US-data based.

### Cited Findings
- In 2026 VINDecoder.eu became Vincario (B2B focus); individuals get 3 free vehicle reports per month, no card — [Vincario blog: API pricing 2026](https://vincario.com/blog/?p=698); [Vincario: what is Vincario](https://vincario.com/blog/?p=1076)
- Vincario API billed per successful request; monthly lookup limits by plan; a third-party post says rate limit 60 VINs/min — [Vincario API docs](https://vincario.com/api-docs/); [Vincario pricing](https://vincario.com/pricing/); [apis.io Vincario](https://apis.io/apis/vincario/vincario-decode-api/)
- Vincario API spec points to https://vindecoder.eu/terms as its ToS — [apis.io Vincario](https://apis.io/apis/vincario/vincario-decode-api/)
- 17vin: results need login; pricing by sales contact; has an API — [17vin about](https://en.17vin.com/aboutus.html); [17vin accuracy statement](https://en.17vin.com/faq/official-statement-on-vin-code-decoding-accuracy-for-17vin.html)
- cardog: same paid per-call endpoint for Chinese VINs; OpenAPI at api.cardog.app/v2/openapi.json — [cardog: Chinese VINs](https://cardog.app/docs/chinese-vins)
- carwhere.com offers per-maker "European VIN decoder" pages (VW, Audi) — [carwhere European VIN decoder](https://www.carwhere.com/european-vin-decoder)

### Inferences
- For a Telegram bot: scraping vindecoder.eu, 17vin or carwhere is not a sound plan (login walls, small quotas, terms not checked). Free use is fine only for manual checks by Jora.

### Gaps
- Not checked: carVertical free part, Autodoc VIN search, exist.ru / emex VIN search (these are parts-catalog lookups, often backed by Laximo/OEM EPC) — what they return free and their terms on automated use.
- vindecoder.eu/terms text not read; automated-use clause unknown.
- 17vin free quota (if any) unknown.

## 4. Can an LLM (Claude) decode a VIN from its own knowledge?

### Takeaway
No benchmark of LLM VIN-decoding accuracy was found. The evidence that exists points the same way: VIN decoding is a lookup task, and tools (ChatGPT's own VIN app) use a database (NHTSA vPIC), not the model's memory. Deterministic checks (check digit, position-10 code validity) should run in code; the LLM should only explain results.

### Cited Findings
- ChatGPT's "Decode a vehicle VIN" app uses the NHTSA vPIC database to get year, make, model — i.e. a tool lookup, not model memory — [ChatGPT VIN app listing](https://chatgpt.com/plugins/plugin_asdk_app_6ab503886eac81918c06b0bb1bb1f74c)
- Example of LLM factual error on vehicle years: GPT-3.5 stated Dodge Nitro production as 2007-2012, then corrected to 2006-2011 — [arXiv 2511.11087](https://arxiv.org/pdf/2511.11087)
- NHTSA decoder flags invalid position-10 year codes (I, O, Q, U, Z, 0) deterministically — [NHTSA vPIC](https://vpic.nhtsa.dot.gov/api/)
- Hallucination is described as statistically inevitable for likelihood-trained generative models — [Wikiwand: AI hallucination](https://www.wikiwand.com/en/articles/AI_hallucination)

### Inferences
- An LLM can reliably do the rule parts (split WMI/VDS/VIS, read position 10 year table, know common WMIs like WVW, WBA, LRW). It is risky for VDS -> exact model, especially for Chinese makers where the same descriptor maps to different models by plant (cardog example), and for 2023-2026 models after training data.
- Recommended pattern: code does WMI + year + check digit; the LLM may suggest a model only as a guess shown to the customer for confirmation ("Is this a BYD Yuan Plus 2024?"), never as a fact used to pick parts silently.

### Gaps
- No published accuracy figures for LLM VIN decoding.

## 5. Armenia / Georgia import mix

### Takeaway
Armenia's EV imports are large and growing, mostly Chinese, with the UAE, US and China named as main EV source countries. Older 2022 trade data show cars coming from the UAE, Georgia, the US, Germany and Japan. No 2025-2026 breakdown by origin or by "US salvage" share was found.

### Cited Findings
- 2025 (to 19 Nov): ~19,000 EVs imported, incl. 16,381 cars; first 9 months of 2025 ~12,000 EVs vs ~9,000 in all of 2024 — [Armenpress](https://armenpress.am/en/article/1232286/amp); [PanArmenian](https://panarmenian.net/m/eng/news/327179/)
- Main EV supplier countries: UAE, US, China; Chinese EV share "steadily increasing" (no percentage) — [Armenpress](https://armenpress.am/en/article/1201933)
- 2024 duty-free EV quota 7,400 (exhausted by 1 Oct, +600 later); 2025 quota 8,000; buyers choose "predominantly Chinese electric vehicles"; past US imports often did not match descriptions — [JAMnews, 6 Jan 2025](https://jam-news.net/rise-of-electric-cars-in-armenia-whats-driving-their-popularity/)
- EV VAT exemption extended to 31 Dec 2026 — [ARKA](https://arkatelecom.am/en/news/telecom/armenia-extends-vat-exemption-for-electric-vehicles-for-another-year/)
- ~35% of EVs imported by official representatives in 2025 went through E-auto (ARCFOX brand, BAIC — WMI LNB) — [Armenpress ARCFOX](https://armenpress.am/en/article/1261386/amp)
- 2022 Armenian car imports by value: UAE $149M, Georgia $135M, US $129M, Germany $92.3M, Japan $52.8M — [OEC Armenia cars](https://www.oec.world/en/profile/bilateral-product/cars/reporter/arm)
- 2022 car imports from the US rose ~7x; ~a quarter of imported cars were re-exported, mainly to Russia — [tvyal analysis](https://tvyal.pages.dev/analysis/en/2024/2024-01-19/)
- Georgia: USA is traditionally the main source (6,675 cars, $84.5M in Jan 2025); Georgian data do not measure brand share or final use — [autobridge.ge reports](https://data.autobridge.ge/en/reports/where-cars-come-from); [IDFI](https://idfi.ge/en/to-central-asia-or-russia-record-growth-in-car-re-exports)
- UN COMTRADE via Trading Economics: Armenia vehicle imports from China 2025 show inconsistent numbers ($279.5M headline vs $1.79B table) — [Trading Economics](https://tradingeconomics.com/armenia/imports/china/vehicles-not-railway-tramway)

### Inferences
- The VIN mix the bot will see: many L/H (China) VINs on recent EVs; many US-spec VINs (1/4/5 prefixes, decodable free via NHTSA vPIC) on used cars via the US/Georgia route; EU-spec VINs (W/V/T/Z prefixes) on cars from Germany/Europe. EU and China VINs are where free decoding is weakest.

### Gaps
- No 2025-2026 share of US salvage-auction cars (Copart/IAAI) in Armenia found.
- No Chinese share (%) of Armenian EV imports, and no brand/model breakdown (BYD, Zeekr, Li Auto...) found. Armenia's State Revenue Committee / Statistical Committee data were not reached.
