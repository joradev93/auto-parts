# Parts-catalog VIN services (VIN -> exact vehicle / KType / chassis code -> OEM numbers)

Research date: 2026-11-19. Scope: catalog-grade VIN services (not plain VIN decoders such as NHTSA vPIC).
Important limitation: about 25 tool calls were used. Several providers (ACAT, Catcar, Elcats, Partsouq,
Amayama, Megazip, partslink24, Autodata, Haynes/MOTOR, Exist/Emex/Autodoc) returned no usable public
information on APIs or prices and are listed under Gaps. Most vendors in this space do NOT publish prices;
only parts-catalogs.com publishes a price list.

## Which services return a TecDoc KType or a chassis/model code we can match to our fitment data?

### Takeaway
Only TecAlliance itself (TecDoc VIN search / TecDoc Catalogue / Web Service) gives a real TecDoc KType from a VIN,
and only under a TecDoc licence with strict terms. OEM-catalog services (Laximo, parts-catalogs.com, 7zap, 17vin)
return the manufacturer's own model/frame/catalog identifiers (for Toyota: model code like ASV50, frame,
catalog code), which can be matched to our "ASA4#"-style chassis codes by text rules, not by KType.

### Cited Findings
- TecAlliance added a VIN Decoder to TecDoc in late 2014; it sits beside make/model/year and plate search, and a VIN search returns a TecDoc vehicle record (KType) linked to OE and aftermarket parts — [autobiz.ie: Unlock parts information with the TecDoc VIN Decoder](https://www.autobiz.ie/garage/unlock-parts-information-with-the-tecdoc-vin-decoder); [autobiz.ie: Access all areas with new TecAlliance VIN Decoder](https://autobiz.ie/garage/access-all-areas-with-new-tecalliance-vin-decoder) (older press material; current country coverage not confirmed).
- TecAlliance also sells a "Vehicle Identification Service (VRM)" REST API that identifies vehicles by country-specific licence plates; it requires a TecDoc Catalogue Solutions 3.0 or TecDoc Web Service licence (at least a reference data licence) and, depending on country, extra third-party licences — [TecAlliance GTC v3.3 (status 01.10.2026), section 2.22](https://a.storyblok.com/f/297549/x/8c46fa46ab/gtc-en.pdf).
- TecAlliance offers a "TecDoc VIN Catalogue Car/Truck" as a white-label product, with a 30-day implementation phase and a one-time setup fee — [TecAlliance GTC v3.3, section 2.9](https://a.storyblok.com/f/297549/x/8c46fa46ab/gtc-en.pdf).
- TecDoc VIN Catalogue TRUCK data comes from vehicle manufacturers; some makers' data (Renault, Volvo) may be used only inside the EEA, Scania and IVECO only inside the EU — [TecAlliance GTC v3.3, section 2.5](https://a.storyblok.com/f/297549/x/8c46fa46ab/gtc-en.pdf). (Shows that TecDoc VIN data can be geo-restricted; car-side country limits were not found.)
- Infopro Digital (a separate company) says its VIN and plate lookup tools are compatible with KType, ACES and MVRIS and advertises multi-country coverage — [Infopro Digital VRM vehicle identification](https://www.infopro-digital-automotive.com/vrm-vehicle-identification-service/) (no prices; country list not checked).
- Third-party "TecDoc" APIs exist on Apify (an Apify listing advertises a TecDoc auto-parts catalog with a 1-day trial then $29/month and a `vin-decoder-v1` operation in its OpenAPI) — [Apify TecDoc OpenAPI](https://apify.com/making-data-meaningful/tecdoc/api/openapi). The actor page returned 404 when fetched; it is an unofficial wrapper, not TecAlliance, and its data source and legality are unknown.
- 17vin explicitly states it does NOT sell the TecAlliance TecDoc vehicle database — [17vin TecDoc page](https://en.17vin.com/car_make_model_database/tec.html).
- Laximo's API has vehicle functions: a vehicle found in Laximo.CAT by any method (VIN/frame etc.) can be re-opened by catalog code + vehicle ID + session code — [Laximo docs: vehicle functions](https://doc.laximo.ru/ru/uss/vehicle_functions). Laximo.SEARCH supports search by VIN/Frame — [laximo.ru](https://www.laximo.ru/).
- parts-catalogs.com supports search "by VIN / FRAME" and a tree by brand -> model -> type; 49 brands, 1,910 models, 1,809,250 types — [parts-catalogs.com](https://parts-catalogs.com/).

### Inferences
- For our TecDoc-like fitment table (make, model "CAMRY (_V5_)", chassis "ASA4#", years), the practical join key from an OEM catalog is the OEM model/frame code (e.g. Toyota catalog "ASV50"), not KType. We would need a mapping rule from OEM model code to our chassis-code pattern (e.g. "ASA44" matches "ASA4#").
- A true KType for every VIN is only realistic with a TecDoc licence; unofficial wrappers (Apify/RapidAPI) are cheap but legally risky (see legal section).
- Frame numbers of Japan-market cars (e.g. "ASA44-0001234") are handled by Japanese-style catalogs ("VIN / FRAME" search in parts-catalogs.com and Laximo.SEARCH); 17-character US VINs of Japanese brands are usually supported by OEM catalogs that include the US market, but this was not confirmed per vendor.

### Gaps
- No current official list of countries/makes where TecDoc VIN search works for passenger cars (US-market VINs, Chinese EVs) was found.
- Not confirmed which fields (model code, frame, engine code, options) Laximo and parts-catalogs.com return for a VIN; the Laximo doc page and parts-catalogs Swagger page did not render in the fetch tool. Swagger is at `https://docs.parts-catalogs.com/docs/` — should be read in a browser.
- 7zap has a "Developers & OEM Data API" link — [7zap](https://7zap.com/en/3) — but its API page returned HTTP 403; no details.

## Which can give OEM part numbers by VIN + part group (Toyota/Lexus US VINs, Chinese EVs)?

### Takeaway
OEM-catalog (EPC) services do this: parts-catalogs.com (Tradesoft; OEM + separate Chinese catalogs incl. BYD, Geely,
Chery, Haval, Changan, Exeed, Lixiang), Laximo (56 brands, Russian), 17vin (Chinese EPC API, strong on Chinese makes),
and 7zap (70 brands, API exists). Toyota/Lexus presence and US-market support were NOT confirmed for parts-catalogs.com
in the visible brand list. TecDoc gives OE numbers only as cross-references on aftermarket articles, not a full OEM EPC.

### Cited Findings
- parts-catalogs.com: "electronic OEM spare-parts catalog for websites, ERP and CRM"; REST API (Swagger docs) and an embeddable HTML widget; visible brands include Audi, BMW, Ford, Fiat, Dodge, Chevrolet, Citroen, Daewoo, Infiniti, Hyundai, KIA; Chinese catalogs include Chery, Geely, Haval, Changan, Exeed, Lifan, Great Wall, BYD, FAW, GAC, JAC, Lixiang; developed by Tradesoft — [parts-catalogs.com](https://parts-catalogs.com/); [parts-catalogs.com/eu](https://parts-catalogs.com/eu). Toyota, Lexus, Nissan, Honda, Tesla, Zeekr were not in the visible part of the list (49 brands total behind "SHOW ALL BRANDS").
- parts-catalogs.com: "1 request is a search of parts for 1 car, which is valid 24 hours and provides info about 200 parts" — [parts-catalogs.com/eu](https://parts-catalogs.com/eu).
- Laximo: Laximo.CAT = OEM catalogs for 56 passenger and light commercial brands; Laximo.DOC = aftermarket search with cross-references and replacements for 3,500+ brands; Laximo.SEARCH = natural-language search and selection by VIN/Frame or part name; API with libraries for most languages — [laximo.ru](https://www.laximo.ru/). Developer: OOO "Automotive Technology", Novosibirsk — [soware.ru Laximo.CAT](https://soware.ru/products/laximocat).
- 17vin EPC API: endpoint 5110 returns all EPC OEM part names for a VIN (`http://api.17vin.com:8080/{epc}?action=all_epc_part_name&vin={vin}&user=...&token=...`), but "currently supports Chinese only"; international users are told to use endpoint 5109 to get OE numbers and 5106 for OE details — [17vin doc 5110](https://en.17vin.com/doc/5110.html); [17vin doc 5107](https://en.17vin.com/doc/5107.html).
- 17vin endpoint 5105 "Get Part List via VIN" needs an `epc` parameter obtained from endpoints 3001/3002/3003 — [17vin doc 5105](https://en.17vin.com/doc/5105.html). Endpoint 5108 (standard part name search) is Chinese-only — [17vin doc 5108](https://en.17vin.com/doc/5108.html).
- 17vin says it can supply the full EPC OE list (tens of millions of OE numbers) to enterprise users via sales — [17vin doc 5110](https://en.17vin.com/doc/5110.html) (as summarized by search tool). 17vin also has a China vehicle database and VIN decoding — [17vin China database](https://en.17vin.com/car_make_model_database/china.html).
- jisuepc.com sells a VIN -> vehicle parameters API (guide price, displacement, engine model) at roughly 1 CNY per 2 calls; this is vehicle data, not a parts catalog — [jisuepc VIN API](https://www.jisuepc.com/api/vin2) (price from search summary, not verified on page).
- 7zap: VIN decoding and OEM catalogs with exploded diagrams for 70 brands; has a "Developers & OEM Data API" link — [7zap](https://7zap.com/en/3); [7zap VIN decoder](https://7zap.com/zh/vin-decoder/).
- PartsTech (US) has a published OpenAPI for catalog search and VIN lookup, but production credentials go through a partner process, no sandbox — [supergood.ai PartsTech API report](https://supergood.ai/api-report-card/partstech). Infomedia (Australia) sells a "VIN & Parts Ecommerce API" — [Infomedia](https://www.infomedia.com.au/apis/vin-parts-ecommerce-api/) (terms/prices not found).
- A US consumer-level tool, Autoparter, sells VIN-matched OEM numbers at $29/month (50 VIN lookups) and $199/month Business — [autoparter](https://autoparter.pages.dev/) (unknown vendor; not an API reference).

### Inferences
- For Chinese EVs, the two candidates with evidence are parts-catalogs.com "Chinese catalogs" (published prices, English/Russian UI) and 17vin (strongest Chinese coverage, but some endpoints Chinese-language only; 5109 + 5106 is the path for non-Chinese users).
- For Toyota/Lexus US VINs, the best-known Russian-market tools (Laximo, parts-catalogs, 7zap) are likely to cover Toyota, but this must be confirmed with a test VIN (e.g. a US Camry VIN starting 4T1) during a trial. parts-catalogs.com offers a 2-day free demo, which is the cheapest way to test.
- Workflow fit for our bot: VIN -> OEM catalog -> part group (e.g. front brake pads) -> OEM numbers -> our `product_cross_refs` (OEM -> dealer article). This works with any EPC API that returns OEM numbers per group; no KType needed.

### Gaps
- Toyota/Lexus/Nissan coverage of parts-catalogs.com and US-market support were not visible; needs the full brand list or a demo.
- Laximo's list of 56 brands (whether it includes Toyota/Lexus US market, BYD, Li Auto, Zeekr) was not retrieved.
- 零零汽 / 007vin: no information found at all (search returned nothing relevant).
- Partsouq, Amayama, Megazip: no public developer API found; they are retail sites. Scraping them would likely breach their terms (terms not read).

## Prices, minimum contract, trial, and payment from Armenia

### Takeaway
Only parts-catalogs.com publishes prices: OEM catalogs from EUR 229/month (1,000 car searches), Chinese catalogs from
EUR 339/month (300 car searches), 2-day free demo. Laximo, 17vin, 7zap and TecAlliance give prices only on request.
TecAlliance contracts run at least 2 years. Market context: specialized parts-catalog APIs are often USD 18k-60k/year.

### Cited Findings
- parts-catalogs.com monthly prices (EUR), OEM catalogs: 1,000 requests EUR 229; 3,000 EUR 649; 5,000 EUR 839; 10,000 EUR 1,299. Chinese catalogs: 300 requests EUR 339; 500 EUR 499; 1,000 EUR 899; 3,000 EUR 2,199. Custom pricing on request. Free demo: 2 days. Currency selector USD/EUR — [parts-catalogs.com](https://parts-catalogs.com/); [parts-catalogs.com/eu](https://parts-catalogs.com/eu).
- Laximo: licence types and prices "on request"; no public tariff — [laximo.ru](https://www.laximo.ru/); [toolfox.ru Laximo](https://toolfox.ru/services/s/laximo).
- 17vin: no prices; "Price Request" form and phone 0086-0571-86077867 — [17vin TecDoc page](https://en.17vin.com/car_make_model_database/tec.html).
- TecAlliance: no public per-VIN or licence price found. Continuing contracts: indefinite term, minimum 2 years, then termination at end of calendar year with 3 months notice — [TecAlliance GTC v3.3, 1.10.3](https://a.storyblok.com/f/297549/x/8c46fa46ab/gtc-en.pdf). White-label VIN Catalogue has a one-time setup fee — [GTC 2.9.1.3](https://a.storyblok.com/f/297549/x/8c46fa46ab/gtc-en.pdf). TecAlliance also runs an online shop where some products can be ordered as a subscription — [GTC 1.25](https://a.storyblok.com/f/297549/x/8c46fa46ab/gtc-en.pdf).
- Market context: one engineering blog estimates specialized parts-catalog APIs at about USD 18,000-60,000 per year depending on volume — [eitserv.tech Buy vs Build](https://eitserv.tech/en/blog/buy-vs-build-vin-decoder-api) (single non-vendor source).
- Plain VIN decoders for comparison: Vincario EUR 0.298/request at 500 lookups down to EUR 0.22 at 5,000; OEM lookups custom pricing — [Vincario blog](https://vincario.com/blog/?p=698).
- Unofficial TecDoc wrapper on Apify: $29/month after 1-day trial — [Apify TecDoc](https://apify.com/making-data-meaningful/tecdoc/api/openapi).

### Inferences
- At our early volume (tens to low hundreds of VIN requests per month), parts-catalogs.com's smallest OEM plan (EUR 229/month for 1,000 car searches) is the only priced, ready option; the Chinese plan is much more expensive per request (EUR 1.13/request at 300).
- Cost control idea: only call the paid catalog after the customer asks for a part and sends a VIN; one paid "request" covers one car for 24 hours (up to 200 parts), so all follow-up questions for that car on the same day are covered.
- Payment from Armenia: Russian vendors (Laximo, Tradesoft/parts-catalogs) usually invoice in RUB/EUR to companies; from Armenia this likely means a bank transfer from an Armenian legal entity or a card that works with Russian processing. Not confirmed — must be asked.
- TecAlliance's 2-year minimum, unpublished pricing and setup fees make it a poor fit for a one-person MVP.

### Gaps
- No confirmed payment methods for any vendor (cards, SWIFT, Armenian banks).
- No confirmed Laximo, 17vin, 7zap, ACAT, Catcar, Elcats prices. Forum price reports for Laximo were not found.
- partslink24, Autodata, Haynes, MOTOR: no API or price information was gathered in this session.
- Exist.ru / Emex / Autodoc: no public VIN API found; Autodoc has a consumer help page on VIN-based selection — [Autodoc help](https://help.autodoc.co.uk/categories/106/247/737) — not an API.

## Legal: licence terms for showing or storing catalog data (we must not resell it)

### Takeaway
TecDoc terms are strict and clearly relevant: caching max 30 days and only for user requests; usage-billed data may not
be cached at all; the VRM (plate) service forbids any storage; no new cross-references may be created from TecDoc data;
TecDoc product data may not be used for genuine OEM replacement parts; contract minimum 2 years; and customers must not
pass TecAlliance goods to persons in Russia/Belarus. Terms for parts-catalogs.com, Laximo, 17vin were not found
(not on the public pages read).

### Cited Findings (all from [TecAlliance GTC v3.3, status 01.10.2026](https://a.storyblok.com/f/297549/x/8c46fa46ab/gtc-en.pdf))
- 1.6.2: licence is non-exclusive, non-transferable, non-sublicensable, limited to the contract term and to the projects in the project description.
- 1.9.1-1.9.2: access must always be via the Web Service or provided software; temporary caching is allowed only for user requests, only until the next data update, max 30 days. Data billed per usage (per click, per retrieval, by volume) may not be cached. 1.9.3: data in billing and delivery documents may be stored without time limit.
- 2.1.2.1: some data is subject to country restrictions; use outside permitted countries is prohibited.
- 2.1.2.4: use of the product data for original replacement parts from automobile manufacturers is prohibited.
- 2.1.2.5: the customer may only display product data for items it actually sells.
- 2.1.2.8: cross-references may be used only within the provided mapping; the customer may not create cross-references not already in the database.
- 2.1.3: the TecDoc logo and the copyright notice must be shown wherever the data is published.
- 2.8.2: catalogue software and data may not be made accessible to third parties, reproduced or made publicly available without consent.
- 2.22.4.1 (VRM plate identification): any caching or storage of the data, temporary or permanent, is strictly prohibited.
- 1.21.2: customer confirms it will not sell, export, re-export or make available goods covered by export control regulations to persons in or for use in Russia and/or Belarus; 1.21.3: customer must help with end-customer and destination information on request; 1.21.5: TecAlliance may withdraw if a party is on a sanctions list.
- Older TecAlliance statement (about 2015-2016): TecDoc database registered with the Russian patent office and protected; unlicensed use prohibited — [autobiz.ie: Illegal TecDoc users face full force of the law](https://autobiz.ie/home/illegal-tecdoc-users-face-full-force-of-the-law). Habr users say access is available directly or via local resellers with a paid subscription and API key, and that offline distributions ended in 2018 (SaaS since) — [Habr comments](https://habr.com/en/news/668576/comments) (user opinions, not official).
- 17vin's own documentation is published openly; no storage terms were seen on the pages fetched — [17vin docs](https://en.17vin.com/doc/5110.html).

### Inferences
- Our rule "use catalog data to FIND parts, never SHOW it" fits OEM-EPC APIs better than TecDoc: TecDoc terms are built for shops that display TecDoc data with logo and notice, and they forbid building our own cross-references from it (2.1.2.8) and caching beyond 30 days.
- Storing only the decoded vehicle key (make, model code, chassis code, year) per chat is probably low-risk for EPC vendors, but storing OEM part lists from TecDoc would break 1.9 caching limits. Vendor terms must be read before we store any EPC result (e.g. in a `vin_cache` table).
- Armenia is not named in the TecAlliance restrictions; the Russia/Belarus clause matters if any data or service would be passed to Russian users (our bot is for Armenia). The risk is mainly compliance questions about end customers, not a ban.
- Unofficial TecDoc wrappers (Apify, RapidAPI) give no licence from TecAlliance; using them conflicts with TecAlliance's copyright position and should be avoided for production.

### Gaps
- Terms of use / API agreements for parts-catalogs.com (Tradesoft), Laximo (licence agreement draft available on request only), 17vin, 7zap were not found publicly.
- Whether TecAlliance currently sells to small companies in Armenia, and through which local partner, was not confirmed.
- Whether TecDoc VIN search covers US-market VINs and Chinese EVs was not confirmed.
