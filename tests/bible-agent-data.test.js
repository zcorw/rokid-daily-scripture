import test from 'node:test';
import assert from 'node:assert/strict';
import { createBibleDataSource, BibleDataError } from '../agent/lib/bible-data-source.js';

// All text is invented; these fixtures contain no source publication passages.
function chapter(lang = 'ja') {
  const texts = ['自作の題。', '原文😀は保持。', '－－－'];
  const text = texts.join('\n');
  let offset = 0;
  return {
    schema_version: 1, lang, edition_id: `self-authored-${lang}`, book_id: 19, book_name: '自作の詩集',
    chapter: 3, source_chapter_id: 3, text, html: '<script>throw new Error("inert data")</script>',
    pre_text: '', post_text: '', source: { sqlite_sha256: 'a'.repeat(64) }, acrostic_ranges: [], target: null,
    verses: texts.map((value, index) => {
      const start = offset; offset += value.length + 1;
      return { verse: index, verse_id: index, kind: index === 0 ? 'superscription' : index === 2 ? 'omitted' : 'verse',
        label: index === 0 ? '' : index === 1 ? '3' : '2', index, anchor_id: `b19-c3-v${index}`,
        text: value, html: `<span>${value}</span>`, start_utf16: start, end_utf16: start + value.length, offset_match: 'exact' };
    }),
  };
}
const books = (lang = 'ja') => ({ lang, edition: { edition_id: `self-authored-${lang}`, title: '自作聖書資料', revision: 'self-authored' },
  books: [{ book_id: 19, name: '自作の詩集', section: 'self-authored', chapter_count: 3, verse_row_count: 3 }] });
const config = { apiUrl: 'https://bible.example.test/', requestTimeoutMs: 1000 };
const response = (body, status = 200) => ({ status, async json() { return body; } });
const clone = (value) => structuredClone(value);

test('Bible client returns complete validated source objects from the configured endpoints', async () => {
  const calls = [], sourceBooks = books('zh-CN'), sourceChapter = chapter('zh-CN');
  const client = createBibleDataSource({ config, fetchImpl: async (url, options) => {
    calls.push([url, options]); return response(url.includes('/bible/books?') ? sourceBooks : sourceChapter);
  } });
  assert.equal(await client.readBooks('zh-CN'), sourceBooks);
  assert.equal(await client.readChapter(19, 3, 'zh-CN'), sourceChapter);
  assert.equal(calls[0][0], 'https://bible.example.test/bible/books?lang=zh-CN');
  assert.equal(calls[1][0], 'https://bible.example.test/bible/chapter?book=19&chapter=3&lang=zh-CN');
  assert.equal(sourceChapter.verses[1].label, '3');
  assert.equal(sourceChapter.verses[0].verse_id, 0);
  assert.match(sourceChapter.html, /<script>/);
});

test('Bible client can run without a global URL or AbortController implementation', async () => {
  const originalUrl = globalThis.URL;
  const originalAbort = globalThis.AbortController;
  try {
    globalThis.URL = undefined;
    globalThis.AbortController = undefined;
    const calls = [];
    const client = createBibleDataSource({ config, AbortControllerImpl: undefined,
      fetchImpl: async (url) => { calls.push(url); return response(books()); } });
    assert.equal((await client.readBooks('ja')).lang, 'ja');
    assert.equal(calls.length, 1);
    const withoutAbort = createBibleDataSource({ config, AbortControllerImpl: null,
      fetchImpl: async (_url, options) => { assert.deepEqual(options, {}); return response(books()); } });
    await withoutAbort.readBooks('ja');
  } finally { globalThis.URL = originalUrl; globalThis.AbortController = originalAbort; }
});

test('invalid language, book and chapter parameters fail before fetching', async () => {
  let reads = 0;
  const client = createBibleDataSource({ config, fetchImpl: async () => { reads++; return response({}); } });
  await assert.rejects(client.readBooks('en'), { code: 'INVALID_LANGUAGE' });
  for (const book of [0, 67, '19', 1.5, NaN]) await assert.rejects(client.readChapter(book, 3, 'ja'), { code: 'INVALID_BOOK' });
  for (const number of [0, -1, '3', NaN, 1.5]) await assert.rejects(client.readChapter(19, number, 'ja'), { code: 'INVALID_CHAPTER' });
  assert.equal(reads, 0);
});

test('malformed, credentialed or non-HTTPS configuration fails only when Bible data is requested', async () => {
  for (const apiUrl of [undefined, '', 'http://example.test', 'https://', 'https://user:secret@example.test/', 'https://example.test/?secret=a', 'https://example.test/#fragment', 'https://a..example.test/', 'https://example.test:99999/']) {
    const client = createBibleDataSource({ config: { apiUrl } });
    await assert.rejects(client.readBooks('ja'), { code: 'CONFIG' });
  }
  const timeout = createBibleDataSource({ config: { ...config, requestTimeoutMs: 0 } });
  await assert.rejects(timeout.readBooks('ja'), { code: 'CONFIG' });
});

test('legacy bundled daily configuration can construct the optional Bible client without an API URL', async () => {
  let client;
  assert.doesNotThrow(() => { client = createBibleDataSource({ config: { mode: 'bundled', apiUrl: '' } }); });
  assert.equal(typeof client.readBooks, 'function');
  assert.equal(typeof client.readChapter, 'function');
  await assert.rejects(client.readChapter(19, 3, 'ja'), { code: 'CONFIG' });
});

test('HTTP missing, invalid-request, integrity and unavailable errors remain distinct and safe', async () => {
  for (const [status, serverCode, expected] of [[404, 'NO_BOOK', 'NO_BOOK'], [404, 'NO_CHAPTER', 'NO_CHAPTER'],
    [404, 'NO_EDITION', 'NO_EDITION'], [400, 'INVALID_BOOK', 'INVALID_BOOK'], [502, 'BIBLE_INTEGRITY_ERROR', 'INVALID_DATA'], [503, 'D1_READ_FAILED', 'SERVICE']]) {
    const client = createBibleDataSource({ config, fetchImpl: async () => response({ error: { code: serverCode, message: 'private backend details' } }, status) });
    await assert.rejects(client.readChapter(19, 3, 'ja'), (error) => error.code === expected && error.status === status && !error.message.includes('private backend'));
  }
});

test('network failures, malformed JSON and missing fetch are different error categories', async () => {
  const network = createBibleDataSource({ config, fetchImpl: async () => { throw new Error('secret network path'); } });
  await assert.rejects(network.readBooks('ja'), (error) => error instanceof BibleDataError && error.code === 'NETWORK' && !error.message.includes('secret'));
  const badJson = createBibleDataSource({ config, fetchImpl: async () => ({ status: 200, async json() { throw new SyntaxError('private raw body'); } }) });
  await assert.rejects(badJson.readBooks('ja'), { code: 'INVALID_DATA' });
  const absent = createBibleDataSource({ config, fetchImpl: null });
  await assert.rejects(absent.readBooks('ja'), { code: 'NETWORK' });
});

test('timeout rejects even without native abort and clears its timer after success or failure', async () => {
  const timers = new Map(); let serial = 0, aborts = 0;
  const timerOptions = {
    setTimeoutFn(fn) { const id = ++serial; timers.set(id, fn); return id; },
    clearTimeoutFn(id) { timers.delete(id); },
  };
  class AbortStub { constructor() { this.signal = {}; } abort() { aborts++; throw new Error('host abort failed'); } }
  const pending = createBibleDataSource({ config, ...timerOptions, AbortControllerImpl: AbortStub, fetchImpl: async () => new Promise(() => {}) });
  const waiting = pending.readChapter(19, 3, 'ja');
  const rejected = assert.rejects(waiting, { code: 'TIMEOUT' });
  [...timers.values()][0]();
  await rejected;
  assert.equal(aborts, 1);
  assert.equal(timers.size, 0);
  const success = createBibleDataSource({ config, ...timerOptions, AbortControllerImpl: null, fetchImpl: async () => response(books()) });
  await success.readBooks('ja');
  assert.equal(timers.size, 0);
});

test('catalog rejects a wrong language, duplicate IDs, invalid names and a malformed edition', async () => {
  const invalid = [];
  invalid.push(books('zh-CN'));
  const duplicate = books(); duplicate.books.push(clone(duplicate.books[0])); invalid.push(duplicate);
  const emptyName = books(); emptyName.books[0].name = ''; invalid.push(emptyName);
  const noEdition = books(); noEdition.edition = null; invalid.push(noEdition);
  for (const value of invalid) {
    const client = createBibleDataSource({ config, fetchImpl: async () => response(value) });
    await assert.rejects(client.readBooks('ja'), { code: 'INVALID_DATA' });
  }
});

test('chapter validation rejects wrong identity, corrupted offsets, reversed verses and a forged target', async () => {
  const changes = [(c) => { c.lang = 'zh-CN'; }, (c) => { c.book_id = 1; }, (c) => { c.chapter = 4; },
    (c) => { c.verses[1].start_utf16++; }, (c) => { c.verses.reverse(); },
    (c) => { c.source.sqlite_sha256 = 'not-a-hash'; }, (c) => { c.verses[1].label = 3; },
    (c) => { c.target = { ...c.verses[1], end_utf16: c.verses[1].end_utf16 + 1 }; }];
  for (const mutate of changes) {
    const value = chapter(); mutate(value);
    const client = createBibleDataSource({ config, fetchImpl: async () => response(value) });
    await assert.rejects(client.readChapter(19, 3, 'ja'), { code: 'INVALID_DATA' });
  }
});

test('explicit edition requests reject mismatched response identities, invalid IDs and duplicate discovery records', async () => {
  const entry = { ...books().edition, lang: 'ja', is_default: true };
  const client = createBibleDataSource({ config, fetchImpl: async (url) =>
    response(url.includes('/editions?') ? { editions: [entry, entry] } : url.includes('/books?') ? books() : chapter()) });
  await assert.rejects(client.readEditions('ja'), { code: 'INVALID_DATA' });
  await assert.rejects(client.readBooks('ja', 'different'), { code: 'INVALID_DATA' });
  await assert.rejects(client.readChapter(19, 3, 'ja', 'different'), { code: 'INVALID_DATA' });
  await assert.rejects(client.readChapter(19, 3, 'ja', 'a&lang=en'), { code: 'INVALID_EDITION' });
});

test('a cached language default cannot satisfy an invalid explicit edition', async () => {
  const client = createBibleDataSource({ config, bilingualPrefetch: true, fetchImpl: async (url) => {
    const lang = new URL(url).searchParams.get('lang');
    return response(url.includes('/books?') ? books(lang) : chapter(lang));
  } });
  await client.readBooks('ja');
  await client.readChapter(19, 3, 'ja');
  for (const id of ['', ['self-authored-ja']]) {
    await assert.rejects(client.readBooks('ja', id), { code: 'INVALID_EDITION' });
    await assert.rejects(client.readChapter(19, 3, 'ja', id), { code: 'INVALID_EDITION' });
  }
});
