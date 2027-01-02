import test from 'node:test';
import assert from 'node:assert/strict';
import { createLibraryExperience } from '../agent/lib/library-experience.js';
import { buildDisplayBiblePages } from '../agent/lib/bible-reader-model.js';
import { READING_HISTORY_KEY } from '../agent/lib/reading-history.js';

// Invented text only, including multi-page chapters and a deliberately absent verse.
const catalog = (lang) => ({ books: Array.from({ length: 66 }, (_, i) => ({ book_id: i + 1,
  name: `${lang} 自创书卷 ${i + 1}`, chapter_count: i === 18 ? 150 : 3 })) });
function chapter(book_id, number, lang = 'ja', verseNumbers = [0, 1, 2]) {
  let text = '自创章标题\n';
  const verses = verseNumbers.map((verse, index) => {
    const value = (lang === 'ja' ? '自作の文章です。' : '这是自创中文段落。').repeat(50);
    const start = text.length; text += value + '\n';
    return { verse, verse_id: index, index, label: String(verse), kind: verse === 0 ? 'superscription' : 'verse',
      text: value, start_utf16: start, end_utf16: start + value.length,
      anchor_id: `b${book_id}-c${number}-v${verse}`, offset_match: 'exact' };
  });
  return { schema_version: 1, book_id, chapter: number, lang, text, verses };
}
const record = (date, language) => ({ schema_version: 1, date, language,
  scripture: { text: '自创每日经文。'.repeat(25), reference: '自创书 1:1' }, commentary: { paragraphs: [{ text: '自创解说。' }] } });
const tick = () => new Promise((resolve) => setImmediate(resolve));
function deferred() { let resolve, reject; const promise = new Promise((a, b) => { resolve = a; reject = b; }); return { resolve, reject, promise }; }
function harness(extra = {}) {
  const states = [], calls = [], timers = new Map(); let serial = 0;
  const options = {
    readRecord: async (date, lang) => { calls.push(['daily', date, lang]); return record(date, lang); },
    readBooks: async (lang) => { calls.push(['books', lang]); return catalog(lang); },
    readChapter: async (id, n, lang) => { calls.push(['chapter', id, n, lang]); return chapter(id, n, lang); },
    config: { defaultLanguage: 'ja', utcOffsetMinutes: 540 }, now: () => Date.parse('2026-12-09T10:00:00Z'),
    preferenceStore: null, setTimeoutFn: (fn) => { timers.set(++serial, fn); return serial; }, clearTimeoutFn: (id) => timers.delete(id),
    onChange: (state) => states.push(structuredClone(state)), ...extra,
  };
  const experience = createLibraryExperience(options);
  return { experience, states, calls, timers, last: () => states.at(-1),
    async books() { assert(experience.handleBack()); await tick(); },
    async open() { await this.books(); experience.activate(); await experience.activate(); },
    async key(code) { experience.handleKey(code); await tick(); },
    expire() { const tasks = [...timers.values()]; timers.clear(); tasks.forEach((fn) => fn()); } };
}

test('every launch defaults to daily today; the Bible catalog is lazy', async () => {
  const h = harness(); await h.experience.start();
  assert.equal(h.last().module, 'daily'); assert.equal(h.last().selectedDate, '2026-12-09');
  assert.deepEqual(h.calls, [['daily', '2026-12-09', 'ja']]);
  await h.books(); assert.equal(h.last().bookCount, 66); assert.equal(h.last().mode, 'library-list');
  assert.equal(h.experience.canHandleBack(), false); assert.equal(h.experience.handleBack(), false);
  await h.experience.start(); assert.equal(h.last().module, 'daily');
});
test('all 66 books and Psalm chapter 150 are reachable without skipping focus', async () => {
  const h = harness(); await h.experience.start(); await h.books();
  for (let i = 0; i < 65; i++) { await h.key('ArrowDown'); assert.equal(h.last().bookIndex, i + 1); }
  await h.key('ArrowDown'); assert.equal(h.last().bookId, 66); assert.equal(h.last().listRow, 5);
  for (let i = 0; i < 47; i++) await h.key('ArrowUp');
  h.experience.activate(); assert.equal(h.last().screen, 'chapters');
  for (let i = 0; i < 149; i++) await h.key('ArrowDown');
  assert.equal(h.last().chapterChoice, 150); assert.equal(h.last().listRow, 9);
  await h.experience.activate(); assert.equal(h.last().chapterNumber, 150);
});
test('chapter end advances to next chapter first page, top returns to previous last page', async () => {
  const h = harness(); await h.experience.start(); await h.open();
  const count = h.last().pageCount; assert(count > 2);
  for (let i = 1; i < count; i++) await h.key('ArrowDown');
  assert.equal(h.last().chapterNumber, 1); assert.equal(h.last().pageIndex, count - 1);
  await h.key('ArrowDown'); assert.equal(h.last().chapterNumber, 2); assert.equal(h.last().pageIndex, 0);
  await h.key('ArrowUp'); assert.equal(h.last().chapterNumber, 1); assert.equal(h.last().pageIndex, count - 1);
});
test('book boundaries stop without silently crossing books', async () => {
  const h = harness(); await h.experience.start(); await h.open(); await h.key('ArrowUp');
  assert.equal(h.last().chapterNumber, 1); assert.match(h.last().notice, /第一章/);
  await h.books(); h.experience.activate(); await h.key('ArrowDown'); await h.key('ArrowDown'); await h.experience.activate();
  for (let i = 1, count = h.last().pageCount; i < count; i++) await h.key('ArrowDown');
  await h.key('ArrowDown'); assert.equal(h.last().chapterNumber, 3); assert.match(h.last().notice, /最后一章/);
});
test('chapter menu has only language and daily; inactivity preserves exact page', async () => {
  const h = harness(); await h.experience.start(); await h.open(); await h.key('ArrowDown');
  const old = h.last(); h.experience.activate(); assert.equal(h.last().mode, 'bible-menu');
  assert.equal(h.timers.size, 1); h.expire(); assert.equal(h.last().mode, 'reading');
  assert.equal(h.last().pageIndex, old.pageIndex); assert.equal(h.last().line1, old.line1);
  h.experience.activate(); await h.key('ArrowUp'); assert.equal(h.last().choiceIndex, 1);
  await h.experience.activate(); assert.equal(h.last().module, 'daily');
});
test('successful Bible language switch keeps book/chapter/verse and updates daily language', async () => {
  const h = harness(); await h.experience.start(); await h.open();
  for (let i = 0; i < 3; i++) await h.key('ArrowDown');
  h.experience.activate(); await h.experience.chooseLanguage();
  assert.equal(h.last().selectedLanguage, 'zh-CN'); assert.equal(h.last().bookId, 1); assert.equal(h.last().chapterNumber, 1);
  assert(h.last().pageIndex > 0, 'verse position rather than first page');
  h.experience.activate(); await h.key('ArrowDown'); await h.experience.activate();
  assert.equal(h.last().module, 'daily'); assert.equal(h.last().selectedLanguage, 'zh-CN');
});
test('a verse absent from another language returns chapter start with an explicit notice', async () => {
  const h = harness({ readChapter: async (id, n, lang) => chapter(id, n, lang, lang === 'ja' ? [12, 13, 14] : [1, 2]) });
  await h.experience.start(); await h.open(); h.experience.activate(); await h.experience.chooseLanguage();
  assert.equal(h.last().selectedLanguage, 'zh-CN'); assert.equal(h.last().pageIndex, 0); assert.match(h.last().notice, /无对应节/);
});
test('language failure preserves source language and exact reading position, retry remains explicit', async () => {
  let fail = true;
  const h = harness({ readChapter: async (id, n, lang) => { if (lang === 'zh-CN' && fail) throw Error('自创网络失败'); return chapter(id, n, lang); } });
  await h.experience.start(); await h.open(); await h.key('ArrowDown'); const old = h.last();
  h.experience.activate(); await h.experience.chooseLanguage();
  assert.equal(h.last().mode, 'bible-error'); assert.equal(h.last().selectedLanguage, 'ja');
  assert.equal(h.last().pageIndex, old.pageIndex); assert.equal(h.last().line1, old.line1);
  fail = false; await h.experience.activate(); assert.equal(h.last().selectedLanguage, 'zh-CN');
});
test('rapid swipes during chapter load produce only one next chapter request', async () => {
  const pending = deferred();
  const h = harness({ readChapter: (id, n, lang) => n === 2 ? pending.promise : Promise.resolve(chapter(id, n, lang)) });
  await h.experience.start(); await h.open();
  for (let i = 0, count = h.last().pageCount; i < count + 5; i++) await h.key('ArrowDown');
  assert.equal(h.last().mode, 'bible-loading'); pending.resolve(chapter(1, 2)); await tick();
  assert.equal(h.last().chapterNumber, 2); assert.equal(h.last().pageIndex, 0);
});
test('back cancels a pending chapter, hides and destroys never emit stale results', async () => {
  const pending = deferred(); const h = harness({ readChapter: () => pending.promise });
  await h.experience.start(); await h.books(); h.experience.activate(); const loading = h.experience.activate();
  assert(h.experience.canHandleBack()); await h.books(); pending.resolve(chapter(1, 1)); await loading;
  assert.equal(h.last().screen, 'books');
  h.experience.hide(); const before = h.states.length; h.experience.handleKey('Enter'); assert.equal(h.states.length, before);
  h.experience.show(); assert.equal(h.last().screen, 'books'); h.experience.destroy();
  const end = h.states.length; h.experience.show(); await h.experience.showBooks(); assert.equal(h.states.length, end);
});
test('back from book search stops microphone and late callbacks cannot replace the book catalog', async () => {
  let callbacks, cancelled = 0;
  const h = harness({ createVoiceInput: (value) => { callbacks = value; return { start() {}, cancel() { cancelled++; } }; } });
  await h.experience.start(); await h.books(); h.experience.startBookSearch();
  assert.equal(h.last().mode, 'book-search-listening'); await h.books(); assert(cancelled > 0);
  callbacks.onFinal('约翰福音'); assert.equal(h.last().screen, 'books'); assert.equal(h.timers.size, 0);
});
test('catalog errors do not block daily; retry is explicit and current module survives hide/show', async () => {
  let fail = true;
  const h = harness({ readBooks: async (lang) => { if (fail) throw Error('目录暂不可读'); return catalog(lang); } });
  await h.experience.start(); assert.equal(h.last().module, 'daily'); await h.books();
  assert.equal(h.last().mode, 'bible-error'); await h.key('ArrowUp'); assert.equal(h.last().mode, 'bible-error');
  fail = false; await h.experience.activate(); assert.equal(h.last().bookCount, 66);
  h.experience.activate(); h.experience.hide(); h.experience.show(); assert.equal(h.last().screen, 'chapters');
});

test('hide/show while replacing the catalog reloads the selected language rather than displaying old names', async () => {
  const pending = deferred(); let reads = 0;
  const h = harness({ readBooks: async (lang) => {
    if (lang === 'zh-CN' && ++reads === 1) return pending.promise;
    return catalog(lang);
  } });
  await h.experience.start(); await h.open();
  await h.experience.returnDaily(); h.experience.activate(); await h.experience.chooseLanguage();
  h.experience.handleBack(); await tick(); assert.equal(h.last().mode, 'bible-loading');
  h.experience.hide(); await h.experience.show();
  assert.equal(h.last().mode, 'library-list'); assert.match(h.last().line1, /^zh-CN /);
  pending.resolve(catalog('zh-CN')); await tick(); assert.match(h.last().line1, /^zh-CN /);
});

test('reading a book keeps the 66-book catalog in canonical order without pinning', async () => {
  const h = harness(); await h.experience.start(); await h.books();
  for (let i = 0; i < 4; i++) await h.key('ArrowDown');
  h.experience.activate(); await h.experience.activate(); assert.equal(h.last().bookId, 5);
  await h.books(); assert.equal(h.last().bookId, 1); assert.equal(h.last().bookIndex, 0);
  assert.match(h.last().line1, /书卷 1$/); assert.match(h.last().line5, /书卷 5$/);
  assert.equal(h.last().historyCount, 1);
  // Opening book chapters without loading a chapter must not add a history record.
  await h.key('ArrowDown'); h.experience.activate();
  await h.books(); assert.equal(h.last().bookId, 1); assert.equal(h.last().historyCount, 1);
});
test('reading history survives a new session and reflects language switch cleanly', async () => {
  const values = new Map();
  const store = { getItem: (key) => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) };
  const h1 = harness({ preferenceStore: store }); await h1.experience.start(); await h1.books();
  for (let i = 0; i < 42; i++) await h1.key('ArrowDown');
  h1.experience.activate(); await h1.experience.activate();
  await h1.key('ArrowDown');
  h1.experience.activate(); await h1.experience.chooseLanguage(); await h1.books();
  assert.equal(h1.last().selectedLanguage, 'zh-CN'); assert.equal(h1.last().bookId, 1); assert.match(h1.last().line1, /^zh-CN /);
  const saved = JSON.parse(values.get(READING_HISTORY_KEY));
  assert.equal(saved.length, 1); assert.equal(saved[0].book_id, 43); assert.equal(saved[0].chapter, 1);
  // New session inherits persisted history without pinning book 43 to the catalog top.
  const h2 = harness({ preferenceStore: store }); await h2.experience.start(); await h2.books();
  assert.equal(h2.last().bookId, 1); assert.equal(h2.last().historyCount, 1);
});
test('failed and cancelled chapter requests cannot pollute reading history', async () => {
  const pending = deferred(); let fail = true;
  const seed = JSON.stringify([{ book_id: 5, chapter: 2, pageIndex: 1, offsetUtf16: 40, verse: 1, lang: 'ja', columns: 22, lines: 10, updatedAt: 100 }]);
  const values = new Map([[READING_HISTORY_KEY, seed]]);
  const h = harness({ preferenceStore: { getItem: (key) => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) },
    readChapter: async (id, n, lang) => { if (fail) throw Error('自创错误'); return pending.promise; } });
  await h.experience.start(); await h.books(); await h.key('ArrowDown'); h.experience.activate(); await h.experience.activate();
  assert.equal(h.last().mode, 'bible-error'); assert.equal(values.get(READING_HISTORY_KEY), seed);
  await h.books(); fail = false; await h.key('ArrowDown'); h.experience.activate(); const loading = h.experience.activate();
  await h.books(); pending.resolve(chapter(1, 1)); await loading;
  assert.equal(values.get(READING_HISTORY_KEY), seed); assert.equal(h.last().bookId, 1);
});
test('Bible reflow preserves the current source offset and clears slots outside the new layout', async () => {
  const h = harness(); await h.experience.start(); await h.open(); await h.key('ArrowDown');
  const source = chapter(1, 1), oldPages = buildDisplayBiblePages(source, { columns: 21, lines: 10 }).pages;
  const offset = oldPages[h.last().pageIndex].start_utf16;
  h.experience.setLayout({ columns: 18, lines: 8 });
  const pages = buildDisplayBiblePages(source, { columns: 18, lines: 8 }).pages, current = pages[h.last().pageIndex];
  assert(current.start_utf16 <= offset && offset < current.end_utf16);
  assert.equal(h.last().rowCount, 8); for (let i = 9; i <= 16; i++) assert.equal(h.last()[`line${i}`], '');
  h.experience.setLayout({ columns: 21, lines: 10 });
  assert.equal(h.last().pageIndex, 1, 'round-trip layout keeps the original position');
});

function storedHistory(entries) {
  const data = new Map([[READING_HISTORY_KEY, JSON.stringify(entries)]]);
  return { getItem: (key) => data.get(key), setItem: (key, value) => data.set(key, value) };
}

test('recent reading skips lists, uses the most recent timestamp and returns to the exact daily page', async () => {
  const recent = { book_id: 2, chapter: 1, pageIndex: 3, lang: 'ja', columns: 22, lines: 10, updatedAt: 500 };
  const store = storedHistory([
    { ...recent, book_id: 19, chapter: 150, updatedAt: 100 },
    { ...recent, pageIndex: 0, updatedAt: 200 },
    { ...recent, book_id: 67, updatedAt: 900 },
    recent,
  ]);
  const h = harness({ preferenceStore: store, layout: { columns: 22, lines: 10 } });
  await h.experience.start({ date: '2026-01-01' });
  await h.key('ArrowDown');
  const daily = h.last();
  h.experience.activate();
  assert.equal(h.last().hasRecent, true);
  await h.experience.chooseRecent();
  assert.equal(h.last().screen, 'chapter');
  assert.equal(h.last().pageIndex, 3);
  assert.deepEqual(h.last().highlightedVerses, []);
  assert.deepEqual(h.calls.at(-1), ['chapter', 2, 1, 'ja']);
  assert(!h.states.some((state) => ['books', 'chapters', 'history'].includes(state.screen)));
  assert(h.experience.handleBack());
  assert.equal(h.last().module, 'daily');
  assert.equal(h.last().selectedDate, daily.selectedDate);
  assert.equal(h.last().pageIndex, daily.pageIndex);
  assert.deepEqual(h.last().bodyLines, daily.bodyLines);
  const saved = store.getItem(READING_HISTORY_KEY);
  h.experience.setLayout({ columns: 22, lines: 5 });
  assert.equal(store.getItem(READING_HISTORY_KEY), saved);
  h.experience.activate();
  await h.experience.chooseRecent();
  assert(h.last().pageIndex >= 5);
});

test('empty history stays in the compact menu without loading the catalog or starting voice', async () => {
  let voices = 0;
  const h = harness({ hostViewport: { width: 480, height: 148 }, enableViewport: true,
    onExit() {}, createVoiceInput() { voices++; } });
  await h.experience.start();
  await h.key('Enter');
  assert.equal(h.last().hasRecent, false);
  await h.key('Enter');
  h.experience.chooseRecent();
  assert.equal(h.last().mode, 'daily-menu');
  assert.equal(h.calls.length, 1);
  assert.equal(voices, 0);
  assert.equal(h.last().menuTotal, 4);
  for (const index of [1, 2, 3, 0]) {
    await h.key('ArrowDown');
    assert.equal(h.last().choiceIndex, index);
    assert(h.last().menuStart <= index && index < h.last().menuEnd);
  }
  h.expire();
  assert.equal(h.last().mode, 'reading');
  await h.key('ArrowDown');
  assert.equal(h.last().pageIndex, 1);
});

test('recent reading resumes session-only progress by keyboard and follows the current language', async () => {
  const h = harness();
  await h.experience.start();
  await h.open();
  await h.key('ArrowDown');
  await h.key('ArrowDown');
  await h.experience.returnDaily();
  await h.key('Enter');
  await h.key('Enter');
  assert.equal(h.last().pageIndex, 2);
  assert.equal(h.last().screen, 'chapter');
  h.experience.handleBack();
  h.experience.activate();
  await h.experience.chooseLanguage();
  h.experience.activate();
  await h.experience.chooseRecent();
  assert.equal(h.last().selectedLanguage, 'zh-CN');
  assert.deepEqual(h.calls.at(-1), ['chapter', 1, 1, 'zh-CN']);
});

test('recent reading supports retry and ignores late results after back or hide', async () => {
  for (const action of ['back', 'hide', 'retry']) {
    const store = storedHistory([{ book_id: 4, chapter: 2, updatedAt: 100 }]);
    const before = store.getItem(READING_HISTORY_KEY);
    const pending = deferred();
    let attempts = 0;
    const h = harness({ preferenceStore: store, readChapter: () => ++attempts === 1 ? pending.promise : chapter(4, 2) });
    await h.experience.start();
    h.experience.activate();
    const loading = h.experience.chooseRecent();
    await tick();
    assert.equal(h.last().mode, 'bible-loading');
    if (action === 'retry') {
      pending.reject(Error('网络错误'));
      await loading;
      assert.equal(h.last().mode, 'bible-error');
      assert.equal(store.getItem(READING_HISTORY_KEY), before);
      await h.experience.activate();
      assert.equal(h.last().screen, 'chapter');
      assert.equal(h.last().bookId, 4);
    } else {
      if (action === 'back') h.experience.handleBack();
      else { h.experience.hide(); h.experience.show(); }
      pending.resolve(chapter(4, 2));
      await loading;
      assert.equal(h.last().module, 'daily');
      assert.equal(h.last().mode, 'reading');
      assert.equal(store.getItem(READING_HISTORY_KEY), before);
    }
  }
});

test('temple wakeups preserve keyword precedence, legacy empty values and hidden state', async () => {
  const h = harness();
  await h.experience.start();
  assert.equal(h.experience.handleVoiceWakeup({ keyword: '乐奇', detail: { keyword: 'assistant' } }), false);
  assert.equal(h.experience.handleVoiceWakeup({ detail: { keyword: '乐奇' } }), false);
  let expected = 'ja';
  for (const event of [{ detail: { keyword: ' Assistant ' } }, {}, { keyword: '  ' }, { keyword: 0, detail: { keyword: 'assistant' } }]) {
    assert.equal(h.experience.handleVoiceWakeup(event), true);
    await tick();
    expected = expected === 'ja' ? 'zh-CN' : 'ja';
    assert.equal(h.last().selectedLanguage, expected);
  }
  h.experience.hide();
  assert.equal(h.experience.handleVoiceWakeup({}), false);
  h.experience.destroy();
});

test('temple long-press (onVoiceWakeup assistant) quickly switches daily language without conflicting with other screens or controls', async () => {
  const h = harness({ enableViewport: true, hostViewport: { width: 480, height: 352 } });
  await h.experience.start({ date: '2026-12-10' });
  assert.equal(h.last().module, 'daily');
  assert.equal(h.last().selectedLanguage, 'ja');
  assert.equal(h.last().selectedDate, '2026-12-10');

  // Non-assistant spoken wakeword is ignored so host assistant is not hijacked.
  assert.equal(h.experience.handleVoiceWakeup({ keyword: '乐奇' }), false);
  assert.equal(h.last().selectedLanguage, 'ja');

  // Long-press temple (keyword="assistant") switches ja -> zh-CN directly.
  assert.equal(h.experience.handleVoiceWakeup({ keyword: 'assistant' }), true);
  await tick();
  assert.equal(h.last().module, 'daily');
  assert.equal(h.last().mode, 'reading');
  assert.equal(h.last().selectedDate, '2026-12-10');
  assert.equal(h.last().selectedLanguage, 'zh-CN');

  // Second long-press switches zh-CN -> ja directly.
  assert.equal(h.experience.handleVoiceWakeup({ keyword: 'assistant' }), true);
  await tick();
  assert.equal(h.last().selectedDate, '2026-12-10');
  assert.equal(h.last().selectedLanguage, 'ja');

  // Existing controls still work: Enter opens daily-menu, and long-press inside menu does not conflict.
  h.experience.handleKey('Enter');
  assert.equal(h.last().mode, 'daily-menu');
  assert.equal(h.experience.handleVoiceWakeup({ keyword: 'assistant' }), false);
  h.experience.chooseViewport();
  assert.equal(h.last().mode, 'viewport-height');
  assert.equal(h.experience.handleVoiceWakeup({ keyword: 'assistant' }), false);
  h.experience.handleBack();

  // Bible book/chapter catalogs also support temple long-press language switching,
  // while menus/history/search ignore it; Bible chapter reading switches keeping book, chapter, and verse!
  await h.books();
  assert.equal(h.experience.handleVoiceWakeup({ keyword: 'assistant' }), true);
  await tick();
  assert.equal(h.last().screen, 'books');
  assert.equal(h.last().selectedLanguage, 'zh-CN');
  h.experience.activate();
  assert.equal(h.last().screen, 'chapters');
  assert.equal(h.experience.handleVoiceWakeup({ keyword: 'assistant' }), true);
  await tick();
  assert.equal(h.last().screen, 'chapters');
  assert.equal(h.last().selectedLanguage, 'ja');
  h.experience.openCatalogMenu();
  assert.equal(h.last().mode, 'bible-menu');
  assert.equal(h.experience.handleVoiceWakeup({ keyword: 'assistant' }), false);
  h.experience.handleBack();
  await h.experience.activate();
  assert.equal(h.last().screen, 'chapter');
  assert.equal(h.last().selectedLanguage, 'ja');
  for (let i = 0; i < 3; i++) await h.key('ArrowDown');
  assert(h.last().pageIndex > 0);

  // Non-assistant wakeword in Bible chapter reading is ignored.
  assert.equal(h.experience.handleVoiceWakeup({ keyword: '乐奇' }), false);
  assert.equal(h.last().selectedLanguage, 'ja');

  // Long-press in Bible chapter reading switches ja -> zh-CN keeping book, chapter, and verse position.
  assert.equal(h.experience.handleVoiceWakeup({ keyword: 'assistant' }), true);
  await tick();
  assert.equal(h.last().screen, 'chapter');
  assert.equal(h.last().mode, 'reading');
  assert.equal(h.last().bookId, 1);
  assert.equal(h.last().chapterNumber, 1);
  assert.equal(h.last().selectedLanguage, 'zh-CN');
  assert(h.last().pageIndex > 0, 'preserves verse position in target language');

  // Second long-press in Bible chapter reading switches zh-CN -> ja.
  assert.equal(h.experience.handleVoiceWakeup({ keyword: 'assistant' }), true);
  await tick();
  assert.equal(h.last().bookId, 1);
  assert.equal(h.last().chapterNumber, 1);
  assert.equal(h.last().selectedLanguage, 'ja');

  // Inside bible-menu, long-press does not conflict.
  h.experience.activate();
  assert.equal(h.last().mode, 'bible-menu');
  assert.equal(h.experience.handleVoiceWakeup({ keyword: 'assistant' }), false);
});
