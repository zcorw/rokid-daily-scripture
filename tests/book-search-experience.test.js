import test from 'node:test';
import assert from 'node:assert/strict';
import { createLibraryExperience } from '../agent/lib/library-experience.js';
import { READING_HISTORY_KEY } from '../agent/lib/reading-history.js';

// Only catalog titles and self-authored text. No publication paragraphs in fixtures.
const titles = { 5: ['申命记', '申命記'], 40: ['马太福音', 'マタイによる福音書'],
  43: ['约翰福音', 'ヨハネによる福音書'], 62: ['约翰一书', 'ヨハネの第一の手紙'],
  63: ['约翰二书', 'ヨハネの第二の手紙'], 64: ['约翰三书', 'ヨハネの第三の手紙'] };
function catalog(lang) { return { books: Array.from({ length: 66 }, (_, i) => ({ book_id: i + 1,
  name: titles[i + 1]?.[lang === 'ja' ? 1 : 0] || `自创书 ${i + 1}`, chapter_count: 3 })) }; }
const tick = () => new Promise((resolve) => setImmediate(resolve));
function deferred() { let resolve, reject; const promise = new Promise((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; }
const SEED_HISTORY = JSON.stringify([{ book_id: 5, chapter: 1, pageIndex: 0, offsetUtf16: 0, verse: 1, lang: 'zh-CN', columns: 22, lines: 10, updatedAt: 100 }]);
function harness(overrides = {}) {
  const states = [], voices = [], chapterReads = [], values = new Map([[READING_HISTORY_KEY, SEED_HISTORY]]);
  const experience = createLibraryExperience({ config: { defaultLanguage: 'zh-CN', utcOffsetMinutes: 540 },
    now: () => Date.parse('2026-12-09T01:00:00Z'),
    readRecord: async (date, language) => ({ schema_version: 1, date, language,
      scripture: { text: '完全自创的测试文本。', reference: '自创 1:1' }, commentary: { paragraphs: [{ text: '自创说明。' }] } }),
    readBooks: async (lang) => catalog(lang),
    readChapter: async (...args) => { chapterReads.push(args); throw Error('此测试不加载原文'); },
    preferenceStore: { getItem: (key) => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) },
    createVoiceInput(callbacks) {
      const voice = { callbacks, starts: 0, stops: 0, cancels: 0,
        start() { this.starts++; callbacks.onState('listening'); }, stop() { this.stops++; }, cancel() { this.cancels++; } };
      voices.push(voice); return voice;
    },
    onChange: (state) => states.push(structuredClone(state)), ...overrides,
  });
  return { experience, states, voices, chapterReads, values, last: () => states.at(-1),
    async open() { await experience.start(); experience.handleBack(); await tick(); },
    async final(text) { voices.at(-1).callbacks.onFinal(text); await tick(); },
  };
}

test('catalog starts in canonical order and recording starts only at the explicit header entry', async () => {
  const h = harness(); await h.open(); assert.equal(h.last().bookId, 1); assert.equal(h.voices.length, 0);
  assert(h.last().bookSearchVisible); assert(h.last().historyVisible); h.experience.handleKey('ArrowUp');
  assert.equal(h.last().searchFocused, true); assert.equal(h.last().listRow, -1); assert.equal(h.last().bookId, 1);
  h.experience.handleKey('Enter'); assert.equal(h.voices.length, 1); assert.equal(h.voices[0].starts, 1);
  assert.equal(h.voices[0].callbacks.lang, 'zh-CN'); assert.equal(h.last().mode, 'book-search-listening');
  h.experience.handleKey('Enter'); assert.equal(h.voices[0].stops, 1); assert.equal(h.chapterReads.length, 0);
  h.experience.destroy();
});
test('partial results do not search; final results require a book selection before selecting a chapter', async () => {
  const h = harness(); await h.open(); h.experience.startBookSearch();
  h.voices[0].callbacks.onPartial('约翰'); assert.equal(h.last().mode, 'book-search-listening');
  h.voices[0].callbacks.onState('idle'); await h.final('约翰');
  assert.equal(h.last().mode, 'library-list'); assert.equal(h.last().bookCount, 4); assert.equal(h.last().screen, 'books');
  assert.equal(h.chapterReads.length, 0); assert(h.voices[0].cancels > 0);
  assert.equal(h.values.get(READING_HISTORY_KEY), SEED_HISTORY);
  h.experience.activate(); assert.equal(h.last().screen, 'chapters'); assert.equal(h.chapterReads.length, 0);
  assert.equal(h.values.get(READING_HISTORY_KEY), SEED_HISTORY); h.experience.destroy();
});
test('back clears search results and restores the full canonical catalog before host exit', async () => {
  const h = harness(); await h.open(); h.experience.startBookSearch(); await h.final('约翰福音');
  assert.equal(h.last().bookId, 43); assert(h.experience.canHandleBack());
  assert(h.experience.handleBack()); await tick();
  assert.equal(h.last().bookCount, 66); assert.equal(h.last().bookId, 1); assert.equal(h.last().searchText, '');
  assert.equal(h.experience.canHandleBack(), false); assert.equal(h.experience.handleBack(), false); h.experience.destroy();
});
test('no match and permission/service failure retain explicit retry without changing reading history', async () => {
  const h = harness(); await h.open(); h.experience.startBookSearch(); await h.final('今天天气很好');
  assert.equal(h.last().mode, 'book-search-empty'); assert.equal(h.chapterReads.length, 0);
  h.experience.activate(); assert.equal(h.voices.length, 2);
  h.voices[1].callbacks.onError({ message: '未获得录音权限' }); assert.equal(h.last().mode, 'book-search-error');
  assert.equal(h.values.get(READING_HISTORY_KEY), SEED_HISTORY); assert.match(h.last().notice, /权限/); h.experience.destroy();
});
test('cancel, hide, restart and destroy abort capture and ignore every late callback', async () => {
  for (const action of ['back', 'hide', 'start', 'destroy']) {
    const h = harness(); await h.open(); h.experience.startBookSearch(); const voice = h.voices[0];
    if (action === 'back') { h.experience.handleBack(); await tick(); }
    else if (action === 'start') await h.experience.start();
    else h.experience[action]();
    const count = h.states.length;
    voice.callbacks.onFinal('约翰福音'); voice.callbacks.onPartial('马太'); voice.callbacks.onError(Error('late')); await tick();
    assert(voice.cancels > 0, action); assert.equal(h.states.length, count, action); assert.equal(h.chapterReads.length, 0);
    if (action === 'hide') { h.experience.show(); assert.equal(h.last().mode, 'library-list'); assert.equal(h.last().bookCount, 66); }
    h.experience.destroy();
  }
});
test('late supplemental catalog cannot overwrite a cancelled search and its failure permits current-language matches', async () => {
  const pending = deferred();
  const h = harness({ readBooks: (lang) => lang === 'ja' ? pending.promise : Promise.resolve(catalog(lang)) });
  await h.open(); h.experience.startBookSearch(); h.voices[0].callbacks.onFinal('约翰福音'); await tick();
  assert.equal(h.last().mode, 'book-search-loading'); h.experience.handleBack(); await tick();
  pending.resolve(catalog('ja')); await tick(); assert.equal(h.last().bookCount, 66); assert.equal(h.last().bookId, 1);
  h.experience.destroy();
  const failed = harness({ readBooks: async (lang) => { if (lang === 'ja') throw Error('supplemental catalog unavailable'); return catalog(lang); } });
  await failed.open(); failed.experience.startBookSearch(); await failed.final('马太福音');
  assert.equal(failed.last().mode, 'library-list'); assert.equal(failed.last().bookId, 40); failed.experience.destroy();
});
test('a Chinese search displays candidates in the current Japanese content language', async () => {
  const h = harness({ config: { defaultLanguage: 'ja', utcOffsetMinutes: 540 } });
  await h.open(); h.experience.startBookSearch(); await h.final('约翰福音');
  assert.equal(h.last().selectedLanguage, 'ja'); assert.equal(h.last().line1, 'ヨハネによる福音書'); h.experience.destroy();
});
test('opening a chapter from a search result restores the full catalog and records reading history only on commit', async () => {
  const chapter = (book_id, number, lang) => {
    const text = '自创章正文。';
    return { schema_version: 1, book_id, chapter: number, lang, text,
      verses: [{ verse: 1, verse_id: 0, index: 0, label: '1', kind: 'verse', text, start_utf16: 0, end_utf16: text.length, anchor_id: `b${book_id}-c${number}-v1`, offset_match: 'exact' }] };
  };
  const h = harness({ readChapter: async (id, n, lang) => chapter(id, n, lang) });
  await h.open(); h.experience.startBookSearch(); await h.final('约翰');
  assert.equal(h.last().bookCount, 4);
  h.experience.handleKey('ArrowDown'); assert.equal(h.last().bookId, 62);
  h.experience.activate(); assert.equal(h.last().screen, 'chapters');
  assert.equal(h.last().bookId, 62); assert.equal(h.last().bookCount, 66);
  assert.equal(h.values.get(READING_HISTORY_KEY), SEED_HISTORY);
  await h.experience.activate(); assert.equal(h.last().screen, 'chapter'); assert.equal(h.last().bookId, 62);
  const history = JSON.parse(h.values.get(READING_HISTORY_KEY));
  assert.equal(history[0].book_id, 62); assert.equal(history[0].chapter, 1);
  assert.equal(history[1].book_id, 5);
  h.experience.handleBack(); await tick();
  assert.equal(h.last().bookCount, 66); assert.equal(h.last().bookId, 1); h.experience.destroy();
});

test('voice search uses both preferred catalogs and opens the chosen book in the current edition', async () => {
  const h = harness({
    preferenceStore: { getItem: k => k.endsWith('.zh-CN') ? 'zh-alt' : k.endsWith('.ja') ? 'ja-alt' : null, setItem() {} },
    async readBooks(lang, edition) {
      assert.equal(edition, lang === 'ja' ? 'ja-alt' : 'zh-alt');
      const result = catalog(lang);
      result.books[42].name = lang === 'ja' ? '特別版書名' : '自创别名';
      return { ...result, edition: { edition_id: edition, title: edition } };
    },
  });
  await h.open();
  h.experience.startBookSearch(); await h.final('特別版書名');
  assert.equal(h.last().line1, '自创别名');
  h.experience.activate(); await h.experience.activate();
  assert.deepEqual(h.chapterReads[0], [43, 1, 'zh-CN', 'zh-alt', 'ja-alt']);
  h.experience.destroy();
});
