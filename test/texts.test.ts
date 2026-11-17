import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Context } from 'grammy';
import { clientLang } from '../src/bot/texts.ts';

const ctxWith = (language_code?: string) => ({ from: { language_code } }) as unknown as Context;

test('clientLang keeps Russian clients in Russian', () => {
  assert.equal(clientLang(ctxWith('ru')), 'ru');
  assert.equal(clientLang(ctxWith('ru-RU')), 'ru');
});

test('clientLang answers in Armenian for every other or missing language', () => {
  assert.equal(clientLang(ctxWith('hy')), 'hy');
  assert.equal(clientLang(ctxWith('en')), 'hy');
  assert.equal(clientLang(ctxWith('en-US')), 'hy');
  assert.equal(clientLang(ctxWith('de')), 'hy');
  assert.equal(clientLang(ctxWith(undefined)), 'hy');
  assert.equal(clientLang({} as Context), 'hy');
});
