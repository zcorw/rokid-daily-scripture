import test from 'node:test';
import assert from 'node:assert/strict';
import { createDataSource } from '../agent/lib/data-source.js';
import { createBibleDataSource } from '../agent/lib/bible-data-source.js';
import { buildDisplayBiblePages, displayPageIndexForVerse, displayVerseForPage } from '../agent/lib/bible-reader-model.js';

const tick = () => new Promise((resolve) => setImmediate(resolve));

function dailyPayload(date, lang) {
  return {
    schema_version: 1, date, language: lang,
    scripture: { text: `自创${lang}经文`, reference: '约3:16' },
    commentary: { paragraphs: [{ text: `自创${lang}解说` }] },
  };
}

function bibleBooksPayload(lang) {
  return {
    lang,
    edition: { edition_id: `ed-${lang}`, title: `自创圣经 ${lang}`, revision: '1' },
    books: [{ book_id: 42, name: lang === 'ja' ? 'ルカ' : '路加福音', section: 'NT', chapter_count: 24, verse_row_count: 100 }],
  };
}

function bibleChapterPayload(book_id, chapter, lang) {
  const v0 = '诗篇题记\n';
  const v1 = lang === 'ja' ? '第一節の自作本文。' : '第一节的自创正文。';
  const v2 = lang === 'ja' ? '第二節の自作本文。' : '第二节的自创正文。';
  const text = v0 + v1 + v2;
  return {
    schema_version: 1, book_id, chapter, lang, edition_id: `ed-${lang}`, book_name: '自创', source_chapter_id: 1,
    html: '<p/>', pre_text: '', post_text: '', text,
    source: { sqlite_sha256: 'a'.repeat(64) },
    verses: [
      { verse: 0, verse_id: 0, index: 0, label: '', kind: 'superscription', text: v0.trim(), html: '', start_utf16: 0, end_utf16: v0.trim().length, anchor_id: `b${book_id}-c${chapter}-v0`, offset_match: 'exact' },
      { verse: 1, verse_id: 1, index: 1, label: String(chapter), kind: 'verse', text: v1, html: '', start_utf16: v0.length, end_utf16: v0.length + v1.length, anchor_id: `b${book_id}-c${chapter}-v1`, offset_match: 'exact' },
      { verse: 2, verse_id: 2, index: 2, label: '2', kind: 'verse', text: v2, html: '', start_utf16: v0.length + v1.length, end_utf16: text.length, anchor_id: `b${book_id}-c${chapter}-v2`, offset_match: 'exact' },
    ],
  };
}

test('buildDisplayBiblePages prepends [n] markers to numbered verses only and maps verses cleanly', () => {
  const ch = bibleChapterPayload(42, 8, 'zh-CN');
  const display = buildDisplayBiblePages(ch, { columns: 22, lines: 10 });
  assert.equal(display.text, '诗篇题记\n[1]第一节的自创正文。[2]第二节的自创正文。');
  assert.equal(display.verses[0].verse, 0);
  assert.equal(display.text.slice(display.verses[0].start_utf16, display.verses[0].end_utf16), '诗篇题记');
  assert.equal(display.text.slice(display.verses[1].start_utf16, display.verses[1].end_utf16), '[1]第一节的自创正文。');
  assert.equal(display.text.slice(display.verses[2].start_utf16, display.verses[2].end_utf16), '[2]第二节的自创正文。');
  assert.equal(displayPageIndexForVerse(display, 2), 0);
  assert.equal(displayVerseForPage(display, 0).verse, 0);
});

test('multi-digit verse markers like [50] are never split across wrapped lines', () => {
  const prefix = '一二三四五六七八九十一二三四五六七八九十';
  const v50 = '这是第五十节正文。';
  const ch = {
    schema_version: 1, book_id: 42, chapter: 8, lang: 'zh-CN',
    text: prefix + v50,
    verses: [
      { verse: 49, verse_id: 49, index: 0, label: '49', kind: 'verse', text: prefix, start_utf16: 0, end_utf16: prefix.length, anchor_id: 'b42-c8-v49', offset_match: 'exact' },
      { verse: 50, verse_id: 50, index: 1, label: '50', kind: 'verse', text: v50, start_utf16: prefix.length, end_utf16: prefix.length + v50.length, anchor_id: 'b42-c8-v50', offset_match: 'exact' },
    ],
  };
  const display = buildDisplayBiblePages(ch, { columns: 22, lines: 10 });
  const lines = display.pages.flatMap((p) => p.lines);
  assert(lines.some((line) => line.includes('[50]')), `expected intact [50] in ${JSON.stringify(lines)}`);
});

test('daily data source prefetches sibling language in parallel and serves language switches from cache without extra fetches', async () => {
  const urls = [];
  const read = createDataSource({
    config: { mode: 'api', apiUrl: 'https://example.workers.dev/' },
    bilingualPrefetch: true,
    fetchImpl: async (url) => {
      urls.push(url);
      const parsed = new URL(url);
      return { ok: true, status: 200, json: async () => dailyPayload(parsed.searchParams.get('date'), parsed.searchParams.get('lang')) };
    },
  });
  const ja = await read('2026-12-11', 'ja');
  assert.equal(ja.language, 'ja');
  await tick();
  assert.equal(urls.length, 2, 'fetched both ja and zh-CN in parallel');
  const zh = await read('2026-12-11', 'zh-CN');
  assert.equal(zh.language, 'zh-CN');
  const jaAgain = await read('2026-12-11', 'ja');
  assert.equal(jaAgain.language, 'ja');
  assert.equal(urls.length, 2, 'language switches hit cache with zero additional fetches');
});

test('daily sibling prefetch failure does not break primary load and retries when explicitly requested', async () => {
  let failZh = true;
  const calls = [];
  const read = createDataSource({
    config: { mode: 'api', apiUrl: 'https://example.workers.dev/' },
    bilingualPrefetch: true,
    fetchImpl: async (url) => {
      const lang = new URL(url).searchParams.get('lang');
      calls.push(lang);
      if (lang === 'zh-CN' && failZh) return { ok: false, status: 503, json: async () => ({}) };
      return { ok: true, status: 200, json: async () => dailyPayload('2026-12-11', lang) };
    },
  });
  const ja = await read('2026-12-11', 'ja');
  assert.equal(ja.language, 'ja');
  await tick();
  await assert.rejects(() => read('2026-12-11', 'zh-CN'), (err) => err.code === 'SERVICE');
  failZh = false;
  const zh = await read('2026-12-11', 'zh-CN');
  assert.equal(zh.language, 'zh-CN');
  assert.deepEqual(calls, ['zh-CN', 'ja', 'zh-CN', 'zh-CN']);
});

test('Bible data source prefetches both languages for books and chapters and deduplicates in-flight switches', async () => {
  const urls = [];
  let releaseJaChapter;
  const jaChapterGate = new Promise((resolve) => { releaseJaChapter = resolve; });
  const client = createBibleDataSource({
    config: { apiUrl: 'https://example.workers.dev/' },
    bilingualPrefetch: true,
    fetchImpl: async (url) => {
      urls.push(url);
      const u = new URL(url);
      const lang = u.searchParams.get('lang');
      if (u.pathname === '/bible/books') {
        return { ok: true, status: 200, json: async () => bibleBooksPayload(lang) };
      }
      if (lang === 'ja') await jaChapterGate;
      return { ok: true, status: 200, json: async () => bibleChapterPayload(42, 8, lang) };
    },
  });

  const zhBooks = await client.readBooks('zh-CN');
  assert.equal(zhBooks.lang, 'zh-CN');
  await tick();
  const jaBooks = await client.readBooks('ja');
  assert.equal(jaBooks.lang, 'ja');
  assert.equal(urls.filter((u) => u.includes('/bible/books')).length, 2, 'only two catalog requests total');

  const zhChap = await client.readChapter(42, 8, 'zh-CN');
  assert.equal(zhChap.lang, 'zh-CN');
  // Switch while ja prefetch is still in flight: must share the same in-flight request!
  const jaPromise = client.readChapter(42, 8, 'ja');
  assert.equal(urls.filter((u) => u.includes('/bible/chapter')).length, 2, 'deduplicates in-flight sibling request');
  releaseJaChapter();
  const jaChap = await jaPromise;
  assert.equal(jaChap.lang, 'ja');
  // Switching back to zh-CN hits cache with 0 extra requests
  await client.readChapter(42, 8, 'zh-CN');
  assert.equal(urls.filter((u) => u.includes('/bible/chapter')).length, 2);
});
