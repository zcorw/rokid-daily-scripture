import test from 'node:test';
import assert from 'node:assert/strict';
import { createReadingExperience } from '../agent/lib/reading-experience.js';
import { ReaderError } from '../agent/lib/data-source.js';

// Invented source text only.
function record(date) {
  return { schema_version: 1, date, language: 'ja', scripture: { text: '自作の読み物です。'.repeat(50), reference: '架空 1:1' },
    commentary: { paragraphs: [{ text: '自分で書いた説明です。'.repeat(50) }] } };
}
function localized(date, lang = 'ja') {
  const value = record(date);
  value.language = lang;
  if (lang === 'zh-CN') {
    value.scripture = { text: '完全自创的中文正文。'.repeat(40), reference: '虚构资料 1:1' };
    value.commentary = { paragraphs: [{ text: '完全自创的中文解说。'.repeat(50) }] };
  }
  return value;
}
function deferred() { let resolve; const promise = new Promise((r) => { resolve = r; }); return { promise, resolve }; }
function harness(overrides = {}) {
  const states = [], reads = [], voices = [], timers = new Map(); let serial = 0;
  const readRecord = overrides.readRecord || (async (date) => { reads.push(date); return record(date); });
  const experience = createReadingExperience({
    readRecord, config: { utcOffsetMinutes: 540, timeZoneLabel: 'JST', buildDate: '2026-12-08' },
    now: () => Date.parse('2026-12-08T03:00:00Z'),
    preferenceStore: null,
    onChange: (state) => states.push(structuredClone(state)),
    setTimeoutFn: (fn, ms) => { const id = ++serial; timers.set(id, { fn, ms }); return id; },
    clearTimeoutFn: (id) => timers.delete(id),
    createVoiceInput(callbacks) { const voice = { callbacks, starts: 0, cancels: 0, stops: 0,
      start() { this.starts++; }, cancel() { this.cancels++; }, stop() { this.stops++; } }; voices.push(voice); return voice; },
    ...overrides,
  });
  return { experience, states, reads, voices, timers, last: () => states.at(-1),
    expire() { const tasks = [...timers.values()]; timers.clear(); tasks.forEach((task) => task.fn()); } };
}

test('reading uses four source lines, short date, and continuous key navigation', async () => {
  const h = harness(); await h.experience.start({ date: null });
  assert.equal(h.last().mode, 'reading'); assert.equal(h.last().dateLabel, '12/08');
  assert.equal(h.last().bodyLines.length, 4); assert.equal(h.last().line4, h.last().bodyLines[3]);
  h.experience.handleKey('ArrowDown'); assert.equal(h.last().pageIndex, 1);
  h.experience.handleKey('ArrowUp'); assert.equal(h.last().pageIndex, 0);
  assert.equal(h.experience.handleKey('Backspace'), false); assert.equal(h.experience.handleKey('GlobalHook'), false);
  assert.equal(h.voices.length, 0); assert.equal(h.timers.size, 0);
});
test('daily menu shows recent reading and language, leaving launch date and microphone untouched', async () => {
  const h = harness();
  await h.experience.start({ date: '2026-01-01' });
  h.experience.handleKey('Enter');
  assert.equal(h.last().mode, 'daily-menu');
  assert.equal(h.last().dateLabel, '阅读选项');
  assert.equal(h.last().hasRecent, false);
  assert.equal(h.last().menuTotal, 2);
  h.experience.handleKey('Enter');
  assert.equal(h.last().mode, 'daily-menu');
  h.experience.handleKey('ArrowDown'); assert.equal(h.last().choiceIndex, 1);
  h.experience.handleKey('ArrowDown'); assert.equal(h.last().choiceIndex, 0);
  assert.deepEqual(h.reads, ['2026-01-01']);
  assert.equal(h.voices.length, 0);
});
test('inactivity cancels selection and restores exact date and reading position', async () => {
  const h = harness(); await h.experience.start(); h.experience.handleKey('ArrowDown');
  const original = h.last(); h.experience.activate(); h.experience.handleKey('ArrowUp');
  assert.equal(h.timers.size, 1); assert.equal([...h.timers.values()][0].ms, 8000);
  h.expire(); assert.equal(h.last().mode, 'reading'); assert.equal(h.last().selectedDate, original.selectedDate);
  assert.equal(h.last().pageIndex, original.pageIndex); assert.deepEqual(h.last().bodyLines, original.bodyLines);
  assert.deepEqual(h.reads, ['2026-12-08']);
});
test('selection timer is replaced after every menu movement', async () => {
  const h = harness(); await h.experience.start(); h.experience.activate();
  const first = [...h.timers.keys()][0]; h.experience.handleKey('ArrowDown');
  assert(!h.timers.has(first)); assert.equal(h.timers.size, 1);
  h.experience.cancelSelection(); assert.equal(h.timers.size, 0);
});
test('recent reading requires an active menu and clears the selection timer on success', async () => {
  const entry = { book_id: 2, chapter: 3 };
  const opened = [];
  const h = harness({ getRecent: () => entry, onOpenRecent: (value) => opened.push(value) });
  await h.experience.start();
  h.experience.chooseRecent();
  assert.deepEqual(opened, []);
  h.experience.activate();
  assert.equal(h.last().hasRecent, true);
  h.experience.activate();
  assert.deepEqual(opened, [entry]);
  assert.equal(h.timers.size, 0);
  h.experience.hide();
  h.experience.chooseRecent();
  assert.equal(opened.length, 1);
});

test('Enter on the language row transactionally switches content', async () => {
  const calls = [];
  const h = harness({ readRecord: async (date, lang) => { calls.push([date, lang]); return localized(date, lang); } });
  await h.experience.start({ section: 'commentary' });
  h.experience.handleKey('ArrowDown');
  h.experience.activate();
  assert.equal(h.last().choiceIndex, 0);
  h.experience.handleKey('ArrowUp'); assert.equal(h.last().choiceIndex, 1);
  const switching = h.experience.activate();
  assert.equal(h.last().mode, 'language-loading');
  assert.equal(h.last().selectedLanguage, 'ja', 'candidate is not prematurely committed');
  assert.equal(h.last().candidateLanguage, 'zh-CN');
  assert.equal(h.last().candidateLanguageLabel, '中文');
  await switching;
  assert.equal(h.last().mode, 'reading');
  assert.equal(h.last().selectedDate, '2026-12-08');
  assert.equal(h.last().selectedLanguage, 'zh-CN');
  assert.equal(h.last().selectedSection, 'commentary');
  assert.equal(h.last().languageLabel, '中文');
  assert.match(h.last().sectionLabel, /^解说 .* · 中文$/);
  assert.equal(h.last().marker, 'RDS-AGENT-20261212-K');
  assert.equal(h.timers.size, 0);
  assert.equal(h.voices.length, 0, 'language selection must never activate microphone');
  assert.deepEqual(calls, [['2026-12-08', 'ja'], ['2026-12-08', 'zh-CN']]);
  h.experience.activate(); await h.experience.chooseLanguage();
  assert.equal(h.last().selectedLanguage, 'ja');
  assert.match(h.last().sectionLabel, / · 日文$/);
});

test('missing language preserves old body/page and language-error timeout restores reading unchanged', async () => {
  const h = harness({ readRecord: async (date, lang) => {
    if (lang === 'zh-CN') throw new ReaderError('NO_LANGUAGE', 'missing');
    return localized(date, lang);
  } });
  await h.experience.start(); h.experience.handleKey('ArrowDown');
  const original = h.last(); h.experience.activate();
  await h.experience.chooseLanguage();
  assert.equal(h.last().mode, 'language-error');
  assert.match(h.last().notice, /所选语言/);
  assert.equal(h.last().selectedLanguage, 'ja');
  assert.equal(h.last().pageIndex, original.pageIndex);
  assert.deepEqual(h.last().bodyLines, original.bodyLines);
  assert.equal([...h.timers.values()][0].ms, 8000);
  h.expire();
  assert.equal(h.last().mode, 'reading');
  assert.equal(h.last().selectedLanguage, 'ja');
  assert.equal(h.last().pageIndex, original.pageIndex);
  assert.deepEqual(h.last().bodyLines, original.bodyLines);
});

test('Enter in language-error retries the same candidate and only a success commits the language', async () => {
  let fail = true; const calls = [];
  const h = harness({ readRecord: async (date, lang) => {
    calls.push(lang);
    if (lang === 'zh-CN' && fail) throw new ReaderError('SERVICE', '服务暂不可用');
    return localized(date, lang);
  } });
  await h.experience.start(); h.experience.activate(); await h.experience.chooseLanguage();
  assert.equal(h.last().mode, 'language-error');
  fail = false; await h.experience.activate();
  assert.equal(h.last().mode, 'reading');
  assert.equal(h.last().selectedLanguage, 'zh-CN');
  assert.deepEqual(calls, ['ja', 'zh-CN', 'zh-CN']);
});

test('cancel, hide, restart or destroy prevent a late language load from committing or changing restored page', async () => {
  for (const action of ['cancel', 'hide', 'restart', 'destroy']) {
    const pending = deferred();
    const h = harness({ readRecord: async (date, lang) => lang === 'zh-CN' ? pending.promise : localized(date, lang) });
    await h.experience.start(); h.experience.handleKey('ArrowDown'); const original = h.last();
    h.experience.activate(); const operation = h.experience.chooseLanguage();
    assert.equal(h.last().mode, 'language-loading');
    if (action === 'cancel') h.experience.cancelSelection();
    if (action === 'hide') h.experience.hide();
    if (action === 'restart') await h.experience.start({ date: '2026-12-10' });
    if (action === 'destroy') h.experience.destroy();
    const count = h.states.length;
    pending.resolve(localized('2026-12-08', 'zh-CN')); await operation;
    assert.equal(h.states.length, count, action);
    if (action === 'hide') h.experience.show();
    if (action !== 'destroy') {
      assert.equal(h.last().mode, 'reading');
      assert.equal(h.last().selectedLanguage, 'ja');
      assert.equal(h.last().selectedDate, action === 'restart' ? '2026-12-10' : '2026-12-08');
      if (action !== 'restart') {
        assert.equal(h.last().pageIndex, original.pageIndex);
        assert.deepEqual(h.last().bodyLines, original.bodyLines);
      }
    }
  }
});

test('quickSwitchLanguage toggles ja and zh-CN directly from daily reading while keeping date and syncing scripture/commentary', async () => {
  const calls = [];
  const h = harness({ readRecord: async (date, lang) => { calls.push([date, lang]); return localized(date, lang); } });
  await h.experience.start({ date: '2026-12-10', section: 'commentary' });
  assert.equal(h.last().mode, 'reading');
  assert.equal(h.last().selectedLanguage, 'ja');
  assert.equal(h.last().selectedDate, '2026-12-10');
  assert.equal(h.last().selectedSection, 'commentary');

  // Switch ja -> zh-CN directly without entering daily-menu
  assert.equal(h.experience.quickSwitchLanguage(), true);
  assert.equal(h.last().mode, 'language-loading');
  assert.equal(h.experience.quickSwitchLanguage(), false, 'duplicate switch while loading is ignored');
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(h.last().mode, 'reading');
  assert.equal(h.last().selectedDate, '2026-12-10');
  assert.equal(h.last().selectedLanguage, 'zh-CN');
  assert.equal(h.last().selectedSection, 'commentary');
  assert.match(h.last().line1, /完全自创的中文解说/);

  // Navigate back to scripture and verify scripture also synced to zh-CN
  while (h.last().pageIndex > 0) h.experience.handleKey('ArrowUp');
  assert.equal(h.last().selectedSection, 'scripture');
  assert.match(h.last().line1, /完全自创的中文正文/);

  // Switch zh-CN -> ja directly
  assert.equal(h.experience.quickSwitchLanguage(), true);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(h.last().mode, 'reading');
  assert.equal(h.last().selectedDate, '2026-12-10');
  assert.equal(h.last().selectedLanguage, 'ja');
  assert.equal(h.last().selectedSection, 'scripture');
  assert.match(h.last().line1, /自作の読み物です/);
  assert.equal(h.voices.length, 0);
  assert.deepEqual(calls, [['2026-12-10', 'ja'], ['2026-12-10', 'zh-CN'], ['2026-12-10', 'ja']]);

  // Must not trigger inside daily-menu, hidden, or destroyed states
  h.experience.activate();
  assert.equal(h.last().mode, 'daily-menu');
  assert.equal(h.experience.quickSwitchLanguage(), false);
  h.experience.cancelSelection();
  h.experience.hide();
  assert.equal(h.experience.quickSwitchLanguage(), false);
  h.experience.destroy();
  assert.equal(h.experience.quickSwitchLanguage(), false);
});
