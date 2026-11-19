# Paid general-purpose VIN decoder APIs: prices and coverage (US / EU / China)

Research date: 2026-11-19. Prices are USD unless marked. "Confirmed" means read on the provider's own pricing page or document on that date. Anything else is marked "UNCONFIRMED".

## Summary comparison table

| Provider | Model | Cost at 100 / 500 / 2,000 decodes per month | Free trial | US | EU | China (domestic EVs) | Japan | Main fields | Format / auth | Payment | Caching / reuse terms |
|---|---|---|---|---|---|---|---|---|---|---|---|
| **Vincario** (vindecoder.eu, Czech) | Monthly subscription, 1-month minimum | **$49 / $149 / ~$498** (1,000 plan $249 + overage at same rate; 5,000 plan is $1,099). Confirmed. | 3 free lookups per month (pricing page); a blog post says 20 free API lookups to test | Yes | Yes (main strength) | Yes, per-brand pages for BYD, Zeekr, Geely, NIO, Xiaomi, DFSK | Not stated | make, model, model year, body, series, drive, fuel, engine code, power kW, gears, dimensions, weights, plant | JSON or XML | Card through Adyen, or wire transfer | Terms allow resale and commercial use of Vehicle Data. Czech law. "GDPR/CPRA Compliant" claim. |
| **Cardog** (Canada) | Credit plans; VIN decode = 2 credits | **~$10 / $30 / $100** (Free 50 credits + $10 pack; Starter; Pro). Annual billing 25% lower. Confirmed. | 50 free credits per month (~25 decodes) | Yes | Not stated | Yes, documented samples: BYD Seal, Sea Lion 07, Dolphin, Yuan Plus, Tang L, Zeekr 001, XPeng G6, Deepal S07, Chery Tiggo 7, Jetour X50, Haval Jolion Pro, Hongqi E-HS9, Wuling MINIEV | Mentions a Japanese chassis-number lookup | year, make, model, body style, fuel type, electrification level, seats, drive; no engine/battery/trim documented | JSON, `x-api-key` header, OpenAPI spec | Payment processor (card); details not stated | No bulk resale or competing data product. Separate API Platform Terms not read. |
| **CarsXE** (US) | Credit plans (new pricing from 2026-11-01). International VIN = 5 credits, Specs = 2 credits | International VIN: **$69 / ~$159 / ~$549**. US Specs: **$69 / $69 / ~$249**. Confirmed (overage "about" 6c/5c per credit). | One-time 50 credits (personal email) or 100 (company email) | Yes (full specs) | Yes, but international decoder returns only make, model, year, body, fuel, engine manufacturer, dimensions | Not stated | Not stated | US: full specs incl. engine, trim. Non-US: reduced set | JSON, `key` query parameter | Not stated | Terms page is placeholder text (Lorem ipsum) |
| **Auto.dev** (Drivly Inc., US) | Free tier + paid plans with per-call fees | **$0 / $0 / ~$304** (Free 1,000 calls; Growth $299 + $0.0025 per call). Confirmed. | Free plan 1,000 calls per month; $1 7-day trial of paid plans | Yes | **No full decode**: VINs not starting with 1-5 return HTTP 207 "market_not_covered" (partial data from public decoders, not billed) | No (same 207 rule) | No | make, model, trim, style, body, engine string (e.g. "5.3L V8"), fuel, drive, transmission, year | JSON, Bearer token, bulk endpoint | Stripe only | Internal business use only; "may not create derivative databases"; must stop using data after termination |
| **MarketCheck** (US) | Plan + per-call data fees | **Likely $0 / $0 / ~$302** (Free 500 calls; Basic $299 + $0.0015 per basic decode). NeoVIN decoder $0.08 per call. Whether the Free tier includes VIN decode: UNCONFIRMED. | Free 500 calls per month | Yes | No (US/Canada focus) | No | No | Basic: year, make, model, trim, equipment. NeoVIN: options, installed equipment | JSON | Not checked | A secondary search summary said caching substantial data is prohibited: UNCONFIRMED |
| **CarAPI.app** (US) | Annual plans | **$199 per year (~$16.58 per month) for up to 1,500 calls per day**. VIN decode on Base/Plus is contradictory on the page. Premium $299 per year. | "Get started free" link; no free plan described | Yes, US-sold vehicles only | No | No | No | YMM, trims, specs 1990-2027 | JSON | Stripe Checkout | **Caching explicitly encouraged** |
| **Vehicle Databases** (US) | Credits: testing packs, monthly, yearly, pay-as-you-go. Has a separate "Europe VIN Decode" API | **~$50 (one-time 200-credit test pack) / $100 (Starter 500 credits) / ~$324-360** (Basic $180 + overage, or Standard $360 for 3,000 credits). From an undated pricing PDF; credits per call not stated: UNCONFIRMED | Test packs: $50 = 200 credits, $100 = 450 credits | Yes | Yes ("Europe VIN Decode" API listed) | Not stated | Not stated | Not checked | Not checked | Not checked | Not checked |
| **VinAudit** (US) | Self-service plan | **$110 / $150 / $300** ($100 per month + $0.10 per query). Page does not tie $0.10 to the VIN decoder specifically: UNCONFIRMED | Trial up to 100 queries | Yes | Not stated (US/Canada datasets) | No evidence | No evidence | Specs by VIN or YMMT | Not checked | Not stated | Not checked |
| **17vin** (Hangzhou, China) | Prepaid balance, price per interface, quote only | **Unknown**. Billed only on success; same VIN repeated within 3 months is billed once. | Test credit when API is opened by staff | Some brands (Ford, GM, Chrysler EPC) | German/French brands via EPC | **Best Chinese coverage found**: BYD, Changan, Chery, Jetour, Exeed, Great Wall/Haval/ORA/WEY, Li Auto (理想), XPeng, NIO, AITO (问界), Xiaomi, Leapmotor, GAC Aion, Voyah, Roewe, Wuling | Toyota, Honda, Nissan, Mazda, Subaru, Mitsubishi EPC | Brand, model, engine, year, configuration; for some brands OE configuration and OE parts (EPC) | API docs in Chinese only | Not stated; contact by phone/WeChat | Not stated |
| **DataOne Software** (US) | Quote only | Unknown. Vendr estimate: $2,507-$9,800 per year, median $9,000 (buyer data, not list price) | Trial mentioned historically | Yes | No evidence | No | No | Deep US specs | Not checked | Not checked | Not checked |
| **J.D. Power ChromeData** | Enterprise quote | Not researched in detail; no public price found | - | Yes | - | - | - | - | - | - | - |
| **CarMD** | Not found | No public VIN-decode price found | - | Yes | - | - | - | - | - | - | - |
| **Juhe (聚合数据) / Aliyun market VIN APIs** | CNY prepaid | Not found | - | - | - | Probably yes (domestic) | - | - | - | Not confirmed | - |

## Which providers decode Chinese domestic-market EVs (BYD Song Plus, Zeekr 001, Li Auto L7) into model and year?

### Takeaway
Three paid sources show real Chinese-EV coverage: 17vin (widest list, includes Li Auto, AITO, XPeng, NIO, but Chinese-only and quote-only), Vincario (per-brand pages for BYD, Zeekr, Geely, NIO, Xiaomi; returns engine codes), and Cardog (documented real samples for BYD, Zeekr 001, XPeng, Deepal, Chery, Jetour, Haval, Hongqi, Wuling). US-centric APIs (Auto.dev, MarketCheck, CarAPI, VinAudit, DataOne) do not decode them; CarsXE's international decoder gives only make/model/year. No source confirmed Li Auto L7 specifically except 17vin's brand list.

### Cited Findings
- Vincario has a Zeekr decoder page covering models 001, 007, 009 and X; its sample decodes a 2023 Zeekr X with 315 kW, electric fuel, engine (motor) codes TZ180XSB01 and TZ220XSA02, manufacturer Zhejiang Geely Automobile Co Ltd, Ningbo — [Vincario Zeekr](https://vincario.com/vin-decoder/zeekr/)
- Vincario also has brand pages for BYD, Geely, NIO, DFSK and Xiaomi — [Vincario BYD](https://vincario.com/vin-decoder/byd/), [Vincario Geely](https://vincario.com/vin-decoder/geely/), [Vincario NIO](https://vincario.com/vin-decoder/nio/), [vindecoder.eu Xiaomi](https://vindecoder.eu/xiaomi)
- Cardog says Chinese-built vehicles "decode through the same endpoint as every other VIN"; documented sample VINs include BYD Seal, Sea Lion 07, Dolphin, Yuan Plus, Tang L, Zeekr 001, XPeng G6, Deepal S07, Chery Tiggo 7, Jetour X50, Haval Jolion Pro, Hongqi E-HS9, LDV MIFA 9, Wuling Hongguang MINIEV; sample `LGXCE4CB1R2065480` returns a 2024 BYD Yuan Plus, BEV, 5 seats, FWD — [Cardog Chinese VINs](https://cardog.app/docs/chinese-vins)
- Cardog notes WMI plus descriptor alone does not identify a Chinese model; model year, plant code and descriptor must be read together — [Cardog Chinese VINs](https://cardog.app/docs/chinese-vins)
- Cardog fields: year, make, model, body style, fuel type, electrification level, seats, drive type; engine, battery and trim fields are not documented — [Cardog Chinese VINs](https://cardog.app/docs/chinese-vins)
- 17vin (Chinese site) lists EPC brands including 比亚迪 (BYD), 长安, 五菱, 小米, 广汽埃安, 零跑, 哪吒, 岚图, 长城/哈弗/欧拉/WEY, 奇瑞/捷途/星途, 理想 (Li Auto), 小鹏, 蔚来, 问界 and other Huawei HIMA brands — [17vin.com homepage](https://www.17vin.com)
- 17vin says it combines VIN decoding with OEM EPC configuration data; most decoders in the industry only reach "series" level, but for some brands (e.g. Mercedes, BMW) 17vin returns OEM configuration — [17vin.com homepage](https://www.17vin.com)
- 17vin English site lists BYD, Changan, Great Wall, Haval, Roewe, Wuling, Jetour, Exeed, WEY, ORA, Xiaomi, Maxus; Zeekr, Li Auto and Geely do not appear in that English list — [en.17vin.com](https://en.17vin.com/)
- CarsXE: non-US VINs fall back to the international decoder, which returns a smaller set "mainly make, model, and year" — [CarsXE products docs](https://docs.carsxe.com/docs/products)
- Auto.dev: VINs whose first character is not 1-5 (built outside North America) return 207 `market_not_covered`, filled from public decoders, not billed — [Auto.dev VIN decode docs](https://docs.auto.dev/v2/products/vin-decode)

### Inferences
- For our customers, a Chinese EV VIN probably needs Vincario or Cardog as the first try, with 17vin as the deepest option if a Chinese contract is possible.
- Zeekr and Geely may be weak at 17vin (missing from the hot EPC list); Li Auto may be weak at Cardog and Vincario (not in their documented lists). A real test with 10-20 VINs per provider is needed before choosing.
- Chinese domestic-market cars (JDM-style "grey" imports from China) may differ from export versions; vendors' samples do not say if they are domestic or export cars.

### Gaps
- No provider page confirmed BYD Song Plus or Li Auto L7 by name (except 17vin listing Li Auto as a brand).
- No independent accuracy test of Chinese EV decoding found; all claims are vendor marketing.
- Juhe (聚合数据) and Aliyun market VIN API pages and prices were not found by search (one fetched Juhe URL was an unrelated API). Whether foreigners can pay is unknown. Chinese platforms usually require real-name verification (the Juhe general flow mentions 实名认证) — [Juhe API page](https://www.juhe.cn/docs/api/id/617).

## Which providers decode European VINs into model + engine reliably?

### Takeaway
Vincario is the strongest documented EU option (Czech company, "extended support for European and North American vehicles", engine code + power + fuel). Vehicle Databases sells a separate "Europe VIN Decode" API. CarsXE's international decoder covers EU but returns little engine data. Auto.dev, MarketCheck, CarAPI, VinAudit and DataOne are US/North-America focused.

### Cited Findings
- Vincario claims global coverage with extended support for European and North American vehicles; output has ~50 fields incl. model year, body, series, drive, fuel type, gears, engine type, CO2, dimensions, weights; JSON or XML; no color/equipment — [vindecoder.eu API](https://vindecoder.eu/api/)
- Vincario sample output includes engine code and power in kW — [Vincario Zeekr](https://vincario.com/vin-decoder/zeekr/)
- CarsXE international decoder fields: make, model, year, product type, body, manufacturer, plant country, engine_manufacturer, fuel_type, gears, dimensions; "International VIN coverage varies by manufacturer, market, and model year"; no displacement or trim documented; example WF0MXXGBWM8R43240 = Ford Galaxy 2008 — [CarsXE international VIN decoder](https://docs.carsxe.com/docs/products/international-vin-decoder)
- Vehicle Databases lists "Europe VIN Decode", "UK Registration Decode" and "Premium Plus VIN Decode" among its APIs — [Vehicle Databases pricing PDF](https://www.vehicledatabases.com/pricing)
- Auto.dev returns 207 for non-North-American VINs — [Auto.dev docs](https://docs.auto.dev/v2/products/vin-decode)
- CarAPI covers vehicles sold in the United States only — [CarAPI pricing](https://carapi.app/pricing)

### Inferences
- European VINs often do not encode model year (position 10 is optional in EU). Any EU result needs a check of the year field; Vincario's "trained on official OEM vehicle data" claim suggests it uses manufacturer data beyond the VIN pattern.

### Gaps
- No independent accuracy benchmark for EU engine decoding found.
- Vehicle Databases Europe VIN Decode fields and credit cost per call were not found.

## Exact current prices; cost at 100, 500, 2,000 decodes per month

### Takeaway
For low volume, the cheapest paid options with Chinese/EU coverage are Cardog (~$10-30 per month for 100-500 decodes) and Vincario ($49 for 100, $149 for 500). At 2,000 per month: Cardog ~$100, Vincario ~$498, CarsXE international ~$549. US-only decoders are almost free (Auto.dev free 1,000 per month; MarketCheck $0.0015 per call) but do not cover EU/China.

### Cited Findings
- **Vincario (USD, pricing page slider, confirmed 2026-11-19):** 100 lookups $49 per month ($0.49 each); 500 $149 ($0.30); 1,000 $249 ($0.25); 5,000 $1,099 ($0.22); 10k+ custom. Rate limit 60 lookups per minute. Monthly only, no annual billing. Minimum contract 1 month. Over the limit: pause, or "Always Active" billing at the same per-lookup price, or upgrade. Invalid or unrecognized VINs not charged. 3 free lookups per month, no card — [Vincario pricing](https://vincario.com/pricing/)
- Vincario blog gives the same tiers in EUR: €0.49 / €0.298 / €0.249 / €0.22 per lookup, and "20 free VIN lookups to test the API" — [Vincario blog: VIN Decoder API Pricing in 2026](https://vincario.com/blog/?p=698). Note: the live page shows USD with a currency selector; the blog shows EUR. Free-lookup count also differs (3 per month vs 20).
- **Cardog (confirmed):** Free $0, 50 credits per month (~25 decodes), stops at limit; Starter $30 ($23 annual) 1,000 credits, overage $0.05 per credit; Pro $100 ($75 annual) 5,000 credits, overage $0.04; Business $500 ($375) 25,000 credits, overage $0.03. VIN decode = 2 credits. Credit packs on every plan incl. Free: 250 credits $10, 750 $25, 3,500 $100, valid 12 months — [Cardog pricing](https://cardog.app/pricing)
- **CarsXE (confirmed; new credit pricing for new customers from 2026-11-01):** Starter $69 per month (1,000 credits) or $690 per year; Pro $299 per month (5,000 credits) or $2,990 per year. Overage about $0.06 per credit (Starter), $0.05 (Pro), sold in 100s, valid 12 months. Specs = 2 credits, International VIN = 5 credits. Failed lookups and no-data errors use no credits. Sandbox: one-time 50 credits (personal email) or 100 (other domain) — [CarsXE pricing](https://carsxe.com/pricing)
- **Auto.dev (confirmed):** Free $0, 1,000 calls per month cap (Global VIN Decode, Listings, Photos), 5 req/s; Growth $299 per month ($249 annual) + $0.0025 per VIN decode; Scale $599 ($499 annual) + $0.0015; Specifications $0.0015 / $0.001; OEM Build Data $0.10 / $0.08; 207 partial answers not billed; $1 7-day trial — [Auto.dev pricing](https://www.auto.dev/pricing). A search snippet mentioned a "$0.004 Starter" rate, which does not appear on the current page.
- **MarketCheck (confirmed):** Free $0, 500 calls per month; Basic $299 per month + data fees, 5,000 calls; Standard $749 + data fees, unlimited calls; Basic VIN decoder $0.0015 per call; NeoVIN decoder $0.08; Enhanced VIN decoder (EpiAnalytics) $0.08 — [MarketCheck pricing](https://www.marketcheck.com/apis/pricing)
- **CarAPI (confirmed, but table and plan cards conflict on VIN decode for Base/Plus):** Base $199 per year (1,500 calls per day), Plus $249 (3,000 per day), Premium $299 (6,000 per day); soft rate limit option $0.001 per extra call — [CarAPI pricing](https://carapi.app/pricing)
- **Vehicle Databases (from pricing PDF linked at /pricing, undated):** Testing packs $50 = 200 credits, $100 = 450 credits (one-time); monthly Starter $100 (500 credits, up to 3 APIs, overage $0.24), Basic $180 (1,200, overage $0.18), Standard $360 (3,000, overage $0.15), Premium $500 (5,000), Premium Plus $800 (10,000), Enterprise $2,500 (50,000); yearly plans up to 30% cheaper; pay-as-you-go from $0.25 per credit (500 credits) to $0.10 (50,000) — [Vehicle Databases pricing PDF](https://www.vehicledatabases.com/pricing)
- **VinAudit:** Trial free up to 100 queries; Self-Service $100 per month + $0.10 per query (qualifying developers and early-stage startups); Enterprise custom. Page does not tie the price to the VIN decoder specifically — [VinAudit Data pricing](https://data.vinaudit.com/pricing)
- **17vin:** billed per successful query only; repeat query for the same VIN within 3 months is billed once; price differs per interface, "ask customer service"; API opened manually with test credit — [17vin.com homepage](https://www.17vin.com)
- **DataOne:** quote based — [DataOne FAQ](https://www.dataonesoftware.com/faqs); Vendr buyer-data estimate $2,507-$9,800 per year, median $9,000 — [Vendr](https://vendr.com/marketplace/vehicle-data-and-vin-decoding)

### Cost per month at 100 / 500 / 2,000 decodes (derived from the prices above)

| Provider | 100 | 500 | 2,000 | Note |
|---|---|---|---|---|
| Cardog | ~$10 (free 50 credits + $10 pack of 250 credits) or $30 Starter | $30 (Starter, 1,000 credits) | $100 (Pro, 5,000 credits) | Annual: $23 / $75 |
| Vincario | $49 | $149 | ~$498 (1,000 plan twice via "Always Active") or $1,099 (5,000 plan) | No 2,000 tier on slider |
| CarsXE International (5 credits) | $69 | ~$159 ($69 + 1,500 × ~$0.06) or $299 Pro | ~$549 ($299 + 5,000 × ~$0.05) | Overage rate "about" |
| CarsXE US Specs (2 credits) | $69 | $69 | ~$249 ($69 + 3,000 × ~$0.06) | US only full data |
| Auto.dev | $0 | $0 | ~$304 ($299 + 2,000 × $0.0025) | North America only |
| MarketCheck basic | $0 if free tier includes decoder (unconfirmed) | same | ~$302 | US/Canada |
| CarAPI | ~$16.58 (annual $199) | same | same | US only; VIN on Base unclear |
| Vehicle Databases | $50 one-time test pack | $100 Starter | ~$324-$360 | Undated PDF; credits per call unknown |
| VinAudit | $110 | $150 | $300 | Price-to-product link unconfirmed |
| 17vin, DataOne, ChromeData, CarMD, Juhe/Aliyun | quote / not found | | | |

### Inferences
- Because we cache each VIN, repeat lookups cost nothing; real paid volume is "new VINs per month", not "messages".
- A mixed setup is cheap: Auto.dev free tier (or NHTSA) for VINs starting with 1-5 (US/Canada/Mexico), and Cardog or Vincario for the rest.

### Gaps
- Vincario price for exactly 2,000 lookups is not a slider step; the ~$498 figure assumes "Always Active" overage at $0.249.
- Vehicle Databases PDF is undated; current validity unconfirmed.
- No public prices for 17vin, DataOne, ChromeData, CarMD, Juhe, Aliyun VIN APIs, Autocode/Avtoteka.

## Do any return a TecDoc KType or a parts-catalog vehicle id?

### Takeaway
None of the fetched general VIN decoder pages mention TecDoc KType. 17vin is the only one tied to OEM EPC parts data (VIN-to-parts). Vincario sells a separate "OEM VIN Lookup" (custom price).

### Cited Findings
- 17vin combines VIN decoding with OEM EPC configuration data and offers VIN-to-parts lookup — [17vin.com homepage](https://www.17vin.com)
- Vincario pricing lists "API OEM VIN Lookup" and "OEM Service History" as separate sliders; the blog says OEM VIN Lookup is custom priced — [Vincario pricing](https://vincario.com/pricing/), [Vincario blog](https://vincario.com/blog/?p=698)
- Auto.dev sells "OEM Build Data" at $0.10 / $0.08 per call — [Auto.dev pricing](https://www.auto.dev/pricing)
- Cardog returns its own reference ids (`refs`, `nano`, `squish` grouping keys), not TecDoc ids — [Cardog Chinese VINs](https://cardog.app/docs/chinese-vins)

### Gaps
- KType support not found for any provider here (parts catalogs are researched separately).

## Is caching results allowed? Data privacy (VIN storage, GDPR); payment from Armenia; Node.js ease of use

### Takeaway
CarAPI explicitly encourages caching. Vincario's terms allow resale and commercial use of the data, so storing per-VIN results is clearly allowed. Auto.dev limits use to internal business purposes, bans derivative databases, and requires stopping use after termination. Cardog bans bulk resale and competing data products (API-specific terms not read). All found APIs are plain REST + JSON with an API key, easy from Node.js. Card payment (Adyen, Stripe) is the common method; no provider mentioned crypto or PayPal.

### Cited Findings
- CarAPI: "We advise you to cache data as you request it from CarAPI" — [CarAPI pricing](https://carapi.app/pricing)
- Vincario terms: "You are allowed to resell or make any commercial use of the Vehicle Data"; governed by Czech law; payment through providers "such as Adyen or Wire transfer", by credit card or other means — [Vincario terms](https://vincario.com/terms-and-conditions/)
- Vincario pricing page marks "GDPR/CPRA Compliant" — [Vincario pricing](https://vincario.com/pricing/)
- Auto.dev terms: "limited, non-exclusive license to use Automotive Data solely for your internal business purposes"; "You may not create derivative databases or competing data products"; no resale; after termination "You must cease using our Automotive Data"; payments only through Stripe — [Auto.dev terms](https://www.auto.dev/terms)
- Auto.dev privacy policy says it does not collect or store personal vehicle ownership information (from search summary) — [Auto.dev privacy](https://auto.dev/privacy)
- Cardog terms: may not "resell, redistribute or publish our data in bulk, or use it to build a competing data product"; API use governed by separate Cardog API Platform Terms; Ontario, Canada law; company in Newmarket, Ontario — [Cardog terms](https://cardog.app/terms)
- CarsXE terms page contains only placeholder Lorem ipsum text — [CarsXE terms](https://carsxe.com/terms)
- API style: Auto.dev Bearer token, JSON, bulk endpoint — [Auto.dev docs](https://docs.auto.dev/v2/products/vin-decode); Cardog `GET https://api.cardog.app/v2/vin/{VIN}` with `x-api-key` and OpenAPI spec — [Cardog docs](https://cardog.app/docs/chinese-vins); CarsXE `GET https://api.carsxe.com/v1/international-vin-decoder?key=...&vin=...` — [CarsXE docs](https://docs.carsxe.com/docs/products/international-vin-decoder); Vincario JSON or XML — [vindecoder.eu API](https://vindecoder.eu/api/)
- 17vin API docs and site are in Chinese; API opened by customer service; contact by phone or WeChat — [17vin doc](https://www.17vin.com/doc.html), [17vin.com](https://www.17vin.com)

### Inferences
- Storing the decoded car per VIN for our own bot is internal business use; it looks allowed by Vincario (explicitly) and CarAPI (explicitly), and probably by Auto.dev while the subscription is active (they say nothing about caching but require stopping use after termination).
- Armenian Visa/Mastercard cards usually work with Stripe and Adyen, but this was not confirmed for any provider. 17vin and Chinese marketplaces likely need Chinese payment (Alipay/WeChat/bank) and real-name verification; this is a risk.
- A VIN alone is generally not personal data in the US; under GDPR it can be personal data when linked to a person. We would send only the VIN (no phone or name), which keeps the risk low.

### Gaps
- Privacy policies (VIN retention by the provider) were not read for Vincario, Cardog, CarsXE.
- Cardog API Platform Terms (caching rules for API data) not read.
- Payment from Armenia not confirmed with any provider; no provider listed PayPal or crypto.
- Russia/CIS VIN-to-spec APIs (Autocode, Avtoteka): no public VIN-to-spec API with prices found; these are mainly history-report products for the Russian market. Not researched further.
