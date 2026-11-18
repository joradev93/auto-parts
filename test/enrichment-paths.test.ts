import { test } from 'node:test';
import assert from 'node:assert/strict';
import { articleRelPath, brandDir, photoRelDir } from '../src/enrichment/paths.ts';

test('brandDir', () => {
  assert.equal(brandDir('meyle'), 'MEYLE');
  assert.equal(brandDir('HYUNDAI/KIA'), 'HYUNDAI_KIA');
  assert.equal(brandDir('H+B JAKOPARTS'), 'H_B_JAKOPARTS');
  assert.equal(brandDir(' blue  print '), 'BLUE_PRINT');
});

test('brandDir transliterates Cyrillic brands', () => {
  assert.equal(brandDir('ГИДРОСИЛА'), 'GIDROSILA');
  assert.equal(brandDir('ТОЧКА ОПОРЫ'), 'TOCHKA_OPORY');
  assert.equal(brandDir('АВТОДЕТАЛЬ-СЕРВИС'), 'AVTODETAL_SERVIS');
  assert.equal(brandDir('ЭНЕРГОМАШ'), 'ENERGOMASH');
});

test('brandDir refuses a brand without letters or digits', () => {
  assert.throws(() => brandDir('---'), /folder name/);
});

test('article and photo paths', () => {
  assert.equal(articleRelPath('HYUNDAI/KIA', '4142132000'), 'articles/HYUNDAI_KIA/4142132000.json');
  assert.equal(photoRelDir('SAKURA', 'A17830'), 'photos/SAKURA/A17830');
});
