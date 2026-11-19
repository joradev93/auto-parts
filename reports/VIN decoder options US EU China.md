# Decode US VINs free, pay only for China

US VINs can be decoded well and for free. The US government database NHTSA vPIC gives make, model, model year, engine code, and for Toyota and Lexus also the chassis codes (for example `ASV50L`, `ASA44L`) that match our TecDoc-style fitment rows ([vPIC API](https://vpic.nhtsa.dot.gov/api/)). European and Chinese VINs are the hard part. No free tool decodes their model. Free code can only read the maker from the first 3 characters, sometimes the year, and check for typos. For Chinese EVs the cheapest paid option is Cardog: 25 decodes per month free, then about $0.08 per decode ([Cardog pricing](https://cardog.app/pricing)). For European cars the best documented option is Vincario, from $49 per month for 100 lookups ([Vincario pricing](https://vincario.com/pricing/)). Our fitment data today is mostly Toyota/Lexus, so the free US path already gives most of the value. Paid decoding for China buys little until a dealer with Chinese-car parts joins, because a decoded BYD finds nothing in a database with no BYD fitment. The recommended setup: vPIC for every non-Chinese VIN, our own rules and tables for maker and year, the Cardog free tier for Chinese VINs, and always a "Is this your car?" confirmation from the customer. Add Vincario only when European VINs become frequent.

## What the bot sees and what "decoded" must mean

A VIN has 17 characters in three parts. Characters 1-3 are the WMI (World Manufacturer Identifier: the maker code). Characters 4-8 are the VDS (Vehicle Descriptor Section: model, body, engine). Character 9 is a check digit. Character 10 is usually the model year. Character 11 is the plant. The rest is the serial number.

The rules are not the same in every region. In North America and China the check digit is compulsory. In Europe it is not ([Wikipedia: VIN](https://en.wikipedia.org/wiki/Vehicle_identification_number)). Outside North America, character 10 is often `0` and not a year ([Wikipedia: VIN](https://en.wikipedia.org/wiki/Vehicle_identification_number)). So one decoder logic does not fit all VINs.

The bot will see three groups. Armenia imported **about 19,000 EVs in 2025** (to 19 November), and the main EV source countries are the UAE, the US and China, with the Chinese share growing ([Armenpress](https://armenpress.am/en/article/1232286/amp); [Armenpress](https://armenpress.am/en/article/1201933)). Buyers choose "predominantly Chinese" EVs under the duty-free quota ([JAMnews](https://jam-news.net/rise-of-electric-cars-in-armenia-whats-driving-their-popularity/)). Used cars also come from the US, often through Georgia, where the US is the main source ([autobridge.ge](https://data.autobridge.ge/en/reports/where-cars-come-from)). Germany was the fourth largest source of car imports by value in 2022 ([OEC](https://www.oec.world/en/profile/bilateral-product/cars/reporter/arm)). No source gave the share of each group, so the bot should log the first character of every VIN it gets.

For our search, "decoded" means more than make and model. Our fitment rows look like "CAMRY (_V5_)" with chassis lists like "ASA4#, ZSA4#" and a year range. So the useful output is: make, model, model year, engine, and a chassis or platform code that we can match to those rows.

| Region | First characters (typical) | Check digit | Character 10 = year? | Free model decode? |
|---|---|---|---|---|
| US-market (also Japan/Korea/Germany-built cars sold in the US) | 1-5, also J, K, W, S | Yes | Yes | **Yes** (vPIC) |
| Europe-market | W, V, T, Z, S, Y | No | Often not (VW yes, BMW often `0`) | No, only small hand rules |
| China-market | L, H | Yes | Probably yes | No |

## Part 1: the free path covers US cars fully and other regions only partly

### NHTSA vPIC is the core free tool

vPIC is free, needs **no API key and no sign-up**, and has no published rate limit. The docs only say traffic is "controlled by an automated traffic rate control mechanism" ([vPIC API](https://vpic.nhtsa.dot.gov/api/)). It decodes one VIN per call or up to **50 VINs in one batch call**. It is updated monthly; version 4.11 came out on 14 November 2026 ([vPIC Release Notes](https://vpic.nhtsa.dot.gov/Downloads/ReleaseNotes)). It is US federal data, and works of the US government have no copyright ([17 U.S.C. § 105](https://www.law.cornell.edu/uscode/text/17/105)). No terms that ban commercial use were found.

Live tests on 2026-11-19 showed rich results for US-market cars. For Toyota and Lexus, the `Series` field holds the chassis codes and `EngineModel` holds the engine code ([vPIC API](https://vpic.nhtsa.dot.gov/api/vehicles/DecodeVinValues/4T1BF1FK5CU123456?format=json)):

| Test VIN | Result | Series (chassis) | Engine |
|---|---|---|---|
| 4T1BF1FK5CU123456 | Toyota Camry 2012 | `ASV50L/GSV50L/AVV50L` | `2AR-FE` |
| 4T1B11HK5KU123456 | Toyota Camry 2019 | `AXVA70L/GSV70L/AXVH70L/AXVH71L` | `A25A-FKS` |
| JTMBFREV0HJ123456 | Toyota RAV4 2017 | `ASA44L/ASA42L/AVA44L` | `2AR-FE` |
| JTDKN3DU5A0123456 | Toyota Prius 2010 | `ZVW30L` | `2ZR-FXE` |
| 2T2BZMCA5KC123456 | Lexus RX 2019 | `GYL25L/GGL25L/...` | `2GR-FKS` |
| 2HGFC2F59KH123456 | Honda Civic 2019 | none | `K20C2` |
| 5XYPG4A31LG123456 | Kia Sorento 2020 | none | `GDI THETA-II` |
| 5YJ3E1EA7KF123456 | Tesla Model 3 2019 | none | "Single Motor - Standard" |

This fits our fitment data very well. `ASA44L` minus the US suffix `L` is `ASA44`, which matches the TecDoc pattern `ASA4#`. When `Series` lists several codes, `EngineModel` picks the right one: `2AR-FE` points to ASV/ASA, `2GR` to GSV, `A25A` to AXVA. For Honda, Hyundai, Kia, Ford and Tesla there is no chassis field. For them we need our own small mapping table: model + model year + engine or displacement → TecDoc model range (for example Civic 2019 + `K20C2` → Civic X). One gap: a 2019+ RAV4 VIN was not tested, so "newer Toyotas also fill `Series`" is an expectation, not a test result.

For non-US VINs vPIC is weak and sometimes **wrong**. In 13 tests with European, Chinese and Korean VINs it returned no model at all, and it gave a wrong year four times: a Zeekr as 1991, a Peugeot as 1982, a Mercedes as 2001, a Hyundai as 1988 ([vPIC API](https://vpic.nhtsa.dot.gov/api/)). For a BYD it returned only "BYD", the year, and error 8 "No detailed data available". For Tesla Shanghai, FAW-VW and Geely it returned nothing (error 7, maker not registered in the US). So the bot must use a strict acceptance rule: **trust a vPIC result only when `Model` is filled and `ErrorCode` is `0` or only `1`** (error 1 means a bad check digit). Otherwise keep only the maker and ask the customer.

### Running vPIC offline is possible but needs Postgres or corgi

NHTSA offers a standalone copy of the decoder. It comes as SQL Server 2019 or **PostgreSQL 17** (about 67-73 MB), not MySQL ([vPIC Downloads](https://vpic.nhtsa.dot.gov/Downloads)). The decode call is `SELECT * FROM vpic.spVinDecode('VIN')`, and a batch call takes up to 100 VINs ([vPIC FAQ](https://vpic.nhtsa.dot.gov/Downloads/FAQ)). The Downloads page says the online API has "quotas and rate limits" and that the offline copy avoids them ([vPIC Downloads](https://vpic.nhtsa.dot.gov/Downloads)). For us that means an extra database server, which we do not have today.

The npm package `@cardog/corgi` avoids the extra server. It ships a cut-down vPIC copy as a SQLite file (25.5 MB compressed) and decodes offline in Node. Its licence is ISC ([npm registry](https://registry.npmjs.org/@cardog/corgi)). In a local test with corgi 2.0.4 on Node 22.22.3 (the same Node version as our bot), it returned the same Toyota `series` and engine codes as the online API in about 40-90 ms per VIN. It also decoded a Tesla made in Shanghai (`LRW...`) as a 2023 Model Y, which the online vPIC cannot do. It did not decode BYD or EU VINs. There are three risks. Its data is a **March 2026 snapshot**, so 2026-2027 model years can be missing ([CHANGELOG](https://raw.githubusercontent.com/cardog-ai/corgi/master/CHANGELOG.md)). There was no npm release after April 2026, and install on Node 24 is broken. Pull requests that added EU support were closed without merging ([GitHub PR #38](https://api.github.com/repos/cardog-ai/corgi/pulls/38)).

At our volume (tens to hundreds of VINs per month), the online vPIC API with our own cache is the simplest choice. Each VIN is decoded once and stored, so we never get close to any rate limit. corgi is a good fallback if the API is down or starts to block us.

### For EU and Chinese VINs, free code reads only maker, year and typos

Other npm decoders (`chassi`, `vindec`, `vin-decoder`) only split the VIN, map the WMI to a maker and country, and check the check digit ([chassi on npm](https://registry.npmjs.org/chassi)). No open dataset maps European or Chinese VDS codes to models at scale. The best free maker list is the community WMI table on Wikibooks. It has well over 1,000 rows and includes Chinese EV makers: `LC0`/`LGX` BYD, `L6T` Geely/Lynk & Co/Zeekr, `LW4` and `HLX` Li Auto, `L1N` XPeng, `LJ1`/`HJN` NIO, `LNB` BAIC/Arcfox ([Wikibooks WMI list](https://en.wikibooks.org/wiki/Vehicle_Identification_Numbers_(VIN_codes)/World_Manufacturer_Identifier_(WMI))). Its licence was not checked; Wikibooks normally uses CC BY-SA. Some WMIs cover several brands (`L6T` = Geely, Lynk & Co or Zeekr), so even the brand can stay open.

For **Chinese VINs**, we can do three things in code. We can validate the check digit, which is compulsory in China ([Wikipedia: VIN](https://en.wikipedia.org/wiki/Vehicle_identification_number)); a failed check digit means a typo, so the bot asks the customer to type the VIN again. We can read character 10 as the model year; Cardog's examples show `P` = 2023 and `R` = 2024 ([Cardog: Chinese VINs](https://cardog.app/docs/chinese-vins)). This is "probable", because the Chinese standard GB 16735-2019 itself was not read (it is a paid document). And we can read character 11 as the plant. The model is the problem. Cardog found that **the same descriptor means different cars at different plants**: in 2025 `LC0CE4CB` is a BYD Yuan Up at plant 4 and a Yuan Plus at plant 6 ([Cardog: Chinese VINs](https://cardog.app/docs/chinese-vins)). So a free model decode needs our own table keyed on descriptor + year + plant, filled over time from customer answers.

For **European VINs**, a few safe rules exist. For VW Group cars, characters 7-8 are the model code (for example `1K` = Golf 5/6, `AU` = Golf 7, `CD` = Golf 8) and character 10 is the model year, counted from August to July ([youcanic VW VIN decoder](https://www.youcanic.com/vw-vin-decoder/)). Sources disagree on some VW details, so this table must stay small and be checked. For BMW, many European cars have `0` in character 10, so the year is not in the VIN ([bmwblog](https://www.bmwblog.com/?p=516016)). BMW has no public master list of VDS codes. For Mercedes, the known VIN chart applies only to North-American cars ([Wikibooks Mercedes-Benz VIN codes](https://en.wikibooks.org/wiki/Vehicle_Identification_Numbers_(VIN_codes)/Mercedes-Benz/VIN_Codes)). In practice, for most EU cars the free result is "maker only", and the bot must ask for model and year.

### Claude should explain the result, not decode the VIN

No benchmark of LLM accuracy on VIN decoding was found. Even ChatGPT's own VIN app calls the vPIC database instead of using model memory ([ChatGPT VIN app](https://chatgpt.com/plugins/plugin_asdk_app_6ab503886eac81918c06b0bb1bb1f74c)). For Chinese cars a model guess is very risky, because the plant changes the model and many 2024-2026 models are newer than the training data. So the rule parts (WMI, year letter, check digit) run in TypeScript code. Claude may only turn a partial result into a question for the customer ("Is this a 2024 BYD Yuan Plus?"). A guess must never pick parts silently.

### Free tiers of paid services fill some gaps

Some paid services have free monthly quotas that are enough for a small start:

| Free tier | What you get | Useful for |
|---|---|---|
| Cardog Free | 50 credits per month = **about 25 VIN decodes**, stops at the limit ([Cardog pricing](https://cardog.app/pricing)) | Chinese EVs |
| Vincario | 3 free lookups per month on the pricing page; a blog post says 20 free API test lookups ([Vincario pricing](https://vincario.com/pricing/); [Vincario blog](https://vincario.com/blog/?p=698)) | Testing EU and China |
| CarsXE sandbox | One-time 50 credits (100 with a company e-mail) = 10-20 international decodes ([CarsXE pricing](https://carsxe.com/pricing)) | Testing EU |
| Auto.dev Free | 1,000 calls per month, but VINs not starting with 1-5 get only partial data ([Auto.dev pricing](https://www.auto.dev/pricing); [Auto.dev docs](https://docs.auto.dev/v2/products/vin-decode)) | US only, so vPIC is better |

## Part 2: paid decoders cost $10-$500 per month, parts catalogs much more

### General VIN decoder APIs

All of these are plain REST + JSON with an API key, so they are easy to call from Node. Prices were read on the providers' pages on 2026-11-19 unless marked.

| Provider | US | EU | China EVs | Main fields | 100 / 500 / 2,000 decodes per month |
|---|---|---|---|---|---|
| **Cardog** (Canada) | Yes | Not stated | **Yes**: BYD Seal, Dolphin, Yuan Plus, Zeekr 001, XPeng G6, Deepal, Chery, Haval, Hongqi and more | year, make, model, body, fuel, electrification, seats, drive. **No engine or trim** | ~$10 / $30 / $100 |
| **Vincario** (Czech, ex vindecoder.eu) | Yes | **Yes, main strength** | Yes: BYD, Zeekr, Geely, NIO, Xiaomi pages | make, model, year, body, series, drive, fuel, **engine code, kW**, plant | $49 / $149 / ~$498 |
| **CarsXE** (US) | Yes, full specs | Yes, reduced: make, model, year, body, fuel | Not stated | International decoder has no displacement or trim | $69 / ~$159 / ~$549 (international) |
| **Auto.dev** (US) | Yes | No (HTTP 207 "market_not_covered") | No | make, model, trim, engine text | $0 / $0 / ~$304 |
| **MarketCheck** (US) | Yes | No | No | year, make, model, trim | $0 (free tier inclusion unconfirmed) / $0 / ~$302 |
| **CarAPI** (US) | US-sold only | No | No | YMM, trims, specs | $199 per year (VIN decode on cheapest plan unclear) |
| **Vehicle Databases** (US) | Yes | Has a "Europe VIN Decode" API | Not stated | Not checked | ~$50 test pack / $100 / ~$324-360 (undated PDF) |
| **VinAudit** (US) | Yes | Not stated | No | specs | $110 / $150 / $300 (link to VIN decoder unconfirmed) |
| **17vin** (China) | Some brands | German/French brands via EPC | **Widest list**, incl. Li Auto, NIO, XPeng, AITO, Xiaomi, Leapmotor | brand, model, engine, year, configuration, OEM parts for some brands | Quote only |

Sources: [Cardog pricing](https://cardog.app/pricing), [Cardog: Chinese VINs](https://cardog.app/docs/chinese-vins), [Vincario pricing](https://vincario.com/pricing/), [Vincario Zeekr](https://vincario.com/vin-decoder/zeekr/), [CarsXE pricing](https://carsxe.com/pricing), [CarsXE international decoder](https://docs.carsxe.com/docs/products/international-vin-decoder), [Auto.dev pricing](https://www.auto.dev/pricing), [MarketCheck pricing](https://www.marketcheck.com/apis/pricing), [CarAPI pricing](https://carapi.app/pricing), [Vehicle Databases pricing](https://www.vehicledatabases.com/pricing), [VinAudit pricing](https://data.vinaudit.com/pricing), [17vin](https://www.17vin.com).

Some details matter for the choice. **Cardog** counts one VIN decode as 2 credits. A pack of 250 credits costs $10, works on the Free plan, and stays valid for 12 months; Starter is $30 per month for 1,000 credits ([Cardog pricing](https://cardog.app/pricing)). **Vincario** is a monthly subscription with a one-month minimum. It does not charge for invalid or unknown VINs, and its rate limit is 60 lookups per minute ([Vincario pricing](https://vincario.com/pricing/)). **CarsXE** changed to credit pricing on 2026-11-01; an international VIN costs 5 credits ([CarsXE pricing](https://carsxe.com/pricing)). **17vin** bills only successful queries, and the same VIN within 3 months is billed once. But prices come only from sales, the API is opened by staff, and contact is by phone or WeChat ([17vin](https://www.17vin.com)). Chinese platforms usually also need real-name verification ([Juhe](https://www.juhe.cn/docs/api/id/617)), so paying from Armenia is a real risk.

No vendor publishes accuracy numbers that someone else checked. All Chinese coverage claims are marketing. Li Auto in particular appears only in 17vin's brand list; it is not in Cardog's or Vincario's documented samples. No paid decoder returns a **chassis or platform code** for Chinese cars, and none returns a TecDoc KType (the TecDoc vehicle ID).

### Terms on storing results differ

We will store each decoded VIN so that we pay once per car. The terms allow this in different ways:

| Provider | What the terms say |
|---|---|
| Vincario | "You are allowed to resell or make any commercial use of the Vehicle Data" ([Vincario terms](https://vincario.com/terms-and-conditions/)) |
| CarAPI | Recommends caching ([CarAPI pricing](https://carapi.app/pricing)) |
| Auto.dev | Internal business use only, no derivative databases, stop using the data after the contract ends ([Auto.dev terms](https://www.auto.dev/terms)) |
| Cardog | No bulk resale, no competing data product; the separate API Platform Terms were not read ([Cardog terms](https://cardog.app/terms)) |
| CarsXE | Terms page contains only placeholder "Lorem ipsum" text ([CarsXE terms](https://carsxe.com/terms)) |

Storing one decoded car per VIN for our own search looks like normal internal use for all of them. Before going live with Cardog, read its API Platform Terms.

### Parts-catalog services go deeper, but cost much more

Parts-catalog services (EPC: Electronic Parts Catalog, the maker's own parts book) go from VIN to the exact car and then to OEM part numbers per part group. Of them, only **parts-catalogs.com** (by Tradesoft) publishes prices. OEM catalogs cost **EUR 229 per month for 1,000 car searches**. Its Chinese catalogs (BYD, Geely, Chery, Haval, Changan, Exeed, Lixiang and others) cost **EUR 339 per month for 300 searches**, about EUR 1.13 each. There is a free 2-day demo, and one paid request covers one car for 24 hours and up to 200 parts ([parts-catalogs.com](https://parts-catalogs.com/); [parts-catalogs.com/eu](https://parts-catalogs.com/eu)). Toyota, Lexus, Nissan and Zeekr were not in the visible part of its brand list, so Toyota coverage must be checked in the demo. Laximo (56 brands), 7zap (70 brands) and 17vin give prices only on request ([laximo.ru](https://www.laximo.ru/); [7zap](https://7zap.com/en/3)).

The value of an EPC for us is a different search path: VIN → part group → OEM numbers → our `product_cross_refs` → dealer articles. This needs no fitment table at all. That makes an EPC the natural tool for Chinese cars later, because we have almost no Chinese fitment rows.

**TecDoc** is the only real source of a KType from a VIN, but it is a poor fit now. The TecAlliance terms require a minimum contract of **2 years**, allow caching for only 30 days, ban caching of usage-billed data, and forbid creating new cross-references from TecDoc data ([TecAlliance GTC v3.3](https://a.storyblok.com/f/297549/x/8c46fa46ab/gtc-en.pdf)). TecDoc is also built for shops that show its data with a logo, while our rule is to find with the data and never show it. Cheap unofficial "TecDoc" APIs (for example on Apify at $29 per month) carry no TecAlliance licence and should not be used ([Apify TecDoc](https://apify.com/making-data-meaningful/tecdoc/api/openapi)).

## Part 3: each region needs a different tool

| | US-market VINs | EU-market VINs | China-market VINs |
|---|---|---|---|
| **Best free** | vPIC: make, model, year, engine code, Toyota/Lexus chassis codes. **Very good** | WMI → maker; VW model code + year. **Weak** | WMI → maker, check digit, probable year, plant. **Model missing** |
| **Best paid** | Not needed | **Vincario** (engine code + kW, EU is its strength), $0.25-0.49 per lookup | **Cardog** (cheapest, ~$0.08 per decode, documented BYD/Zeekr samples) or Vincario; 17vin deepest but hard to buy |
| **Chassis / platform code** | Toyota/Lexus yes (`Series`); others via our own mapping table | VW model code (`AU`, `CD`) from the VIN; others no | No provider gives it |
| **Matches our fitment today?** | **Yes**: dealer stock is mostly Toyota/Lexus | Partly (some Hyundai/Kia/Nissan, few EU makes) | Hardly: few Chinese fitment rows |
| **Later upgrade** | none | none | parts-catalogs.com Chinese EPC (EUR 339+/month) when a Chinese-parts dealer joins |

### Recommended setup: free first, paid only per gap

The setup has six steps. Each step runs only when the previous one did not give a trusted result.

| Step | What runs | Cost |
|---|---|---|
| 1. Clean and check | Uppercase, remove spaces and dashes, 17 characters, no I/O/Q. Check digit for VINs from North America and China (L, H); on failure ask the customer to type it again | Free (code) |
| 2. Cache | Look up the VIN in our own `vin_decodes` table. A known VIN costs nothing again | Free |
| 3. vPIC | For every VIN that does not start with L or H: call `DecodeVinValues`. Accept only if `Model` is filled and `ErrorCode` is `0` or `1` | Free |
| 4. Own rules | WMI table → maker. Year from character 10 for US, China and VW Group only. VW model code from characters 7-8. Our learned China table (descriptor + year + plant → model) | Free |
| 5. Paid decode | China (L, H) without a known model → Cardog (free 25 per month, then $10 packs). EU → **no paid call at first**; add Vincario only if EU VINs reach about 30+ per month | $0-10 per month at the start |
| 6. Confirm and map | Show "Is this a 2024 BYD Yuan Plus?" (or ask model/year when only the maker is known). Map to fitment: Toyota `Series` prefix → chassis pattern; others: model + year + engine → our model range. Save the confirmed answer | Free |

Step 6 is what makes the free part grow. Each confirmed answer for a Chinese VIN adds one row (WMI + descriptor + year + plant → model) to our own table. That row is our own data, built from customer answers, so no vendor terms limit it. Next time a car with the same pattern comes, no paid call is needed.

For privacy, send each provider only the bare VIN, never the phone or name. A 2023 EU court ruling (CJEU C-319/22) says a VIN becomes personal data for a party that can link it to a person ([Mondaq](https://www.mondaq.com/germany/data-protection/1402908/cjeu-considers-whether-vehicle-identification-numbers-constitute-personal-data)). We store the VIN next to the phone, so the VIN in our database needs the same care as the phone. Armenia is not in the EU, and Armenian law on this point was not checked. Keep the `vin_decodes` cache free of personal data: it holds only the VIN and the decoded car, and the link to the customer stays in the order tables.

A rough cost example: 100 new VINs per month, split 40 US, 20 EU, 40 China. US costs $0. EU costs $0 if the bot asks for model and year, or $49 with Vincario. China costs $0 for the first 25, and the other 15 use 30 credits from a $10 pack that lasts about 8 months. **Total: about $1-2 per month, or about $50 with Vincario.** At 500 VINs per month the same split gives Cardog Starter at $30 per month; Vincario for 100 EU VINs adds $49.

### What to test first

The free trials below are enough to choose. Jora creates the accounts himself. Use VINs that are already public (vendor docs, GitHub issues, auction listings), not customer VINs, because real customer VINs are personal data. Fake test VINs with serial `123456` fail the check digit, and paid APIs may reject them.

1. **vPIC with 20-30 real US VINs of Toyota/Lexus/Nissan/Hyundai/Kia cars from auction listings.** Check how many map to a fitment row in our DB through `Series` or model + year + engine. Include a 2019+ RAV4 (`MXAA52`/`AXAH54`), which was not tested. This is the most important test, because it covers today's dealer stock.
2. **Cardog Free (25 decodes) with Chinese VINs.** Start with the known sample `LGXCE4CB1R2065480` (BYD Yuan Plus 2024) ([Cardog: Chinese VINs](https://cardog.app/docs/chinese-vins)). Add VINs of BYD, Zeekr, Li Auto and BAIC/Arcfox (`LNB`); Arcfox had about 35% of officially imported EVs in 2025 ([Armenpress](https://armenpress.am/en/article/1261386/amp)). Count right model, right year, wrong, empty.
3. **Vincario free lookups with the same Chinese VINs and with EU VINs.** EU sample VINs from a public GitHub issue: `WVGZZZ5NZEW069297` (VW Tiguan), `WF0KXXGCBKBJ13223` (Ford Focus), `VF38DRHC8CL054898` (Peugeot 508), `TMBNJ46Y964564271` (Skoda Fabia) ([corgi issue #30](https://github.com/cardog-ai/corgi/issues/30)). Check whether the engine code is filled.
4. **CarsXE sandbox (50-100 credits) with the same EU VINs** to compare with Vincario.
5. **Ask Cardog and Vincario two questions by e-mail:** does an Armenian Visa/Mastercard work, and may we store decoded results per VIN for our own search? Payment from Armenia was not confirmed for any vendor.
6. **Later, when a Chinese-parts dealer joins:** the 2-day parts-catalogs.com demo with one US Camry VIN (`4T1...`) and one BYD VIN. Check whether Toyota is covered and which model code and OEM numbers come back.

Open gaps to keep in mind: UAE (Gulf-spec) VINs were not tested, although the UAE is a main EV source for Armenia. Japanese-market cars use frame numbers like `ZVW30-1234567`, not 17-character VINs, and no free tool for them was tested. The 2026 share of US, EU and Chinese cars among Armenian imports is unknown.

## Conclusion

The real limit is not the decoder but our fitment data. A perfect decode of a Zeekr 001 finds nothing while our database has almost no Zeekr fitment, so money spent on Chinese decoding now buys a nicer question, not more found parts. The free vPIC path, in contrast, lands directly on our strongest data: Toyota/Lexus chassis codes like `ASA44` match TecDoc patterns like `ASA4#` with a simple prefix rule. So the first engineering work is the mapping from vPIC output to our fitment rows, not a vendor contract.

For Chinese cars, the long-term answer is probably not a VIN decoder at all. When Chinese-parts dealers arrive, an EPC that goes VIN → OEM numbers → our cross-refs skips the fitment table, and that is where a paid Chinese catalog earns its price. Until then, the customer confirmation step builds our own China VIN table for free, one confirmed car at a time, and Cardog's free tier covers the rest.
