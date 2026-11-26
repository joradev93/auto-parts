import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cardTitle, codeCandidate, formatAmd, formatCard, hasDigit, isSingleWord, repliedNote } from '../src/bot/format.ts';
import { TEXTS } from '../src/bot/texts.ts';
import { searchResult } from './fixtures/search-result.ts';
import { countryName } from '../src/lib/countries.ts';

test('codeCandidate returns normalized code for code-like text', () => {
  assert.equal(codeCandidate('300-343-5120'), '3003435120');
  assert.equal(codeCandidate('opel astra'), 'OPELASTRA');
  assert.equal(codeCandidate('о-3002'), 'O3002'); // Cyrillic о typed on Russian layout
});

test('codeCandidate rejects too short, too long, commands and real words in other scripts', () => {
  assert.equal(codeCandidate('ab'), null);
  assert.equal(codeCandidate('2006 tiv opel astra kalodka'), null); // 23 chars
  assert.equal(codeCandidate('/help'), null);
  assert.equal(codeCandidate('արգելակ'), null);
  assert.equal(codeCandidate('колодки'), null); // would normalize to 'KOOK' without the letter check
});

test('isSingleWord', () => {
  assert.equal(isSingleWord(' O-3002 '), true);
  assert.equal(isSingleWord('opel astra'), false);
});

test('formatAmd adds thousands separator', () => {
  assert.equal(formatAmd(840), '840 ֏');
  assert.equal(formatAmd(1500), '1 500 ֏');
  assert.equal(formatAmd(150000), '150 000 ֏');
});

test('formatCard ru', () => {
  const r = searchResult({ displayCode: '3003435120', dealerTitle: 'Сигнализатор', priceAmd: 840 });
  assert.equal(formatCard(r, 'ru'), 'MEYLE 3003435120\nСигнализатор\n840 ֏ · в наличии');
});

test('formatCard without title has no empty line', () => {
  const r = searchResult({ brand: 'SAKURA', displayCode: 'A-1190', priceAmd: 1500 });
  assert.equal(formatCard(r, 'en'), 'SAKURA A-1190\n1 500 ֏ · in stock');
});

test('hasDigit tells codes from plain words for the search log', () => {
  assert.equal(hasDigit('3003435120'), true);
  assert.equal(hasDigit('O3002'), true);
  assert.equal(hasDigit('BAREV'), false);
  assert.equal(hasDigit('KALODKA'), false);
});

test('analog card shows the customer code, brand and country, not the dealer code', () => {
  const r = searchResult({
    match: 'analog',
    brand: 'GMB',
    displayCode: '4333009295',
    names: { hy: null, ru: 'Опора шаровая', en: 'Ball joint' },
    brandCountry: 'Japan',
    madeIn: 'Taiwan',
    priceAmd: 12600,
  });
  assert.equal(formatCard(r, 'ru'), '4333009295\nОпора шаровая\nGMB · Япония\nСделано в: Тайвань\n12 600 ֏ · в наличии');
  assert.ok(!formatCard(r, 'hy').includes('01010675'));
});

test('unverified analog card has the badge before the price', () => {
  const r = searchResult({ match: 'analog_unverified', brand: 'GMB', displayCode: '4333009295', priceAmd: 100 });
  assert.equal(formatCard(r, 'en'), `4333009295\nGMB\n${TEXTS.unverifiedBadge.en}\n100 ֏ · in stock`);
});

test('exact card keeps BRAND CODE first and shows the brand country with a label', () => {
  const r = searchResult({ displayCode: '3003435120', names: { hy: 'Տվիչ', ru: 'Датчик', en: 'Sensor' }, brandCountry: 'Germany', dealerTitle: 'Сигнализатор' });
  assert.equal(formatCard(r, 'hy'), `MEYLE 3003435120\nՏվիչ\n${TEXTS.brandCountry.hy}: Գերմանիա\n5 250 ֏ · առկա է`);
});

test('card title: customer language, then ru, then en; dealer title only for exact', () => {
  assert.equal(cardTitle(searchResult({ names: { hy: null, ru: 'Датчик', en: 'Sensor' } }), 'hy'), 'Датчик');
  assert.equal(cardTitle(searchResult({ names: { hy: null, ru: null, en: 'Sensor' } }), 'ru'), 'Sensor');
  assert.equal(cardTitle(searchResult({ dealerTitle: 'Сигнализатор' }), 'en'), 'Сигнализатор');
  assert.equal(cardTitle(searchResult({ match: 'analog', dealerTitle: 'Опора, 66-16-3502040' }), 'ru'), null);
});

test('analog without names has no title line', () => {
  const r = searchResult({ match: 'analog', brand: 'GAZ', displayCode: '3502040123', priceAmd: 100 });
  assert.equal(formatCard(r, 'ru'), '3502040123\nGAZ\n100 ֏ · в наличии');
});

test('country names: translated, unknown stays English', () => {
  assert.equal(countryName('Japan', 'hy'), 'Ճապոնիա');
  assert.equal(countryName('south korea', 'ru'), 'Южная Корея');
  assert.equal(countryName('Japan', 'en'), 'Japan');
  assert.equal(countryName('Atlantis', 'ru'), 'Atlantis');
});

test('vehicle card has no code line', () => {
  const r = searchResult({
    match: 'vehicle',
    displayCode: '',
    brand: 'FEBEST',
    names: { hy: null, ru: 'Опора шаровая', en: 'Ball joint' },
    brandCountry: 'Japan',
    dealerTitle: null,
    priceAmd: 1050,
  });
  assert.equal(formatCard(r, 'ru'), 'Опора шаровая\nFEBEST · Япония\n1 050 ֏ · в наличии');
});

test('repliedNote: our message as one line, prices dropped, long text cut', () => {
  assert.equal(repliedNote('FEBEST\nՍայլենտբլոկ\n3 680 ֏ · առկա է'), '[The customer replied to our message: "FEBEST / Սայլենտբլոկ"]\n');
  assert.equal(repliedNote('3 680 ֏ · առկա է'), '');
  assert.equal(repliedNote(''), '');
  assert.equal(repliedNote('a "quoted" word'), '[The customer replied to our message: "a \'quoted\' word"]\n');
  const long = repliedNote('x'.repeat(500));
  assert.ok(long.length < 260);
});
