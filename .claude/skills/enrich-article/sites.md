# Sites checked for enrichment research

Part of the `enrich-article` skill. Read this file before you use any site
that is not in the short list in `SKILL.md`.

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
| ecat.kavoparts.com | brand_catalog | 2026-11-26 | KAVO PARTS e-catalogue; robots.txt has no Disallow rules; OE numbers, fitment, product photos |
| kavoparts.com | brand_catalog | 2026-11-26 | robots allows all except admin/export paths; General Terms (PDF) are a sales contract with no bot ban |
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
