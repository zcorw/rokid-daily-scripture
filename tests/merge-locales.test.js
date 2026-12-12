import test from 'node:test';
import assert from 'node:assert/strict';
import { mergeLocales } from '../scripts/merge-locales.mjs';

// Synthetic source content only; never copies publication text.
function entry(language, date = '2026-01-01') {
  return { key: date, base64: false, value: JSON.stringify({ schema_version: 1, date, language,
    date_label: '自创日期标题', scripture: { text: '自创经文。\n第二行。', reference: '虚构 1:1', reference_note: '注记' },
    commentary: { paragraphs: [{ text: '自创解说。', xhtml: '<p>自创解说。</p>' }] },
    source: { epub_sha256: 'synthetic', publication: { edition_year: Number(date.slice(0, 4)), language }, document_path: 'invented.xhtml' } }) };
}

test('merge preserves complete source objects, sorts dates and retains ISO keys', () => {
  const ja = [entry('ja', '2026-01-02'), entry('ja')], zh = [entry('zh-CN'), entry('zh-CN', '2026-01-02')];
  const before = JSON.stringify([ja, zh]);
  const merged = mergeLocales(ja, zh);
  assert.deepEqual(merged.map((e) => e.key), ['2026-01-01', '2026-01-02']);
  for (const value of merged) {
    const record = JSON.parse(value.value);
    assert.equal(record.schema_version, 2); assert.equal(record.date, value.key); assert.equal(value.base64, false);
    for (const [lang, original] of [['ja', ja], ['zh-CN', zh]]) {
      assert.deepEqual(record.locales[lang], JSON.parse(original.find((e) => e.key === value.key).value));
    }
  }
  assert.equal(JSON.stringify([ja, zh]), before);
});

test('date coverage differences abort merging without fabricating a language', () => {
  assert.throws(() => mergeLocales([entry('ja')], [entry('zh-CN', '2026-01-02')]), /coverage differs/);
  assert.throws(() => mergeLocales([], [entry('zh-CN')]), /Empty ja/);
});

test('duplicate keys, wrong language, wrong source year and invalid dates are rejected', () => {
  const badYear = entry('ja'); const value = JSON.parse(badYear.value); value.source.publication.edition_year = 2025; badYear.value = JSON.stringify(value);
  for (const ja of [[entry('ja'), entry('ja')], [entry('zh-CN')], [badYear], [entry('ja', '2026-02-29')]]) {
    assert.throws(() => mergeLocales(ja, [entry('zh-CN')]));
  }
});
