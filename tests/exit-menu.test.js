import test from 'node:test';
import assert from 'node:assert/strict';
import { createLibraryExperience } from '../agent/lib/library-experience.js';

function makeCatalog(lang) {
  return {
    books: Array.from({ length: 66 }, (_, i) => ({
      book_id: i + 1, name: `自创书 ${i + 1}`, chapter_count: 3,
    })),
  };
}

function makeChapter(book_id, chapter, lang = 'zh-CN') {
  const text = '自创经文正文。';
  return {
    schema_version: 1, book_id, chapter, lang, text,
    verses: [{ verse: 1, verse_id: 1, index: 0, label: '1', kind: 'verse', text, start_utf16: 0, end_utf16: text.length, anchor_id: `b${book_id}-c${chapter}-v1`, offset_match: 'exact' }],
  };
}

function makeDaily(date, language) {
  return {
    schema_version: 1, date, language,
    scripture: { text: '没有引用的经文。', reference: '约3:16' },
    commentary: { paragraphs: [{ text: '带括号引用（诗15:1）的解说。' }] },
  };
}

function harness() {
  const states = [];
  let exits = 0;
  const experience = createLibraryExperience({
    config: { defaultLanguage: 'zh-CN', utcOffsetMinutes: 540 },
    now: () => Date.parse('2026-12-11T01:00:00Z'),
    preferenceStore: null,
    readRecord: async (date, lang) => makeDaily(date, lang),
    readBooks: async (lang) => makeCatalog(lang),
    readChapter: async (id, n, lang) => makeChapter(id, n, lang),
    onExit: () => { exits++; },
    onChange: (state) => states.push(structuredClone(state)),
  });
  return { experience, states, getExits: () => exits, last: () => states.at(-1) };
}

test('daily menu places Exit Agent at bottom with and without citation and activates onExit', async () => {
  const h = harness();
  await h.experience.start();
  // Page 0: no citation -> 4 items (0:date, 1:lang, 2:voice, 3:exit)
  assert.equal(h.last().hasCitation, false);
  assert.equal(h.last().canExit, true);
  h.experience.activate();
  assert.equal(h.last().mode, 'date-menu');
  h.experience.handleKey('ArrowUp');
  assert.equal(h.last().choiceIndex, 3);
  h.experience.activate();
  assert.equal(h.getExits(), 1);
  assert.equal(h.last().mode, 'reading');

  // Page 2: has citation -> 5 items (0:jump, 1:date, 2:lang, 3:voice, 4:exit)
  h.experience.handleKey('ArrowDown');
  h.experience.handleKey('ArrowDown');
  assert.equal(h.last().hasCitation, true);
  h.experience.activate();
  assert.equal(h.last().mode, 'date-menu');
  h.experience.handleKey('ArrowUp');
  assert.equal(h.last().choiceIndex, 4);
  h.experience.activate();
  assert.equal(h.getExits(), 2);

  // Direct chooseExit outside menu does nothing
  h.experience.chooseExit();
  assert.equal(h.getExits(), 2);
  h.experience.destroy();
});

test('Bible chapter menu places Exit Agent at bottom and activates onExit', async () => {
  const h = harness();
  await h.experience.start();
  h.experience.handleKey('ArrowDown');
  h.experience.handleKey('ArrowDown');
  h.experience.activate();
  await h.experience.activate(); // jump to Psalm 15
  assert.equal(h.last().module, 'bible');
  assert.equal(h.last().screen, 'chapter');

  // Open Bible menu: 3 items (0:lang, 1:daily, 2:exit)
  h.experience.activate();
  assert.equal(h.last().mode, 'bible-menu');
  assert.equal(h.last().canExit, true);
  h.experience.handleKey('ArrowUp');
  assert.equal(h.last().choiceIndex, 2);
  h.experience.activate();
  assert.equal(h.getExits(), 1);
  h.experience.destroy();
});
