import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildGridScene,
  createBibleGridController,
  hitTestGridScene,
  testamentOfBook,
} from '../agent/lib/bible-grid-pointer.js';
import { createLibraryExperience } from '../agent/lib/library-experience.js';

const makeBooks = (lang = 'zh-CN') => Array.from({ length: 66 }, (_, i) => ({
  book_id: i + 1,
  name: `${lang} 卷${i + 1}`,
  chapter_count: i + 1 === 31 ? 1 : (i + 1 === 19 ? 150 : 12),
}));

function fakeSensorFactory() {
  const created = [];
  const factory = (opts) => {
    const listeners = { reading: new Set(), error: new Set() };
    const sensor = {
      options: opts,
      running: false,
      starts: 0,
      stops: 0,
      timestamp: null,
      x: 0,
      y: 0,
      hasReading: true,
      start() { this.running = true; this.starts++; },
      stop() { this.running = false; this.stops++; },
      addEventListener(name, fn) { listeners[name]?.add(fn); },
      removeEventListener(name, fn) { listeners[name]?.delete(fn); },
      emitReading(ms, pitch, yaw) {
        this.timestamp = ms;
        this.x = pitch;
        this.y = yaw;
        for (const fn of listeners.reading) fn();
      },
    };
    created.push(sensor);
    return sensor;
  };
  return { factory, created };
}

test('Hebrew (39) and Greek (27) fit on one 480x352 page with zero scroll and fixed cell sizes', () => {
  const books = makeBooks('zh-CN');
  const he = buildGridScene({ screen: 'books', testament: 'he', lang: 'zh-CN', books, viewportWidth: 480, viewportHeight: 352 });
  assert.equal(he.cells.length, 39);
  assert.equal(he.cells[0].w, 60);
  assert.equal(he.cells[0].h, 39);
  assert.equal(he.maxScrollY, 0);
  assert.equal(he.cells[0].label, '创世');
  assert.equal(he.cells[38].label, '玛拉基');

  const gr = buildGridScene({ screen: 'books', testament: 'gr', lang: 'ja', books: makeBooks('ja'), viewportWidth: 480, viewportHeight: 352 });
  assert.equal(gr.cells.length, 27);
  assert.equal(gr.cells[0].w, 69);
  assert.equal(gr.cells[0].h, 46);
  assert.equal(gr.maxScrollY, 0);
  assert.equal(gr.cells[0].label, 'マタイ');
  assert.equal(gr.cells[26].label, '啓示');
  assert.equal(testamentOfBook(39), 'he');
  assert.equal(testamentOfBook(40), 'gr');
});

test('custom shorter viewport keeps fixed button dimensions and enables scrolled hit testing', () => {
  const books = makeBooks('zh-CN');
  const scene = buildGridScene({ screen: 'books', testament: 'he', lang: 'zh-CN', books, viewportWidth: 480, viewportHeight: 236 });
  assert.equal(scene.cells[0].w, 60);
  assert.equal(scene.cells[0].h, 39);
  assert(scene.maxScrollY > 80, 'should overflow vertically when viewport is 236px');
  assert(scene.thumbHeight >= 18);

  // Top tab hit works regardless of scrollY.
  const tabGr = hitTestGridScene(scene, 180, 15, 60);
  assert.equal(tabGr?.id, 'tab:gr');

  // At scrollY=0, top-left cell inside clip hits book:1.
  const firstCell = scene.cells[0];
  const hit0 = hitTestGridScene(scene, firstCell.x + 10, scene.clipTop + 10, 0);
  assert.equal(hit0?.id, 'book:1');

  // After scrolling down by 2 rows (90px), the same screen point hits row 2 (book:15).
  const hitScrolled = hitTestGridScene(scene, firstCell.x + 10, scene.clipTop + 10, 90);
  assert.equal(hitScrolled?.id, 'book:15');
});

test('edge-triggered smooth scrolling advances downward and upward after 120ms lead-in', () => {
  const { factory, created } = fakeSensorFactory();
  const patches = [];
  const books = makeBooks('zh-CN');
  const ctrl = createBibleGridController({
    sensorFactory: factory,
    onPatch: (p) => patches.push(p),
  });

  ctrl.sync({
    module: 'bible', screen: 'books', mode: 'library-list',
    selectedLanguage: 'zh-CN', searchActive: false, viewportEditing: false,
    hostWidth: 480, viewportHeight: 212, catalogBooks: books,
  }, true);

  assert.equal(ctrl.isActive(), true);
  assert.equal(created.length, 1);
  assert.equal(created[0].running, true);
  assert.equal(ctrl.getScrollY(), 0);

  // Move pointer downward into the bottom edge strip (pitch < 0 moves v down in rokid-head-pointer).
  let t = 1000;
  for (let i = 0; i < 20; i++) {
    t += 20;
    created[0].emitReading(t, -2.2, 0);
  }
  const scrollAfterDown = ctrl.getScrollY();
  assert(scrollAfterDown > 0, `expected bottom edge scrollY > 0, got ${scrollAfterDown}`);

  // Move pointer upward into the top edge strip (pitch > 0 moves v up).
  for (let i = 0; i < 25; i++) {
    t += 20;
    created[0].emitReading(t, 2.2, 0);
  }
  // Keep pointer inside top clip edge (not all the way in header) by gently stabilizing inside clipTop..clipTop+edgeZone.
  const scene = ctrl.getScene();
  // Reset directly to a scrolled state and drive pointer into clipTop + 8px to verify upward scroll cleanly.
  ctrl.scrollBy(90);
  const beforeUp = ctrl.getScrollY();
  ctrl.center();
  // Center is y = 106; move slightly up into clipTop + 6 = 44 (dy = -62 out of 202 -> dv = -0.307).
  t += 20;
  created[0].emitReading(t, 0, 0);
  for (let i = 0; i < 4; i++) {
    t += 20;
    created[0].emitReading(t, 2.0, 0);
  }
  // Hold steady inside top edge zone for 320ms (> 120ms lead-in).
  for (let i = 0; i < 16; i++) {
    t += 20;
    created[0].emitReading(t, 0, 0);
  }
  assert(ctrl.getScrollY() < beforeUp, `expected top edge to scroll upward from ${beforeUp}, got ${ctrl.getScrollY()}`);

  // Sensor stops immediately when leaving grid mode (e.g. entering daily or chapter reading).
  ctrl.sync({ module: 'daily', mode: 'reading', viewportEditing: false }, true);
  assert.equal(ctrl.isActive(), false);
  assert.equal(created[0].running, false);
  ctrl.destroy();
});

test('800ms dwell requires head movement after page entry and pauses dwell while edge-scrolling', () => {
  const { factory, created } = fakeSensorFactory();
  const events = [];
  const patches = [];
  const books = makeBooks('zh-CN');
  const ctrl = createBibleGridController({
    sensorFactory: factory,
    onPatch: (p) => patches.push(p),
    onSelectBook: (id) => events.push(['book', id]),
    onSelectChapter: (n) => events.push(['chapter', n]),
  });

  ctrl.sync({
    module: 'bible', screen: 'books', mode: 'library-list',
    selectedLanguage: 'zh-CN', searchActive: false, viewportEditing: false,
    hostWidth: 480, viewportHeight: 352, catalogBooks: books,
  }, true);

  // Staying completely motionless right after entering the page must NOT auto-click even after 1.6s.
  let t = 2000;
  for (let i = 0; i <= 80; i++) {
    t += 20;
    created[0].emitReading(t, 0, 0);
  }
  assert.equal(events.length, 0, 'must not auto-click immediately on page entry without moving');

  // Once the user moves their head intentionally (>= 10px), dwell arms and 800ms auto-clicks cleanly.
  for (let i = 0; i < 6; i++) {
    t += 20;
    created[0].emitReading(t, 0, -0.8);
  }
  for (let i = 0; i <= 45; i++) {
    t += 20;
    created[0].emitReading(t, 0, 0);
  }
  assert(patches.some((p) => (p.gridDwellWidth || 0) > 0), 'expected visible dwell progress width');
  assert.equal(events.length, 1);
  assert.equal(events[0][0], 'book');

  // On a shorter viewport while actively edge-scrolling, dwell must NOT trigger accidental auto-click.
  events.length = 0;
  ctrl.sync({
    module: 'bible', screen: 'books', mode: 'library-list',
    selectedLanguage: 'zh-CN', searchActive: false, viewportEditing: false,
    hostWidth: 480, viewportHeight: 196, catalogBooks: books,
  }, true);
  // Drive pointer to bottom edge on the newly resized pointer sensor and keep scrolling for > 800ms.
  const activeSensor = created.at(-1);
  assert.equal(activeSensor.running, true);
  for (let i = 0; i < 30; i++) {
    t += 20;
    activeSensor.emitReading(t, -2.5, 0);
  }
  assert(ctrl.getScrollY() > 0, 'scrolled downward at bottom edge');
  assert.equal(events.length, 0, 'must not auto-click while actively edge-scrolling');
  ctrl.destroy();
});

test('catalog and chapter screens support temple long-press language switch and tap function menu', async () => {
  const states = [];
  const exp = createLibraryExperience({
    readRecord: async (date, lang) => ({
      schema_version: 1, date, language: lang,
      scripture: { text: '每日经文', reference: '创 1:1' },
      commentary: { paragraphs: [{ text: '解说' }] },
    }),
    readBooks: async (lang) => ({ books: makeBooks(lang) }),
    readChapter: async (book_id, chapter, lang) => ({
      schema_version: 1, book_id, chapter, lang,
      text: '第一节内容',
      verses: [{ verse: 1, verse_id: 1, index: 0, label: '1', kind: 'verse', text: '第一节内容', start_utf16: 0, end_utf16: 5, anchor_id: `b${book_id}-c${chapter}-v1`, offset_match: 'exact' }],
    }),
    config: { defaultLanguage: 'ja', utcOffsetMinutes: 540 },
    preferenceStore: null,
    enableViewport: true,
    onChange: (s) => states.push(structuredClone(s)),
  });

  await exp.start();
  await exp.showBooks();
  assert.equal(states.at(-1).selectedLanguage, 'ja');

  // Long-press on books catalog switches ja -> zh-CN and keeps books screen.
  assert.equal(exp.handleVoiceWakeup({ keyword: 'assistant' }), true);
  await new Promise((r) => setImmediate(r));
  assert.equal(states.at(-1).screen, 'books');
  assert.equal(states.at(-1).mode, 'library-list');
  assert.equal(states.at(-1).selectedLanguage, 'zh-CN');

  // Enter chapter grid for book 19, then long-press switches zh-CN -> ja keeping book 19 chapters.
  exp.selectBookById(19);
  assert.equal(states.at(-1).screen, 'chapters');
  assert.equal(exp.handleVoiceWakeup({ keyword: 'assistant' }), true);
  await new Promise((r) => setImmediate(r));
  assert.equal(states.at(-1).screen, 'chapters');
  assert.equal(states.at(-1).bookId, 19);
  assert.equal(states.at(-1).selectedLanguage, 'ja');

  // Tapping temple opens bible-menu from catalog/chapters; Backspace closes menu back to library-list.
  assert.equal(exp.openCatalogMenu(), true);
  assert.equal(states.at(-1).mode, 'bible-menu');
  assert.equal(exp.canHandleBack(), true);
  assert.equal(exp.handleBack(), true);
  assert.equal(states.at(-1).mode, 'library-list');
  assert.equal(states.at(-1).screen, 'chapters');

  // Opening menu from books root: canHandleBack is true while menu open, Backspace restores books without exiting.
  await exp.showBooks();
  assert.equal(exp.canHandleBack(), false);
  assert.equal(exp.openCatalogMenu(), true);
  assert.equal(exp.canHandleBack(), true);
  assert.equal(exp.handleBack(), true);
  assert.equal(states.at(-1).screen, 'books');
  assert.equal(states.at(-1).mode, 'library-list');
  assert.equal(exp.canHandleBack(), false);

  // Switching language from catalog menu works and returns to books.
  assert.equal(exp.openCatalogMenu(), true);
  await exp.activate(); // choiceIndex 0 = language switch
  assert.equal(states.at(-1).screen, 'books');
  assert.equal(states.at(-1).mode, 'library-list');
  assert.equal(states.at(-1).selectedLanguage, 'zh-CN');
  exp.destroy();
});

test('confirm activates book, tab toggle, history, search, and chapter grid targets', () => {
  const { factory } = fakeSensorFactory();
  const events = [];
  const books = makeBooks('zh-CN');
  const ctrl = createBibleGridController({
    sensorFactory: factory,
    onPatch: () => {},
    onSelectBook: (id) => events.push(['book', id]),
    onSelectChapter: (n) => events.push(['chapter', n]),
    onOpenHistory: () => events.push(['history']),
    onStartSearch: () => events.push(['search']),
    onBackToBooks: () => events.push(['back']),
  });

  ctrl.sync({
    module: 'bible', screen: 'books', mode: 'library-list',
    selectedLanguage: 'zh-CN', searchActive: false, viewportEditing: false,
    hostWidth: 480, viewportHeight: 352, catalogBooks: books,
  }, true);

  // Pointer starts centered on a Hebrew book cell; confirm selects that book.
  const firstHit = ctrl.confirm();
  assert(firstHit && firstHit.startsWith('book:'), `expected centered book hit, got ${firstHit}`);
  assert.equal(events[0][0], 'book');

  // Toggle to Greek page and confirm selects a Greek book (id >= 40).
  assert.equal(ctrl.toggleTestament(), true);
  assert.equal(ctrl.getTestament(), 'gr');
  const greekHit = ctrl.confirm();
  assert(greekHit && greekHit.startsWith('book:'));
  assert(Number(greekHit.slice(5)) >= 40);

  // Enter Psalms chapter grid (150 chapters) and confirm selects a chapter.
  ctrl.sync({
    module: 'bible', screen: 'chapters', mode: 'library-list',
    selectedLanguage: 'zh-CN', searchActive: false, viewportEditing: false,
    hostWidth: 480, viewportHeight: 352,
    currentBookMeta: { book_id: 19, name: '诗篇', chapter_count: 150 },
  }, true);
  assert.equal(ctrl.getScene().cells.length, 150);
  const chHit = ctrl.confirm();
  assert(chHit && chHit.startsWith('chapter:19:'));
  assert.equal(events.at(-1)[0], 'chapter');
  ctrl.destroy();
});

test('library-experience selectBookById skips chapter picker for single-chapter books and selectChapter opens directly', async () => {
  const states = [];
  const books = makeBooks('zh-CN');
  const exp = createLibraryExperience({
    readRecord: async (date, lang) => ({
      schema_version: 1, date, language: lang,
      scripture: { text: '每日经文', reference: '创 1:1' },
      commentary: { paragraphs: [{ text: '解说' }] },
    }),
    readBooks: async () => ({ books }),
    readChapter: async (book_id, chapter, lang) => ({
      schema_version: 1, book_id, chapter, lang,
      text: '第一节内容',
      verses: [{ verse: 1, verse_id: 1, index: 0, label: '1', kind: 'verse', text: '第一节内容', start_utf16: 0, end_utf16: 5, anchor_id: `b${book_id}-c${chapter}-v1`, offset_match: 'exact' }],
    }),
    config: { defaultLanguage: 'zh-CN', utcOffsetMinutes: 540 },
    preferenceStore: null,
    onChange: (s) => states.push(structuredClone(s)),
  });

  await exp.start();
  await exp.showBooks();
  assert.equal(states.at(-1).catalogBooks.length, 66);

  // Single-chapter book (book_id 31, chapter_count 1) opens chapter 1 directly.
  await exp.selectBookById(31);
  assert.equal(states.at(-1).screen, 'chapter');
  assert.equal(states.at(-1).bookId, 31);
  assert.equal(states.at(-1).chapterNumber, 1);

  // Multi-chapter book (book_id 19, chapter_count 150) opens chapters screen, then selectChapter(23) opens ch 23.
  await exp.showBooks();
  exp.selectBookById(19);
  assert.equal(states.at(-1).screen, 'chapters');
  assert.equal(states.at(-1).currentBookMeta.book_id, 19);
  await exp.selectChapter(23);
  assert.equal(states.at(-1).screen, 'chapter');
  assert.equal(states.at(-1).bookId, 19);
  assert.equal(states.at(-1).chapterNumber, 23);
  exp.destroy();
});
