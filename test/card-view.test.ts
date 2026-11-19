// What a card image and its caption show, per match kind (leak rules), and the
// cache key built from it. Pure: no DB, no Telegram.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cardCaption, cardHash, cardView } from '../src/cards/view.ts';
import { TEXTS } from '../src/bot/texts.ts';
import { countryName } from '../src/lib/countries.ts';
import { searchResult } from './fixtures/search-result.ts';

test('exact card shows the dealer article and title', () => {
  const view = cardView(searchResult({ match: 'exact', brand: 'MEYLE', displayCode: '300-343-5120', dealerTitle: 'Датчик' }), 'ru');
  assert.equal(view.brand, 'MEYLE');
  assert.equal(view.code, '300-343-5120');
  assert.equal(view.title, 'Датчик');
  assert.equal(view.badge, null);
  assert.equal(view.price, '5 250 ֏');
  assert.equal(view.stock, TEXTS.inStock.ru);
  assert.equal(view.noPhotoLabel, TEXTS.noPhoto.ru);
});

test('analog card shows the customer code and no dealer title', () => {
  // toResult never passes the dealer title or article for an analog; the view
  // must not bring them back from anywhere else either.
  const r = searchResult({ match: 'analog', brand: 'MEYLE', displayCode: '34351165580', dealerTitle: null });
  const view = cardView(r, 'ru');
  assert.equal(view.code, '34351165580');
  assert.equal(view.title, null);
  const shown = JSON.stringify(view) + cardCaption(r, view);
  assert.ok(!shown.includes('300-343-5120'), shown);
});

test('unverified analog gets the short badge on the image and the full warning in the caption', () => {
  const r = searchResult({ match: 'analog_unverified', displayCode: '34351165580' });
  const view = cardView(r, 'ru');
  assert.equal(view.badge, TEXTS.unverifiedShort.ru);
  assert.ok(cardCaption(r, view).endsWith(`\n${TEXTS.unverifiedBadge.ru}`));
});

test('vehicle card has no code; caption starts with the title', () => {
  const r = searchResult({ match: 'vehicle', displayCode: '', names: { hy: null, ru: 'Тяга', en: null } });
  const view = cardView(r, 'ru');
  assert.equal(view.code, null);
  assert.equal(cardCaption(r, view).split('\n')[0], 'Тяга');
});

test('caption: code in <code>, price bold', () => {
  const r = searchResult();
  assert.equal(cardCaption(r, cardView(r, 'ru')), `<code>300-343-5120</code>\n<b>5 250 ֏</b> · ${TEXTS.inStock.ru}`);
});

test('caption escapes HTML', () => {
  const r = searchResult({ match: 'vehicle', displayCode: '', names: { hy: null, ru: 'A & B <x>', en: null } });
  const caption = cardCaption(r, cardView(r, 'ru'));
  assert.ok(caption.includes('A &amp; B &lt;x&gt;'), caption);
  assert.ok(!caption.includes('<x>'), caption);
});

test('caption escapes HTML in the code', () => {
  const r = searchResult({ match: 'analog', displayCode: 'A<B>&1' });
  assert.ok(cardCaption(r, cardView(r, 'ru')).startsWith('<code>A&lt;B&gt;&amp;1</code>'));
});

test('country and madeIn are localized', () => {
  const view = cardView(searchResult({ brandCountry: 'Germany', madeIn: 'Japan' }), 'hy');
  assert.equal(view.country, countryName('Germany', 'hy'));
  assert.equal(view.madeIn, countryName('Japan', 'hy'));
});

test('photo goes into the view with its file and sha256', () => {
  const view = cardView(searchResult({ photo: { id: 1, file: 'photos/X/1.jpg', sha256: 'a'.repeat(64), telegramFileId: 'F' } }), 'ru');
  assert.deepEqual(view.photo, { file: 'photos/X/1.jpg', sha256: 'a'.repeat(64) });
});

test('hash changes with price, language and photo, and is stable', () => {
  const photo = (sha: string) => ({ id: 1, file: 'photos/X/1.jpg', sha256: sha, telegramFileId: null });
  const base = searchResult({ photo: photo('a'.repeat(64)) });
  const h = cardHash(cardView(base, 'ru'));
  assert.match(h, /^[0-9a-f]{64}$/);
  assert.equal(cardHash(cardView(searchResult({ photo: photo('a'.repeat(64)) }), 'ru')), h);
  assert.notEqual(cardHash(cardView({ ...base, priceAmd: 5300 }, 'ru')), h);
  assert.notEqual(cardHash(cardView(base, 'hy')), h);
  assert.notEqual(cardHash(cardView(searchResult({ photo: photo('b'.repeat(64)) }), 'ru')), h);
});
