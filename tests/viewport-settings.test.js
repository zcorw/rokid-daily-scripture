import test from 'node:test';
import assert from 'node:assert/strict';
import { createViewportSettings, resolveViewportBox, VIEWPORT_STORAGE_KEY, MIN_VIEWPORT_HEIGHT, HEIGHT_STEP, TOP_STEP } from '../agent/lib/viewport-settings.js';
import { menuWindow } from '../agent/lib/agent-layout.js';
import { createLibraryExperience } from '../agent/lib/library-experience.js';

function memoryStore(initial = {}) {
  const values = new Map(Object.entries(initial));
  return { values, getItem: (k) => values.get(k) ?? null, setItem: (k, v) => values.set(k, String(v)) };
}

function makeCatalog(lang) {
  return { books: Array.from({ length: 66 }, (_, i) => ({ book_id: i + 1, name: `自创书 ${i + 1}`, chapter_count: 3 })) };
}
function makeChapter(book_id, chapter, lang = 'zh-CN') {
  const text = '这是一段足够长的自创经文用于测试视窗高度改变后的动态分页。'.repeat(20);
  return {
    schema_version: 1, book_id, chapter, lang, text,
    verses: [{ verse: 1, verse_id: 1, index: 0, label: '1', kind: 'verse', text, start_utf16: 0, end_utf16: text.length, anchor_id: `b${book_id}-c${chapter}-v1`, offset_match: 'exact' }],
  };
}
function makeDaily(date, language) {
  return {
    schema_version: 1, date, language,
    scripture: { text: '这是一段很长的自创每日经文用于视窗调整重排测试。'.repeat(15), reference: '约3:16' },
    commentary: { paragraphs: [{ text: '这是自创解说文本。'.repeat(20) }] },
  };
}

test('resolveViewportBox clamps height and top safely for any host height', () => {
  assert.deepEqual(resolveViewportBox(640, { height: null, top: 0 }), { height: 640, top: 0, maxTop: 0, minHeight: MIN_VIEWPORT_HEIGHT, hostHeight: 640 });
  assert.deepEqual(resolveViewportBox(640, { height: 260, top: 120 }), { height: 260, top: 120, maxTop: 380, minHeight: MIN_VIEWPORT_HEIGHT, hostHeight: 640 });
  // Overflowing top clamps to maxTop
  const clamped = resolveViewportBox(352, { height: 260, top: 500 });
  assert.equal(clamped.top, 92);
  assert.equal(clamped.maxTop, 92);
  // Below minimum clamps to minHeight
  assert.equal(resolveViewportBox(640, { height: 50, top: -10 }).height, MIN_VIEWPORT_HEIGHT);
  assert.equal(resolveViewportBox(640, { height: 50, top: -10 }).top, 0);
});

test('createViewportSettings persists valid settings and ignores corrupted storage', () => {
  const store = memoryStore();
  const vs = createViewportSettings({ preferenceStore: store });
  assert.equal(vs.persistence(), 'device');
  assert.equal(vs.save({ height: 260, top: 140 }, 640), true);
  assert.equal(store.values.get(VIEWPORT_STORAGE_KEY), JSON.stringify({ height: 260, top: 140 }));

  const restored = createViewportSettings({ preferenceStore: store });
  assert.deepEqual(restored.get(), { height: 260, top: 140 });

  // Saving full height resets stored height to null and top to 0
  restored.save({ height: 640, top: 40 }, 640);
  assert.deepEqual(restored.get(), { height: null, top: 0 });

  // Corrupted storage falls back cleanly to full height
  const bad = createViewportSettings({ preferenceStore: memoryStore({ [VIEWPORT_STORAGE_KEY]: '{"height":-5,"top":"bad"}' }) });
  assert.deepEqual(bad.get(), { height: null, top: 0 });
});

test('menuWindow keeps focused choiceIndex inside compact custom viewport heights', () => {
  assert.deepEqual(menuWindow(6, 0, 352), { menuStart: 0, menuEnd: 6 });
  assert.deepEqual(menuWindow(6, 0, 148), { menuStart: 0, menuEnd: 2 });
  assert.deepEqual(menuWindow(6, 3, 148), { menuStart: 2, menuEnd: 4 });
  assert.deepEqual(menuWindow(6, 5, 148), { menuStart: 4, menuEnd: 6 });
});

test('interactive viewport height -> position flow updates layout, persists settings, and supports cancel', async () => {
  const store = memoryStore();
  const states = [];
  const exp = createLibraryExperience({
    config: { defaultLanguage: 'zh-CN', utcOffsetMinutes: 540 },
    now: () => Date.parse('2026-12-12T01:00:00Z'),
    hostViewport: { width: 480, height: 640 },
    enableViewport: true,
    preferenceStore: store,
    readRecord: async (d, l) => makeDaily(d, l),
    readBooks: async (l) => makeCatalog(l),
    readChapter: async (b, c, l) => makeChapter(b, c, l),
    onExit: () => {},
    onChange: (s) => states.push(structuredClone(s)),
  });
  const last = () => states.at(-1);
  await exp.start();
  assert.equal(last().viewportHeight, 640);
  assert.equal(last().viewportTop, 0);
  assert.equal(last().rowCount, 16);

  // Open daily menu -> select 视窗设置 (index 2 without citation)
  exp.activate();
  assert.equal(last().mode, 'daily-menu');
  exp.chooseViewport();
  assert.equal(last().mode, 'viewport-height');
  assert.equal(last().viewportEditing, true);

  // Shrink height by 10 steps (640 -> 360)
  for (let i = 0; i < 10; i++) exp.handleKey('ArrowDown');
  assert.equal(last().viewportHeight, 640 - 10 * HEIGHT_STEP);

  // Enter moves to viewport-position; ArrowDown moves viewport down by 5 steps (0 -> 100)
  exp.handleKey('Enter');
  assert.equal(last().mode, 'viewport-position');
  for (let i = 0; i < 5; i++) exp.handleKey('ArrowDown');
  assert.equal(last().viewportTop, 5 * TOP_STEP);

  // Backspace returns to viewport-height; Enter back to viewport-position; Enter saves!
  assert.equal(exp.handleBack(), true);
  assert.equal(last().mode, 'viewport-height');
  exp.handleKey('Enter');
  exp.handleKey('Enter');
  assert.equal(last().mode, 'reading');
  assert.equal(last().viewportEditing, false);
  assert.equal(last().viewportHeight, 360);
  assert.equal(last().viewportTop, 100);
  assert.equal(last().rowCount, 10);
  assert.equal(store.values.get(VIEWPORT_STORAGE_KEY), JSON.stringify({ height: 360, top: 100 }));

  // Reopen viewport settings, shrink further, then cancel via Backspace -> restores saved 360 / 100
  exp.activate();
  exp.chooseViewport();
  exp.handleKey('ArrowDown');
  assert.equal(last().viewportHeight, 360 - HEIGHT_STEP);
  assert.equal(exp.handleBack(), true);
  assert.equal(last().mode, 'reading');
  assert.equal(last().viewportHeight, 360);
  assert.equal(last().viewportTop, 100);
  exp.destroy();
});
