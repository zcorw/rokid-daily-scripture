import test from 'node:test';
import assert from 'node:assert/strict';
import { createLibraryExperience } from '../agent/lib/library-experience.js';

const tick = () => new Promise((resolve) => setImmediate(resolve));

function makeCatalog(lang) {
  return {
    books: Array.from({ length: 66 }, (_, i) => ({
      book_id: i + 1,
      name: lang === 'ja' ? `自作書 ${i + 1}` : `自创书 ${i + 1}`,
      chapter_count: 50,
    })),
  };
}

function makeChapter(book_id, number, lang = 'zh-CN') {
  let text = `第${number}章标题\n`;
  const verses = [];
  for (let v = 1; v <= 18; v++) {
    const body = `${v} ` + (lang === 'ja' ? `自作の節${v}本文です。` : `这是自创第${v}节的正文内容。`).repeat(4);
    const start = text.length;
    text += body + '\n';
    verses.push({
      verse: v, verse_id: v, index: v - 1, label: String(v), kind: 'verse',
      text: body, start_utf16: start, end_utf16: start + body.length,
      anchor_id: `b${book_id}-c${number}-v${v}`, offset_match: 'exact',
    });
  }
  return { schema_version: 1, book_id, chapter: number, lang, text, verses };
}

function makeDaily(date, language) {
  return {
    schema_version: 1, date, language,
    scripture: { text: '今天没有括号引用的自创经文。', reference: language === 'ja' ? 'ヨハ 3:16' : '约3:16' },
    commentary: {
      paragraphs: [
        {
          text: language === 'ja'
            ? '解説の最初の引用（詩 15:1）と二番目の引用（ヨハ 3:16。ロマ 8:10）。'
            : '解说第一处引用（诗15:1），还有第二处引用（约3:16；罗8:10）。',
        },
        { text: '这一段没有任何圣经引用。' },
      ],
    },
  };
}

function harness(overrides = {}) {
  const states = [], chapterCalls = [];
  const experience = createLibraryExperience({
    config: { defaultLanguage: 'zh-CN', utcOffsetMinutes: 540 },
    now: () => Date.parse('2026-12-10T01:00:00Z'),
    preferenceStore: null,
    readRecord: async (date, lang) => makeDaily(date, lang),
    readBooks: async (lang) => makeCatalog(lang),
    readChapter: async (id, n, lang) => { chapterCalls.push([id, n, lang]); return makeChapter(id, n, lang); },
    onChange: (state) => states.push(structuredClone(state)),
    ...overrides,
  });
  return { experience, states, chapterCalls, last: () => states.at(-1) };
}

function highlightedText(state) {
  let out = '';
  for (let i = 1; i <= 16; i++) out += state[`line${i}Hl`] || '';
  return out;
}

test('entering a new daily page highlights the first citation and head gestures cycle citations on that page', async () => {
  const h = harness();
  await h.experience.start();
  // Page 0: scripture text has no parenthesized citation
  assert.equal(h.last().hasCitation, false);
  assert.equal(highlightedText(h.last()), '');
  // Page 1: reference section highlights 约3:16
  h.experience.handleKey('ArrowDown');
  assert.equal(h.last().hasCitation, true);
  assert.equal(h.last().citationLabel, '约3:16');
  assert.equal(highlightedText(h.last()), '约3:16');
  // Page 2: commentary has 3 citations; first is auto-highlighted
  h.experience.handleKey('ArrowDown');
  assert.equal(h.last().citationCount, 3);
  assert.equal(h.last().citationIndex, 0);
  assert.equal(h.last().citationLabel, '诗15:1');
  assert.equal(highlightedText(h.last()), '诗15:1');
  assert.match(h.last().dateLabel, /引1\/3/);

  // Right head turn cycles to second citation
  assert.equal(h.experience.handleHeadDirection('right'), true);
  assert.equal(h.last().citationIndex, 1);
  assert.equal(h.last().citationLabel, '约3:16');
  assert.equal(highlightedText(h.last()), '约3:16');

  // Vertical directions and legacy shake/nod are ignored in lr head-control mode
  assert.equal(h.experience.handleHeadDirection('up'), false);
  assert.equal(h.experience.handleHeadDirection('down'), false);
  assert.equal(h.experience.handleHeadDirection('shake'), false);
  assert.equal(h.experience.handleHeadDirection('nod'), false);
  assert.equal(h.last().citationIndex, 1);

  // Right head turn cycles to third citation, then wraps to first
  assert.equal(h.experience.handleHeadDirection('right'), true);
  assert.equal(h.last().citationIndex, 2);
  assert.equal(h.last().citationLabel, '罗8:10');
  assert.equal(h.experience.handleHeadDirection('right'), true);
  assert.equal(h.last().citationIndex, 0);

  // Left head turn steps backward
  assert.equal(h.experience.handleHeadDirection('left'), true);
  assert.equal(h.last().citationIndex, 2);

  // Turning to next page (no citations) clears highlight; turning back resets to first citation
  h.experience.handleKey('ArrowDown');
  assert.equal(h.last().hasCitation, false);
  assert.equal(highlightedText(h.last()), '');
  h.experience.handleKey('ArrowUp');
  assert.equal(h.last().citationIndex, 0);
  assert.equal(highlightedText(h.last()), '诗15:1');
  h.experience.destroy();
});

test('daily menu puts 跳转原文 first, jumps to the cited verse page with highlight, preserves across language switch, and Back returns to daily', async () => {
  const h = harness();
  await h.experience.start();
  // Move to commentary page (3 citations) and select 约3:16 via right head turn
  h.experience.handleKey('ArrowDown');
  h.experience.handleKey('ArrowDown');
  h.experience.handleHeadDirection('right');
  assert.equal(h.last().citationLabel, '约3:16');

  // Single tap opens menu with 跳转原文 at choiceIndex 0
  h.experience.activate();
  assert.equal(h.last().mode, 'daily-menu');
  assert.equal(h.last().hasCitation, true);
  assert.equal(h.last().choiceIndex, 0);
  // Head direction while menu is open does nothing
  assert.equal(h.experience.handleHeadDirection('right'), false);

  // Second tap activates 跳转原文 -> opens John 3 at verse 16 page and highlights verse 16
  await h.experience.activate();
  assert.equal(h.last().module, 'bible');
  assert.equal(h.last().screen, 'chapter');
  assert.equal(h.last().bookId, 43);
  assert.equal(h.last().chapterNumber, 3);
  assert(h.last().pageIndex > 0, 'jumped directly to verse 16 page');
  assert.match(highlightedText(h.last()), /\[16\]16 这是自创第16节/);

  // Language switch inside jumped chapter keeps verse 16 highlighted in Japanese
  h.experience.activate();
  await h.experience.chooseLanguage();
  assert.equal(h.last().selectedLanguage, 'ja');
  assert.match(highlightedText(h.last()), /\[16\]16 自作の節16/);

  // Backspace from citation-jumped chapter returns directly to daily scripture
  assert.equal(h.experience.canHandleBack(), true);
  assert.equal(h.experience.handleBack(), true);
  await tick();
  assert.equal(h.last().module, 'daily');
  assert.equal(h.last().selectedLanguage, 'ja');
  assert.equal(h.last().hasCitation, true);

  // Another Backspace from daily opens the 66-book Bible list normally
  assert.equal(h.experience.handleBack(), true);
  await tick();
  assert.equal(h.last().module, 'bible');
  assert.equal(h.last().screen, 'books');
  h.experience.destroy();
});

test('citation jump failure preserves daily state and Back returns cleanly to daily', async () => {
  const h = harness({ readChapter: async () => { throw new Error('网络暂不可用'); } });
  await h.experience.start();
  h.experience.handleKey('ArrowDown');
  h.experience.handleKey('ArrowDown');
  h.experience.activate();
  await h.experience.activate();
  assert.equal(h.last().module, 'bible');
  assert.equal(h.last().mode, 'bible-error');
  assert.equal(h.experience.handleBack(), true);
  await tick();
  assert.equal(h.last().module, 'daily');
  assert.equal(h.last().citationLabel, '诗15:1');
  h.experience.destroy();
});

test('recent reading follows the citation row and reopens the saved page without a stale highlight', async () => {
  const h = harness();
  await h.experience.start();
  h.experience.handleKey('ArrowDown');
  h.experience.activate();
  await h.experience.activate();
  const page = h.last().pageIndex;
  assert(page > 0);
  h.experience.handleBack();
  h.experience.activate();
  assert.equal(h.last().hasCitation, true);
  assert.equal(h.last().choiceIndex, 0);
  h.experience.handleKey('ArrowDown');
  await h.experience.activate();
  assert.equal(h.last().bookId, 43);
  assert.equal(h.last().pageIndex, page);
  assert.equal(highlightedText(h.last()), '');
  h.experience.handleBack();
  assert.equal(h.last().citationLabel, '约3:16');
  h.experience.destroy();
});

function editionHarness(extra = {}) {
  const catalog = (lang, id = lang + '-a') => ({ ...makeCatalog(lang),
    edition: { edition_id: id, title: '测试译本' + id, revision: '1' } });
  return harness({
    readBooks: async (lang, id) => catalog(lang, id),
    readEditions: async (lang) => ['a', 'b', 'c', 'd'].map(suffix => catalog(lang, lang + '-' + suffix).edition),
    readChapter: async (book, n, lang, id) => ({ ...makeChapter(book, n, lang), edition_id: id }),
    ...extra,
  });
}

async function openJohn(h) {
  await h.experience.start({ lang: 'zh-CN' });
  h.experience.handleKey('ArrowDown');
  h.experience.activate();
  await h.experience.activate();
  assert.equal(h.last().chapterNumber, 3);
  assert.equal(h.last().bookId, 43);
}

test('edition picker follows language, preserves verse highlights and stores independent language preferences', async () => {
  const values = new Map();
  const preferenceStore = { getItem: k => values.get(k), setItem: (k, v) => values.set(k, v) };
  const h = editionHarness({ preferenceStore });
  const e = h.experience;
  await openJohn(h);
  const before = h.last();
  assert.equal(before.editionId, 'zh-CN-a');
  e.activate(); e.handleKey('ArrowDown'); await e.activate();
  assert.equal(h.last().mode, 'edition-list');
  assert.match(h.last().line1, /^✓ /);
  e.handleKey('ArrowDown'); await e.activate();
  assert.equal(h.last().editionId, 'zh-CN-b');
  assert.match(h.last().dateLabel, /测试译本/);
  assert.match(highlightedText(h.last()), /第16节/);
  assert.equal(h.last().historyCount, 2);
  e.activate(); await e.chooseLanguage();
  assert.equal(h.last().editionId, 'ja-a');
  e.activate(); await e.chooseEdition(); e.handleKey('ArrowDown'); e.handleKey('ArrowDown'); await e.activate();
  assert.equal(h.last().editionId, 'ja-c');
  e.activate(); await e.chooseLanguage();
  assert.equal(h.last().editionId, 'zh-CN-b');
  assert.equal(h.last().historyCount, 4);
  assert.match(highlightedText(h.last()), /第16节/);
  e.handleKey('ArrowDown');
  const saved = h.last().pageIndex;
  e.destroy();

  const restarted = editionHarness({ preferenceStore });
  await restarted.experience.start({ lang: 'ja' });
  restarted.experience.activate(); await restarted.experience.chooseRecent();
  assert.equal(restarted.last().editionId, 'zh-CN-b');
  assert.equal(restarted.last().pageIndex, saved);
  assert.deepEqual(restarted.last().highlightedVerses, []);
  restarted.experience.destroy();
  const direct = editionHarness({ preferenceStore });
  await openJohn(direct);
  assert.equal(direct.last().editionId, 'zh-CN-b');
  direct.experience.destroy();
});

test('cancel during discovery or chapter load prevents a late commit, including hide/show', async () => {
  for (const stage of ['discovery', 'chapter', 'hide']) {
    let release;
    const gate = new Promise(resolve => { release = resolve; });
    const h = editionHarness({
      ...(stage === 'discovery' ? { readEditions: () => gate } : {}),
      readChapter: async (book, n, lang, id) => {
        if (id.endsWith('-b')) await gate;
        return { ...makeChapter(book, n, lang), edition_id: id };
      },
    });
    const e = h.experience;
    await openJohn(h);
    const old = h.last();
    e.activate();
    let pending = e.chooseEdition();
    if (stage !== 'discovery') {
      await pending;
      e.handleKey('ArrowDown');
      pending = e.activate();
      await tick();
    }
    assert.equal(h.last().mode, 'bible-loading');
    if (stage === 'hide') { e.hide(); e.show(); } else assert(e.handleBack());
    release([]); await pending;
    assert.equal(h.last().mode, 'reading');
    assert.equal(h.last().editionId, old.editionId);
    assert.equal(h.last().historyCount, 1);
    assert.equal(h.last().pageIndex, old.pageIndex);
    assert.equal(highlightedText(h.last()), highlightedText(old));
    e.destroy();
  }
});

test('selection errors keep the original chapter, retry handles missing verses and compact menu scrolls', async () => {
  let fail = true;
  const h = editionHarness({ hostViewport: { width: 480, height: 148 }, enableViewport: true, onExit() {},
    readChapter: async (book, n, lang, id) => {
      if (id.endsWith('-b') && fail) throw Error('暂时无法读取');
      const chapter = makeChapter(book, n, lang);
      if (id.endsWith('-b')) chapter.verses = chapter.verses.slice(0, 15);
      return { ...chapter, edition_id: id };
    },
  });
  await openJohn(h);
  const e = h.experience;
  const page = h.last().pageIndex;
  e.activate();
  for (let i = 1; i <= 5; i++) {
    e.handleKey('ArrowDown');
    assert.equal(h.last().choiceIndex, i % 5);
    assert(h.last().menuStart <= i % 5 && i % 5 < h.last().menuEnd);
  }
  await e.chooseEdition();
  for (let i = 0; i < 3; i++) e.handleKey('ArrowDown');
  assert.match(h.last().line1, /zh-CN-d/);
  e.handleBack();
  assert.equal(h.last().pageIndex, page);
  e.activate(); await e.chooseEdition(); e.handleKey('ArrowDown'); await e.activate();
  assert.equal(h.last().mode, 'bible-error');
  assert.equal(h.last().editionId, 'zh-CN-a');
  assert.equal(h.last().pageIndex, page);
  assert.equal(h.last().historyCount, 1);
  fail = false; await e.activate();
  assert.equal(h.last().editionId, 'zh-CN-b');
  assert.equal(h.last().pageIndex, 0);
  assert.match(h.last().notice, /该译本无对应节/);
  e.destroy();
});
