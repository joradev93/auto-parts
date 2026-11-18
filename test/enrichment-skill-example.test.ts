// The enrich-article skill shows a full example file. Keep it valid, so the
// researcher never copies a format the validator rejects.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { articleRelPath } from '../src/enrichment/paths.ts';
import { validateArticle } from '../src/enrichment/validate.ts';

test('the JSON example in the enrich-article skill is valid', async () => {
  const skill = await readFile('.claude/skills/enrich-article/SKILL.md', 'utf8');
  const block = /```json\n([\s\S]*?)\n```/.exec(skill);
  assert.ok(block, 'SKILL.md has a ```json block');
  const example = JSON.parse(block[1]!);
  assert.deepEqual(validateArticle(example, articleRelPath(example.article.brand, example.article.code_norm)), []);
});
