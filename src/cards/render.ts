// Draws a card image: a satori tree (flexbox, like JSX without a build step)
// becomes SVG, resvg turns it into a PNG (off the main thread). No browser,
// no network. Fonts ship in ./fonts (Noto Sans + Noto Sans Armenian, SIL
// OFL); the OS fonts are never used, so the image is the same on any machine.
import { readFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { renderAsync } from '@resvg/resvg-js';
import satori from 'satori';
import { TEXTS } from '../bot/texts.ts';
import type { CardView } from './view.ts';

export const CARD_WIDTH = 1080;
export const CARD_HEIGHT = 720;
const TITLE_MAX_CHARS = 60;
// One line of the code at 30 px; the brand fits two lines at the smaller size.
const CODE_MAX_CHARS = 22;
const BRAND_MAX_CHARS = 24;
const BRAND_BIG_MAX_CHARS = 13;

const font = (file: string) => readFileSync(new URL(`./fonts/${file}`, import.meta.url));
const FONTS = [
  { name: 'Noto Sans', data: font('NotoSans-Regular.ttf'), weight: 400 as const, style: 'normal' as const },
  { name: 'Noto Sans', data: font('NotoSans-Bold.ttf'), weight: 700 as const, style: 'normal' as const },
  // Armenian letters and the dram sign.
  { name: 'Noto Sans Armenian', data: font('NotoSansArmenian-Regular.ttf'), weight: 400 as const, style: 'normal' as const },
  { name: 'Noto Sans Armenian', data: font('NotoSansArmenian-Bold.ttf'), weight: 700 as const, style: 'normal' as const },
];

type Style = Record<string, string | number>;
interface Node {
  type: string;
  props: { style?: Style; src?: string; children?: Child | Child[] };
}
type Child = Node | string;

/** satori wants a single child as itself, not as a one-element array. */
function h(type: string, style: Style, ...children: (Child | null | false)[]): Node {
  const list = children.filter((c): c is Child => c !== null && c !== false);
  return { type, props: { style, children: list.length === 0 ? undefined : list.length === 1 ? list[0] : list } };
}

/** Cuts `title` at the last word that fits in `maxChars` and adds "…". */
export function fitTitle(title: string, maxChars: number): string {
  const t = title.trim();
  if (t.length <= maxChars) return t;
  const cut = t.slice(0, maxChars);
  const space = cut.lastIndexOf(' ');
  return `${(space > 0 ? cut.slice(0, space) : cut).trimEnd()}…`;
}

/** Texts as drawn: cut to fit the column, the brand smaller when it is long. */
export function cardTexts(view: CardView): { brand: string; brandSize: number; title: string | null; code: string | null } {
  const brand = fitTitle(view.brand, BRAND_MAX_CHARS);
  const code = view.code === null || view.code.length <= CODE_MAX_CHARS ? view.code : `${view.code.slice(0, CODE_MAX_CHARS)}…`;
  return {
    brand,
    brandSize: brand.length > BRAND_BIG_MAX_CHARS ? 44 : 60,
    title: view.title === null ? null : fitTitle(view.title, TITLE_MAX_CHARS),
    code,
  };
}

/** The photo as a data URI, or null when there is none or the file is missing. */
async function photoUri(view: CardView, photoRoot: string): Promise<string | null> {
  if (!view.photo) return null;
  try {
    const data = await readFile(path.join(photoRoot, view.photo.file));
    const mime = path.extname(view.photo.file).toLowerCase() === '.png' ? 'image/png' : 'image/jpeg';
    return `data:${mime};base64,${data.toString('base64')}`;
  } catch {
    return null;
  }
}

function photoPanel(photo: string | null, noPhotoLabel: string): Node {
  const panel: Style = {
    width: 470, height: 640, display: 'flex', flexDirection: 'column', alignItems: 'center',
    justifyContent: 'center', gap: 28, backgroundColor: '#ffffff', borderRadius: 28,
  };
  if (photo) return h('div', panel, { type: 'img', props: { src: photo, style: { maxWidth: 420, maxHeight: 560, objectFit: 'contain' } } });
  // Placeholder: a plain brake-disc outline and a short label.
  return h('div', panel,
    h('div', { width: 180, height: 180, borderRadius: 90, border: '14px solid #c9d2dc', display: 'flex', alignItems: 'center', justifyContent: 'center' },
      h('div', { width: 56, height: 56, borderRadius: 28, border: '10px solid #c9d2dc' })),
    h('div', { display: 'flex', fontSize: 28, color: '#8a96a3' }, noPhotoLabel),
  );
}

function tree(view: CardView, photo: string | null): Node {
  const t = cardTexts(view);
  const chip: Style = { display: 'flex', fontSize: 24, padding: '6px 16px', borderRadius: 999 };
  return h('div', {
      width: CARD_WIDTH, height: CARD_HEIGHT, display: 'flex', padding: 40, gap: 40, position: 'relative',
      backgroundImage: 'linear-gradient(140deg, #0f2a44 0%, #1b5482 100%)',
      fontFamily: '"Noto Sans", "Noto Sans Armenian"', color: '#ffffff',
    },
    photoPanel(photo, view.noPhotoLabel),
    h('div', { display: 'flex', flexDirection: 'column', justifyContent: 'space-between', flex: 1, paddingTop: 8, paddingBottom: 8 },
      h('div', { display: 'flex', flexDirection: 'column', gap: 18 },
        h('div', { display: 'flex', fontSize: t.brandSize, fontWeight: 700, lineHeight: 1.1 }, t.brand),
        // break-word: a title without spaces still wraps instead of leaving the image.
        t.title !== null && h('div', { display: 'flex', fontSize: 32, lineHeight: 1.3, color: '#dbe8f5', wordBreak: 'break-word' }, t.title),
        (view.country !== null || view.badge !== null) && h('div', { display: 'flex', gap: 12, flexWrap: 'wrap' },
          view.country !== null && h('div', { ...chip, backgroundColor: 'rgba(255,255,255,0.16)' }, view.country),
          view.badge !== null && h('div', { ...chip, borderRadius: 10, backgroundColor: '#ffd34d', color: '#3a2a00' }, view.badge),
        ),
        view.madeIn !== null && h('div', { display: 'flex', fontSize: 24, color: '#9fc3e6' }, `${TEXTS.madeIn[view.lang]}: ${view.madeIn}`),
      ),
      h('div', { display: 'flex', flexDirection: 'column', gap: 10 },
        t.code !== null && h('div', { display: 'flex', fontSize: 30, color: '#9fc3e6', letterSpacing: 2 }, t.code),
        h('div', { display: 'flex', fontSize: 76, fontWeight: 700 }, view.price),
        h('div', { display: 'flex', alignItems: 'center', gap: 10, fontSize: 28, color: '#8ff0b0' },
          h('div', { width: 14, height: 14, borderRadius: 7, backgroundColor: '#8ff0b0' }), view.stock),
      ),
    ),
    // Bottom right: next to the stock line, clear of a long brand at the top.
    h('div', { position: 'absolute', bottom: 50, right: 44, display: 'flex', fontSize: 20, fontWeight: 700, letterSpacing: 6, color: 'rgba(255,255,255,0.55)' }, 'ZAPCHAST'),
  );
}

/** Renders one card image (CARD_WIDTH x CARD_HEIGHT PNG). A missing photo file draws the placeholder. */
export async function renderCardPng(view: CardView, photoRoot: string): Promise<Buffer> {
  const svg = await satori(tree(view, await photoUri(view, photoRoot)) as unknown as Parameters<typeof satori>[0], {
    width: CARD_WIDTH,
    height: CARD_HEIGHT,
    fonts: FONTS,
  });
  // Rasterizing is the slow part: renderAsync runs it off the main thread, so
  // other chats are not blocked while a card is drawn.
  return (await renderAsync(svg, { fitTo: { mode: 'width', value: CARD_WIDTH } })).asPng();
}
