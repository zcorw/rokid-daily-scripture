import test from 'node:test';
import assert from 'node:assert/strict';
import { buildBiblePages, validateBibleChapter, pageIndexForVerse, pageIndexForVerseRange,
  pageIndexForRange, verseForPage } from '../agent/lib/bible-reader-model.js';

// Invented long/poetic content exercises original-text retention without publication fixtures.
function chapter({ header = '自作の見出し（みだし）😀\r\n', footer = '\n自作の脚注。'.repeat(14), count = 4 } = {}) {
  let text = header;
  const verses = [];
  for (let i = 0; i < count; i++) {
    const value = i === 0 ? '自作の詩題。' : i === 2 ? '－－－' : `第${i}の自作句😀。かな\u3099と家族👨‍👩‍👧‍👦を保持。`.repeat(8);
    const start = text.length;
    text += value + (i % 2 ? '\r\n' : '\n');
    verses.push({ verse: i, verse_id: i, kind: i === 0 ? 'superscription' : i === 2 ? 'omitted' : 'verse',
      label: i === 0 ? '' : i === 1 ? '3' : String(i), text: value, html: '<span>自作</span>',
      index: i, anchor_id: `b19-c3-v${i}`, start_utf16: start, end_utf16: start + value.length, offset_match: 'exact' });
  }
  return { schema_version: 1, lang: 'ja', edition_id: 'self-authored', book_id: 19, chapter: 3,
    book_name: '自作の詩集', text: text + footer, html: '<script>throw new Error("inert source HTML")</script>', verses, acrostic_ranges: [] };
}

test('four-line pages reconstruct every source character, title, reading note and UTF-16 position', () => {
  const source = chapter();
  const pages = buildBiblePages(source);
  assert.equal(pages.map((p) => p.text).join(''), source.text);
  assert.equal(pages.flatMap((p) => p.lines).join(''), source.text);
  assert.match(pages[0].text, /見出し（みだし）😀/);
  let cursor = 0;
  for (const [index, page] of pages.entries()) {
    assert.equal(page.index, index);
    assert(page.lines.length >= 1 && page.lines.length <= 4);
    assert(page.lines.every((line) => typeof line === 'string'));
    assert.equal(page.text, source.text.slice(page.start_utf16, page.end_utf16));
    assert.equal(page.start_utf16, cursor);
    cursor = page.end_utf16;
  }
  assert.equal(cursor, source.text.length);
  assert(!pages.some((p) => p.text.includes('<script>')));
});

test('long poetic chapters retain all 176 source rows with graphemes intact', () => {
  const source = chapter({ count: 176 });
  const pages = buildBiblePages(source);
  assert(pages.length > 176);
  assert.equal(pages.map((p) => p.text).join(''), source.text);
  for (const page of pages) {
    assert(!/^[\udc00-\udfff]/.test(page.text), 'page cannot start inside an emoji surrogate pair');
    assert(!/[\ud800-\udbff]$/.test(page.text), 'page cannot end inside an emoji surrogate pair');
    for (const line of page.lines) assert(!line.startsWith('\u3099'));
  }
});

test('numeric verse identity locates verse zero, an omitted verse and a first-verse chapter label', () => {
  const source = chapter(), pages = buildBiblePages(source);
  for (const verse of source.verses) {
    const index = pageIndexForVerse(pages, source, verse.verse);
    assert(pages[index].start_utf16 <= verse.start_utf16 && pages[index].end_utf16 > verse.start_utf16);
    assert.equal(pageIndexForVerse(pages, source, verse), index);
  }
  assert.equal(source.verses[1].label, '3');
  assert.notEqual(pageIndexForVerse(pages, source, 1), pageIndexForVerse(pages, source, 3));
  assert.throws(() => pageIndexForVerse(pages, source, 999), { code: 'NO_VERSE' });
});

test('range positioning chooses the first overlapping page and rejects forged or split-surrogate offsets', () => {
  const source = chapter(), pages = buildBiblePages(source);
  assert.equal(pageIndexForVerseRange(pages, source, 1, 3), pageIndexForVerse(pages, source, 1));
  assert.throws(() => pageIndexForVerseRange(pages, source, 3, 1), { code: 'INVALID_TARGET' });
  assert.throws(() => pageIndexForVerseRange(pages, source, 1, 99), { code: 'NO_VERSE' });
  const boundary = pages[1].start_utf16;
  assert.equal(pageIndexForRange(pages, { start_utf16: boundary, end_utf16: boundary + 1 }), 1);
  const surrogate = source.text.indexOf('😀') + 1;
  assert.throws(() => pageIndexForRange(pages, { start_utf16: surrogate, end_utf16: surrogate + 1 }), { code: 'INVALID_TARGET' });
  assert.throws(() => pageIndexForVerse(pages, source, { ...source.verses[1], start_utf16: source.verses[1].start_utf16 + 1 }), { code: 'INVALID_TARGET' });
});

test('page-to-verse mapping keeps the current verse through long spans, headings and end notes', () => {
  const source = chapter({ header: '自作の長い見出し。'.repeat(40) + '\n' }), pages = buildBiblePages(source);
  assert.equal(verseForPage(pages, source, 0).verse, 0, 'a header-only page points to the first real source row');
  const verse = source.verses[1];
  const within = pages.findIndex((page) => page.start_utf16 > verse.start_utf16 && page.start_utf16 < verse.end_utf16);
  assert(within >= 0);
  assert.equal(verseForPage(pages, source, within).verse, 1);
  assert.equal(verseForPage(pages, source, pages.length - 1).verse, 3, 'end notes retain the nearest previous real verse');
  assert.throws(() => verseForPage(pages, source, -1), { code: 'INVALID_PAGE' });
});

test('verified whitespace and acrostic ranges preserve the displayed full chapter rather than projecting it away', () => {
  const source = chapter({ header: '', footer: '', count: 1 });
  source.text = '自作😀\nא [アーレフ]\n続き。';
  const headingStart = source.text.indexOf('א'), headingEnd = source.text.indexOf('\n', headingStart);
  source.acrostic_ranges = [{ start_utf16: headingStart, end_utf16: headingEnd, text: source.text.slice(headingStart, headingEnd) }];
  source.verses[0] = { ...source.verses[0], text: '自作😀続き。', start_utf16: 0, end_utf16: source.text.length, offset_match: 'acrostic' };
  const pages = buildBiblePages(source);
  assert.equal(pages.map((page) => page.text).join(''), source.text);
  assert.match(pages.map((page) => page.text).join(''), /א \[アーレフ\]/);
  source.text = '自作😀\u0085続き。'; source.acrostic_ranges = [];
  source.verses[0] = { ...source.verses[0], end_utf16: source.text.length, offset_match: 'whitespace' };
  assert.equal(buildBiblePages(source).map((page) => page.text).join(''), source.text);
});

test('malformed chapters, overlapping spans, invalid layouts and inconsistent pages fail explicitly', () => {
  for (const mutate of [(c) => { c.verses[1].start_utf16 = 0; }, (c) => { c.verses[1].verse = 0; },
    (c) => { c.verses[1].anchor_id = 'wrong'; }, (c) => { c.verses[1].text = 'not the source text'; },
    (c) => { c.acrostic_ranges = [{ start_utf16: 0, end_utf16: 1, text: 'wrong' }]; }]) {
    const source = chapter(); mutate(source);
    assert.throws(() => validateBibleChapter(source), { code: 'INVALID_DATA' });
  }
  const source = chapter();
  for (const options of [{ columns: 0 }, { lines: 0 }, { lines: 1.5 }, { columns: Infinity }]) {
    assert.throws(() => buildBiblePages(source, options), { code: 'INVALID_LAYOUT' });
  }
  const pages = buildBiblePages(source); pages[0].text += 'invented';
  assert.throws(() => pageIndexForVerse(pages, source, 1), { code: 'INVALID_DATA' });
});
