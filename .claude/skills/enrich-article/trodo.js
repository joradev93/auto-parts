// trodo.com extractor. Paste the whole file as the `text` of ONE
// javascript_tool call on an open trodo.com page.
// - Product page: opens every vehicle group and model by JavaScript (no
//   screenshots or screen clicks needed) and collects technical info,
//   fitment, OE numbers and the product photo URLs.
// - Search page (/catalogsearch/...): collects product names and fitting positions.
// javascript_tool shows only ~1000 characters of a result. The full text stays
// in window.__e; read the rest with slices in ONE browser_batch:
// window.__e.slice(950, 1900), window.__e.slice(1900, 2850), ...
// Chrome slows timers in background tabs (parallel researchers' tabs are in
// the background) to about one per minute, so waits use MessageChannel
// messages, which are not slowed, instead of setTimeout.
const sleep = (ms) => new Promise((resolve) => {
  const end = Date.now() + ms; const ch = new MessageChannel();
  ch.port1.onmessage = () => (Date.now() >= end ? resolve() : ch.port2.postMessage(0));
  ch.port2.postMessage(0);
});
const clean = (s) => (s || '').replace(/\s*\n\s*/g, ' | ').trim();
// `at` is the real UTC time the page was read: use it as the source's fetched_at.
const out = { at: new Date().toISOString().replace(/\.\d+Z$/, 'Z'), url: location.pathname, title: document.title };
await sleep(1000);

if (/catalogsearch/.test(location.pathname)) {
  // The result list is filled in by JavaScript after load. Wait for products
  // or for the "No products found" text. Empty boxes without titles mean the
  // list is still loading: trodo was slow or limiting requests.
  const noneFound = () => /No products found/i.test(document.body.innerText);
  for (let i = 0; i < 24 && !document.querySelector('a.product-title') && !noneFound(); i++) await sleep(500);
  if (!document.querySelector('a.product-title') && !noneFound()) {
    out.error = 'Search results did not load (only empty boxes). Wait about 1 minute, reload this search page and run trodo.js once more. If still empty, skip this trodo search and add a note.';
  }
  out.none = noneFound();
  // One line per product: name ; fitting position. The side and axle are shown
  // in the list, so a product page is needed only for its fitment. (Product
  // URLs are left out: the tool blocks results that look like URL data.)
  out.results = [...document.querySelectorAll('a.product-title')].map((a) => {
    let c = a.closest('.product-primary');
    for (let i = 0; i < 3 && c && !/Fitting Position/.test(c.innerText); i++) c = c.parentElement;
    const pos = ((c && c.innerText.match(/Fitting Position:\s*([^\n]+)/)) || [])[1] || '-';
    return `${a.innerText.trim()} ; ${pos.trim()}`;
  });
} else {
  // The technical info can appear a few seconds after load (slower in a
  // background tab), so wait for it before reading; an empty `info` means
  // the page had not loaded yet.
  const infoTitles = () => [...document.querySelectorAll('span.title')].filter((s) => /:$/.test(s.innerText.trim()));
  for (let i = 0; i < 16 && !infoTitles().some((s) => /Manufacturer Part Number/.test(s.innerText)); i++) await sleep(500);
  out.info = infoTitles().map((s) => clean(s.parentElement.innerText));
}
// After a click on a search result the address can change while the old page
// stays on screen (the title still says "Search results"). Then nothing here is
// this product's data: stop with a clear error instead of returning empty fields.
const notLoaded = !/catalogsearch/.test(location.pathname)
  && !out.info.length && /search results/i.test(document.title);
if (notLoaded) {
  out.error = 'Product page not loaded. Navigate to this product URL directly (navigate tool), then run trodo.js again.';
} else if (!/catalogsearch/.test(location.pathname)) {
  let C = null;
  for (let i = 0; i < 16 && !(C = document.querySelector('.compatible-vehicles-container')); i++) await sleep(500);
  if (C) {
    // The tool stops a call after 45 s, so work within a time budget. Running
    // the script again on the same page continues where it stopped: open
    // groups and loaded models are skipped (a second click would close them).
    const deadline = Date.now() + 32000;
    const isOpen = (t) => t.parentElement.classList.contains('active');
    const loaded = (t) => /\d{2}\/\d{4}/.test(t.parentElement.querySelector('.toggle-content')?.innerText || '');
    const groups = [...C.querySelectorAll('.title')].filter((t) => !t.closest('.models'));
    for (const t of groups) if (!isOpen(t)) t.click();
    await sleep(1000);
    // Models load one by one by AJAX: click one, wait until its rows appear.
    for (const t of C.querySelectorAll('.models .title')) {
      if (loaded(t)) continue;
      if (Date.now() > deadline) break;
      if (!isOpen(t)) t.click();
      for (let i = 0; i < 25 && !loaded(t); i++) await sleep(150);
    }
    const models = [...C.querySelectorAll('.models .title')];
    const missing = models.filter((t) => !loaded(t)).length;
    // complete:false means: run the script again on this page to load the rest.
    out.models = { total: models.length, loaded: models.length - missing, complete: missing === 0 };
    out.fitment = clean(C.innerText).replace(/^Make \| Model \| Reset \| /, '');
  }
  out.oe = clean(document.querySelector('.content.oe-numbers')?.innerText);
  // Only images whose alt text names this product (other products' thumbnails
  // are on the page too).
  const mpn = (out.info.find((x) => /^Manufacturer Part Number/.test(x)) || '').split(/[\t|]/).pop().trim();
  out.photos = [...new Set([...document.querySelectorAll('img')]
    .filter((i) => mpn && (i.alt || '').includes(mpn))
    .map((i) => i.currentSrc || i.src)
    .filter((s) => /picdn\.trodo\.com\/media\/m2_catalog_cache/.test(s))
    .map((s) => s.split('?')[0]))].slice(0, 4);
}
window.__e = JSON.stringify(out);
`len=${window.__e.length} ` + window.__e.slice(0, 950);
