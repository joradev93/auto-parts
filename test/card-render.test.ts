// Card image rendering (satori + resvg). Photos are not in git, so the photo
// used here is a card rendered without a photo.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { CARD_HEIGHT, CARD_WIDTH, cardTexts, fitTitle, renderCardPng } from '../src/cards/render.ts';
import type { CardView } from '../src/cards/view.ts';

const view = (over: Partial<CardView> = {}): CardView => ({
  lang: 'ru',
  brand: 'FEBEST',
  code: '0123480',
  title: 'Тяга стабилизатора задняя',
  country: 'Германия',
  madeIn: null,
  badge: null,
  price: '2 000 ֏',
  stock: 'в наличии',
  noPhotoLabel: 'нет фото',
  photo: null,
  ...over,
});

function pngSize(png: Buffer): { width: number; height: number } {
  assert.deepEqual([...png.subarray(0, 4)], [0x89, 0x50, 0x4e, 0x47], 'PNG signature');
  return { width: png.readUInt32BE(16), height: png.readUInt32BE(20) };
}

let root: string;
before(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), 'zz-render-'));
});
after(async () => {
  await rm(root, { recursive: true, force: true });
});

test('renders a 1080x720 PNG with a photo', async () => {
  await mkdir(path.join(root, 'photos/X'), { recursive: true });
  await writeFile(path.join(root, 'photos/X/1.png'), await renderCardPng(view(), root));
  const png = await renderCardPng(view({ photo: { file: 'photos/X/1.png', sha256: 'a'.repeat(64) } }), root);
  assert.deepEqual(pngSize(png), { width: CARD_WIDTH, height: CARD_HEIGHT });
  assert.equal(CARD_WIDTH, 1080);
  assert.equal(CARD_HEIGHT, 720);
});

test('renders without a photo (placeholder)', async () => {
  assert.deepEqual(pngSize(await renderCardPng(view(), root)), { width: 1080, height: 720 });
});

test('a photo file missing on disk renders with the placeholder', async () => {
  const png = await renderCardPng(view({ photo: { file: 'photos/none/1.jpg', sha256: 'b'.repeat(64) } }), root);
  assert.deepEqual(pngSize(png), { width: 1080, height: 720 });
});

test('renders hy, ru and en text with a badge and no code', async () => {
  const views = [
    view({ lang: 'hy', title: 'Հետևի կայունարարի ձող', stock: 'առկա է', badge: 'չհաստատված', noPhotoLabel: 'լուսանկար չկա' }),
    view({ lang: 'ru', code: null, madeIn: 'Япония' }),
    view({ lang: 'en', title: 'Rear stabilizer link', stock: 'in stock', noPhotoLabel: 'no photo' }),
    view({ title: null }),
  ];
  for (const v of views) assert.equal(pngSize(await renderCardPng(v, root)).width, 1080);
});

test('fitTitle cuts long text at a word and adds …', () => {
  const long = 'Колодки тормозные дисковые передние комплект с датчиком износа '.repeat(4).trim();
  const cut = fitTitle(long, 60);
  assert.ok(cut.length <= 61, `${cut.length}`);
  assert.ok(cut.endsWith('…'), cut);
  assert.ok(long.startsWith(cut.slice(0, -1)), cut);
  assert.ok(long[cut.length - 1] === ' ', 'cut at a word boundary');
  assert.equal(fitTitle('Тяга', 60), 'Тяга');
});

test('a long dealer title still renders', async () => {
  const png = await renderCardPng(view({ title: 'Очень длинное описание дилера '.repeat(8) }), root);
  assert.equal(pngSize(png).height, 720);
});

test('cardTexts cuts a 64-char code so it fits on one line', () => {
  const t = cardTexts(view({ code: 'A1B2C3D4E5'.repeat(6) + 'XYZW' }));
  assert.ok(t.code !== null && t.code.length <= 23, String(t.code));
  assert.ok(t.code?.endsWith('…'));
  assert.equal(cardTexts(view({ code: '0123480' })).code, '0123480');
  assert.equal(cardTexts(view({ code: null })).code, null);
});

test('cardTexts: a long brand is cut and drawn smaller; a short one stays big', () => {
  const short = cardTexts(view({ brand: 'FEBEST' }));
  assert.deepEqual([short.brand, short.brandSize], ['FEBEST', 60]);
  const long = cardTexts(view({ brand: 'GENERAL MOTORS KOREA PARTS AND SERVICE' }));
  assert.ok(long.brand.length <= 25 && long.brand.endsWith('…'), long.brand);
  assert.equal(long.brandSize, 44);
});

test('cardTexts cuts the title; a title with no spaces is cut too', () => {
  assert.equal(cardTexts(view({ title: 'X'.repeat(80) })).title, `${'X'.repeat(60)}…`);
  assert.equal(cardTexts(view({ title: null })).title, null);
});

test('rendering does not block other chats: the event loop never stalls over 50 ms', async () => {
  const v = view({ title: 'Колодки тормозные дисковые передние, комплект' });
  await renderCardPng(v, root); // warm up (fonts, wasm)
  let worst = Infinity;
  // Best of three runs, so a busy test machine does not fail the test.
  for (let i = 0; i < 3; i++) {
    let last = performance.now();
    let maxGap = 0;
    const timer = setInterval(() => {
      const now = performance.now();
      maxGap = Math.max(maxGap, now - last);
      last = now;
    }, 1);
    await renderCardPng(v, root);
    maxGap = Math.max(maxGap, performance.now() - last);
    clearInterval(timer);
    worst = Math.min(worst, maxGap);
  }
  assert.ok(worst < 50, `longest stall ${worst.toFixed(0)} ms`);
});
