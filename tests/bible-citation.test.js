import test from 'node:test';
import assert from 'node:assert/strict';
import { extractCitations, citationsForDailyPage } from '../agent/lib/bible-citation.js';
import { buildReadingPages } from '../agent/lib/reader-model.js';
import { highlightLineFields } from '../agent/lib/agent-layout.js';

test('extractCitations parses Chinese and Japanese parenthesized citations accurately', () => {
  const zh = extractCitations('测试段落（林前3:1），又见（申7:1-3；赛37:36,37）和（创1:27；2:7-9）。');
  assert.deepEqual(zh.map((c) => [c.book_id, c.chapter, c.verses, c.label]), [
    [46, 3, [1], '林前3:1'],
    [5, 7, [1, 2, 3], '申7:1-3'],
    [23, 37, [36, 37], '赛37:36,37'],
    [1, 1, [27], '创1:27'],
    [1, 2, [7, 8, 9], '创2:7-9'],
  ]);
  for (const c of zh) assert(c.end > c.start);

  const ja = extractCitations('テスト（コリ一 3:1）と（申 7:1-3。イザ 37:36，37）および（創 1:27; 2:7-9）。');
  assert.deepEqual(ja.map((c) => [c.book_id, c.chapter, c.verses, c.label]), [
    [46, 3, [1], 'コリ一 3:1'],
    [5, 7, [1, 2, 3], '申 7:1-3'],
    [23, 37, [36, 37], 'イザ 37:36，37'],
    [1, 1, [27], '創 1:27'],
    [1, 2, [7, 8, 9], '創 2:7-9'],
  ]);
});

test('extractCitations handles single-chapter books, footnotes, commentary notes and ignores non-Bible parens', () => {
  const text = '（约三1）（约二9-11）（犹20,21）（弗4:13及脚注）（见《精读本》注释：太6:12“罪”；路11:4“人”）（未满18岁）（1）（WHO）';
  const list = extractCitations(text);
  assert.deepEqual(list.map((c) => [c.book_id, c.chapter, c.verses, text.slice(c.start, c.end)]), [
    [64, 1, [1], '约三1'],
    [63, 1, [9, 10, 11], '约二9-11'],
    [65, 1, [20, 21], '犹20,21'],
    [49, 4, [13], '弗4:13'],
    [40, 6, [12], '太6:12'],
    [42, 11, [4], '路11:4'],
  ]);
  const jaSingle = extractCitations('（ヨハ三 1）（ユダ 20，21）（列王第一 2:10，脚注と比較。）（2）');
  assert.deepEqual(jaSingle.map((c) => [c.book_id, c.chapter, c.verses]), [
    [64, 1, [1]],
    [65, 1, [20, 21]],
    [11, 2, [10]],
  ]);
});

test('citationsForDailyPage maps citations across wrapped lines and bare reference section', () => {
  const record = {
    schema_version: 1, date: '2026-12-10', language: 'zh-CN',
    scripture: { text: '这是自创每日经文。', reference: '林前14:20' },
    commentary: { paragraphs: [{ text: '第一句包含引用（诗15:1），接着还有第二处引用（约3:16；罗8:28）。' }] },
  };
  const pages = buildReadingPages(record, { columns: 22, lines: 10 });
  assert.equal(citationsForDailyPage(pages, 0, record).length, 0);
  const refCites = citationsForDailyPage(pages, 1, record);
  assert.equal(refCites.length, 1);
  assert.equal(refCites[0].book_id, 46);
  assert.equal(refCites[0].chapter, 14);
  assert.deepEqual(refCites[0].verses, [20]);

  const commCites = citationsForDailyPage(pages, 2, record);
  assert.equal(commCites.length, 3);
  assert.deepEqual(commCites.map((c) => pages[2].text.slice(c.start, c.end)), ['诗15:1', '约3:16', '罗8:28']);
});

test('highlightLineFields slices exact UTF-16 spans across multi-line ranges and clears unused slots', () => {
  const rawLines = ['前文（诗15:\n', '1）后文\n'];
  const fields = highlightLineFields(rawLines, 100, [{ start: 103, end: 109 }]);
  assert.equal(fields.line1Pre, '前文（');
  assert.equal(fields.line1Hl, '诗15:');
  assert.equal(fields.line1Post, '');
  assert.equal(fields.line2Pre, '');
  assert.equal(fields.line2Hl, '1');
  assert.equal(fields.line2Post, '）后文');
  for (let i = 3; i <= 16; i++) {
    assert.equal(fields[`line${i}Pre`], '');
    assert.equal(fields[`line${i}Hl`], '');
    assert.equal(fields[`line${i}Post`], '');
  }
});
