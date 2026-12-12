import test from 'node:test';
import assert from 'node:assert/strict';
import { createReadingHistory, MAX_HISTORY_ITEMS, READING_HISTORY_KEY } from '../agent/lib/reading-history.js';
import { createLibraryExperience } from '../agent/lib/library-experience.js';

const catalog = (lang) => ({
  books: Array.from({ length: 66 }, (_, i) => ({
    book_id: i + 1,
    name: `${lang === 'ja' ? '書巻' : '书卷'}${i + 1}`,
    chapter_count: 5,
  })),
});

function makeChapter(book_id, number, lang = 'zh-CN', verseCount = 12) {
  let text = `第${number}章\n`;
  const verses = [];
  for (let v = 1; v <= verseCount; v++) {
    const value = (lang === 'ja' ? `第${v}節の自作テスト文章です。` : `这是第${v}节的自创测试经文内容。`).repeat(8);
    const start = text.length;
    text += value + '\n';
    verses.push({
      verse: v, verse_id: v, index: v - 1, label: String(v), kind: 'verse',
      text: value, start_utf16: start, end_utf16: start + value.length,
      anchor_id: `b${book_id}-c${number}-v${v}`, offset_match: 'exact',
    });
  }
  return { schema_version: 1, book_id, chapter: number, lang, text, verses };
}

const tick = () => new Promise((resolve) => setImmediate(resolve));

function createStore(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    map,
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
  };
}

test('reading history deduplicates same book+chapter, promotes to top, and caps at 10 items', () => {
  const store = createStore();
  let clock = 1000;
  const h = createReadingHistory({ preferenceStore: store, now: () => ++clock });
  assert.equal(h.persistence(), 'device');
  assert.deepEqual(h.list(), []);

  for (let ch = 1; ch <= 12; ch++) {
    assert.equal(h.record({ book_id: ch, chapter: 1, pageIndex: ch - 1, offsetUtf16: ch * 10, verse: ch, lang: 'zh-CN', columns: 22, lines: 10 }), true);
  }
  const after12 = h.list();
  assert.equal(after12.length, MAX_HISTORY_ITEMS);
  assert.equal(after12[0].book_id, 12);
  assert.equal(after12.at(-1).book_id, 3, 'oldest two entries evicted beyond 10');

  // Re-reading book 5 chapter 1 merges into one record and moves it to the top with updated pageIndex.
  assert.equal(h.record({ book_id: 5, chapter: 1, pageIndex: 7, offsetUtf16: 777, verse: 9, lang: 'zh-CN', columns: 22, lines: 10 }), true);
  const merged = h.list();
  assert.equal(merged.length, MAX_HISTORY_ITEMS);
  assert.equal(merged[0].book_id, 5);
  assert.equal(merged[0].chapter, 1);
  assert.equal(merged[0].pageIndex, 7);
  assert.equal(merged.filter((item) => item.book_id === 5 && item.chapter === 1).length, 1);

  // Same book, different chapter is kept as a distinct entry.
  assert.equal(h.record({ book_id: 5, chapter: 2, pageIndex: 2, offsetUtf16: 220, verse: 3, lang: 'zh-CN', columns: 22, lines: 10 }), true);
  const diffChapter = h.list();
  assert.equal(diffChapter.length, MAX_HISTORY_ITEMS);
  assert.equal(diffChapter[0].book_id, 5);
  assert.equal(diffChapter[0].chapter, 2);
  assert.equal(diffChapter[1].book_id, 5);
  assert.equal(diffChapter[1].chapter, 1);

  // Persisted value reloads cleanly in a new instance.
  const reloaded = createReadingHistory({ preferenceStore: store });
  assert.deepEqual(reloaded.list(), diffChapter);
});

test('reading history tolerates corrupted JSON and unavailable storage gracefully', () => {
  const brokenJsonStore = createStore({ [READING_HISTORY_KEY]: '{not-valid-json' });
  const h1 = createReadingHistory({ preferenceStore: brokenJsonStore });
  assert.equal(h1.persistence(), 'device');
  assert.deepEqual(h1.list(), []);
  assert.equal(h1.record({ book_id: 1, chapter: 1, pageIndex: 2, offsetUtf16: 120, verse: 2, lang: 'zh-CN' }), true);
  assert.equal(JSON.parse(brokenJsonStore.map.get(READING_HISTORY_KEY)).length, 1);

  const h2 = createReadingHistory({ preferenceStore: null });
  assert.equal(h2.persistence(), 'session');
  assert.equal(h2.record({ book_id: 2, chapter: 3, pageIndex: 1 }), true);
  assert.equal(h2.list().length, 1);
  assert.equal(h2.record({ book_id: 999, chapter: 1 }), false);
  assert.equal(h2.record({ book_id: 1, chapter: 0 }), false);
});

test('history screen handles empty state, header navigation, deduplication, and exact page resume', async () => {
  const store = createStore();
  const states = [];
  const exp = createLibraryExperience({
    config: { defaultLanguage: 'zh-CN', utcOffsetMinutes: 540 },
    now: () => Date.parse('2026-12-12T01:00:00Z'),
    preferenceStore: store,
    readRecord: async (date, language) => ({
      schema_version: 1, date, language,
      scripture: { text: '每日经文自创正文。', reference: '书卷1 1:1' },
      commentary: { paragraphs: [{ text: '自创解说。' }] },
    }),
    readBooks: async (lang) => catalog(lang),
    readChapter: async (id, n, lang) => makeChapter(id, n, lang),
    onChange: (state) => states.push(structuredClone(state)),
  });
  const last = () => states.at(-1);

  await exp.start();
  exp.handleBack(); await tick();
  assert.equal(last().screen, 'books');
  assert.equal(last().historyVisible, true);
  assert.equal(last().bookId, 1);

  // Header navigation: 1st ArrowUp focuses 语音搜书, 2nd ArrowUp focuses 历史.
  exp.handleKey('ArrowUp');
  assert.equal(last().searchFocused, true);
  assert.equal(last().historyFocused, false);
  exp.handleKey('ArrowUp');
  assert.equal(last().historyFocused, true);
  assert.equal(last().searchFocused, false);

  // Opening empty history shows history-empty; Back returns to books.
  exp.handleKey('Enter');
  assert.equal(last().screen, 'history');
  assert.equal(last().mode, 'history-empty');
  assert.equal(exp.canHandleBack(), true);
  exp.handleBack(); await tick();
  assert.equal(last().screen, 'books');
  assert.equal(last().mode, 'library-list');

  // Read book 3 chapter 2 up to page index 3 (4th page).
  exp.handleKey('ArrowDown'); exp.handleKey('ArrowDown'); // book 3
  exp.activate(); // chapters
  exp.handleKey('ArrowDown'); // chapter 2
  await exp.activate(); // open chapter 2
  assert.equal(last().bookId, 3); assert.equal(last().chapterNumber, 2); assert.equal(last().pageIndex, 0);
  exp.handleKey('ArrowDown'); exp.handleKey('ArrowDown'); exp.handleKey('ArrowDown');
  assert.equal(last().pageIndex, 3);

  // Return to books: book 1 is still first (no pinning!).
  exp.handleBack(); await tick();
  assert.equal(last().screen, 'books');
  assert.equal(last().bookId, 1);
  assert.equal(last().line1, '书卷1');

  // Open history via header method: shows "书卷3 第2章 · 第4页".
  exp.openHistory();
  assert.equal(last().screen, 'history');
  assert.equal(last().mode, 'library-list');
  assert.equal(last().historyCount, 1);
  assert.equal(last().line1, '书卷3 第2章 · 第4页');

  // Activate the history entry -> jumps straight back to book 3 chapter 2 page index 3!
  await exp.activate();
  assert.equal(last().screen, 'chapter');
  assert.equal(last().bookId, 3);
  assert.equal(last().chapterNumber, 2);
  assert.equal(last().pageIndex, 3);
  exp.destroy();
});

test('history resume adapts cleanly when viewport height or language changes', async () => {
  const store = createStore();
  const states = [];
  const exp = createLibraryExperience({
    config: { defaultLanguage: 'zh-CN', utcOffsetMinutes: 540 },
    now: () => Date.parse('2026-12-12T01:00:00Z'),
    preferenceStore: store,
    layout: { columns: 22, lines: 10 },
    readRecord: async (date, language) => ({
      schema_version: 1, date, language,
      scripture: { text: '每日经文自创正文。', reference: '书卷1 1:1' },
      commentary: { paragraphs: [{ text: '自创解说。' }] },
    }),
    readBooks: async (lang) => catalog(lang),
    readChapter: async (id, n, lang) => makeChapter(id, n, lang, 12),
    onChange: (state) => states.push(structuredClone(state)),
  });
  const last = () => states.at(-1);

  await exp.start();
  exp.handleBack(); await tick();
  exp.activate(); // book 1 chapters
  await exp.activate(); // chapter 1
  for (let i = 0; i < 4; i++) exp.handleKey('ArrowDown');
  const savedPage = last().pageIndex;
  assert.equal(savedPage, 4);

  // Shrink viewport height (fewer lines per page) while on books screen, then resume from history.
  exp.handleBack(); await tick();
  exp.setLayout({ columns: 22, lines: 5 });
  exp.openHistory();
  await exp.activate();
  // With half the lines per page, resuming the same offset lands well past page 4!
  assert.equal(last().screen, 'chapter');
  assert(last().pageIndex >= 6, `expected resumed pageIndex >= 6 after halving lines, got ${last().pageIndex}`);
  exp.destroy();
});
