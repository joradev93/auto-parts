// gutap.am /detail/ page extractor. Paste the whole file as the `text` of ONE
// javascript_tool call on the open /detail/ page. It opens the tabs, expands
// every make and model, and collects compact text: OE numbers, fitment (6
// values per modification), analogs and product photo URLs.
// Chrome slows timers in background tabs (parallel researchers' tabs are in
// the background) to about one per minute, so waits use MessageChannel
// messages, which are not slowed, instead of setTimeout.
const sleep = (ms) => new Promise((resolve) => {
  const end = Date.now() + ms; const ch = new MessageChannel();
  ch.port1.onmessage = () => (Date.now() >= end ? resolve() : ch.port2.postMessage(0));
  ch.port2.postMessage(0);
});
const clean = (s) => s.replace(/\n+/g, ' | ').trim();
// `at` is the real UTC time the page was read: use it as the source's fetched_at.
const out = { at: new Date().toISOString().replace(/\.\d+Z$/, 'Z'), url: location.pathname, title: document.title };

const tab = (id) => document.querySelector(`[data-href="${id}"]`);
if (tab('orignumbers')) { tab('orignumbers').click(); await sleep(1500); }
const oe = document.getElementById('orignumbers');
out.oe = oe ? clean(oe.innerText) : null;

if (tab('applicability')) { tab('applicability').click(); await sleep(2000); }
const A = document.getElementById('applicability');
if (A) {
  // The tool stops a call after 45 s, so work within a time budget. Running
  // the script again on the same page continues where it stopped: open makes
  // and loaded models are skipped (a second click would close them).
  const deadline = Date.now() + 30000;
  const isOpen = (b) => b.querySelector('.icon-plus')?.classList.contains('no-display');
  const loaded = (b) => /л\.с\./.test(b.closest('.card-app__block')?.innerText || '');
  const isModel = (b) => !!b.querySelector('.card-param__model__view');
  for (const b of A.querySelectorAll('.card-app__btn')) {
    if (!isModel(b) && !isOpen(b)) b.querySelector('.card-app__symb')?.click();
  }
  await sleep(1000);
  // Models load one by one by AJAX: click one, wait until its rows appear.
  for (const b of [...A.querySelectorAll('.card-app__btn')].filter(isModel)) {
    if (loaded(b)) continue;
    if (Date.now() > deadline) break;
    if (!isOpen(b)) b.querySelector('.card-app__symb')?.click();
    for (let i = 0; i < 25 && !loaded(b); i++) await sleep(150);
  }
  const models = [...A.querySelectorAll('.card-app__btn')].filter(isModel);
  const missing = models.filter((b) => !loaded(b)).length;
  // complete:false means: run the script again on this page to load the rest.
  out.models = { total: models.length, loaded: models.length - missing, complete: missing === 0 };
  // Each modification is 6 values: modification | hp | fuel/engine code | cc | drive | years.
  // The table header is dropped; MAKE and model lines come before their rows.
  out.fitment = A.innerText.split('\n').map((x) => x.trim())
    .filter((x) => x && x !== '+' && x !== '-' && !/^(Модификация|Мощность, Л\.С\.|Тип \/ Код двигателя|Объем двигателя|Привод|Период выпуска)$/.test(x))
    .join(' | ');
}

const h = [...document.querySelectorAll('h2')].find((x) => /Аналоги/.test(x.innerText));
let box = h; for (let k = 0; k < 4 && box && box.innerText.length < 300; k++) box = box.parentElement;
out.analogs = box ? clean(box.innerText).replace(/\| (В корзину|Проверить цену|0\.0) /g, '| ') : null;

out.photos = [...new Set([...document.querySelectorAll('.card__main_image img')].map((im) => im.currentSrc || im.src)
  .filter((s) => /picture\.new\.by/.test(s)).map((s) => s.split('?')[0]))].slice(0, 6);
// javascript_tool shows only ~1000 characters of a result. Keep the full text
// in window.__e and read the rest with slices in ONE browser_batch:
// window.__e.slice(950, 1900), window.__e.slice(1900, 2850), ...
window.__e = JSON.stringify(out);
`len=${window.__e.length} ` + window.__e.slice(0, 950);
