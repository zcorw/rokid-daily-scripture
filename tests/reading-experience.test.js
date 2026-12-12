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
test('date menu and day adjustment do not load candidate records before confirmation', async () => {
  const h = harness(); await h.experience.start(); h.experience.handleKey('ArrowDown');
  h.experience.handleKey('Enter'); assert.equal(h.last().mode, 'date-menu');
  assert.equal(h.last().candidateDate, '2026-12-08'); assert.equal(h.last().choiceIndex, 0);
  h.experience.handleKey('ArrowDown'); assert.equal(h.last().choiceIndex, 1);
  h.experience.handleKey('ArrowUp'); assert.equal(h.last().choiceIndex, 0);
  h.experience.handleKey('Enter'); assert.equal(h.last().mode, 'date-adjust');
  h.experience.handleKey('ArrowDown'); assert.equal(h.last().candidateDate, '2026-12-09');
  assert.deepEqual(h.reads, ['2026-12-08']); assert.equal(h.last().selectedDate, '2026-12-08');
  await h.experience.activate(); assert.equal(h.last().mode, 'reading');
  assert.equal(h.last().selectedDate, '2026-12-09'); assert.equal(h.last().pageIndex, 0);
});
test('inactivity cancels selection and restores exact date and reading position', async () => {
  const h = harness(); await h.experience.start(); h.experience.handleKey('ArrowDown');
  const original = h.last(); h.experience.activate(); h.experience.chooseDate(); h.experience.handleKey('ArrowUp');
  assert.equal(h.timers.size, 1); assert.equal([...h.timers.values()][0].ms, 8000);
  h.expire(); assert.equal(h.last().mode, 'reading'); assert.equal(h.last().selectedDate, original.selectedDate);
  assert.equal(h.last().pageIndex, original.pageIndex); assert.deepEqual(h.last().bodyLines, original.bodyLines);
  assert.deepEqual(h.reads, ['2026-12-08']);
});
test('selection timer is replaced after every menu or date adjustment', async () => {
  const h = harness(); await h.experience.start(); h.experience.activate();
  const first = [...h.timers.keys()][0]; h.experience.handleKey('ArrowDown');
  assert(!h.timers.has(first)); assert.equal(h.timers.size, 1);
  h.experience.cancelSelection(); assert.equal(h.timers.size, 0);
});
test('voice starts only at the selected entry and recognition requires confirmation', async () => {
  const h = harness(); await h.experience.start({ date: '2026-01-01' });
  h.experience.chooseVoice(); assert.equal(h.voices.length, 0, 'no hidden microphone action in reading mode');
  h.experience.activate(); h.experience.handleKey('ArrowDown'); h.experience.handleKey('ArrowDown'); h.experience.activate();
  assert.equal(h.last().mode, 'voice-listening'); assert.equal(h.voices[0].starts, 1); assert.equal(h.timers.size, 0);
  h.voices[0].callbacks.onPartial('明'); assert.equal(h.last().voiceText, '明');
  h.voices[0].callbacks.onFinal('明天'); assert.equal(h.last().mode, 'voice-confirm');
  assert.equal(h.last().candidateDate, '2026-12-09', 'relative speech is based on today rather than historical reading');
  assert.equal(h.last().selectedDate, '2026-01-01'); assert.deepEqual(h.reads, ['2026-01-01']);
  assert.equal(h.voices[0].cancels, 1); await h.experience.activate();
  assert.equal(h.last().selectedDate, '2026-12-09'); assert.equal(h.last().mode, 'reading');
});
test('unrecognized speech retains old content and permits explicit retry or manual selection', async () => {
  const h = harness(); await h.experience.start(); h.experience.activate(); h.experience.chooseVoice();
  h.voices[0].callbacks.onFinal('随便哪一天'); assert.equal(h.last().mode, 'voice-error');
  assert.equal(h.last().selectedDate, '2026-12-08'); assert.equal(h.reads.length, 1);
  h.experience.activate(); assert.equal(h.voices.length, 2); assert.equal(h.last().mode, 'voice-listening');
  h.voices[1].callbacks.onError({ message: '麦克风权限已拒绝' }); assert.equal(h.last().mode, 'voice-error');
  h.experience.handleKey('ArrowUp'); assert.equal(h.last().mode, 'date-menu');
  h.experience.chooseDate(); assert.equal(h.last().mode, 'date-adjust');
});
test('finalized or cancelled voice callbacks cannot change subsequent selection', async () => {
  const h = harness(); await h.experience.start(); h.experience.activate(); h.experience.chooseVoice();
  const callbacks = h.voices[0].callbacks; callbacks.onFinal('昨天');
  const candidate = h.last().candidateDate; callbacks.onFinal('明天'); callbacks.onError('late');
  assert.equal(h.last().candidateDate, candidate); assert.equal(h.last().mode, 'voice-confirm');
  h.experience.cancelSelection(); callbacks.onPartial('late'); assert.equal(h.last().mode, 'reading');
});
test('single click during listening requests a graceful stop without immediately loading a date', async () => {
  const h = harness(); await h.experience.start(); h.experience.activate(); h.experience.chooseVoice(); h.experience.activate();
  assert.equal(h.voices[0].stops, 1); assert.equal(h.last().mode, 'voice-listening'); assert.equal(h.reads.length, 1);
});
test('failed confirmed selection preserves original record and page without needing a reload', async () => {
  const calls = [];
  const h = harness({ readRecord: async (date) => { calls.push(date); if (date === '2026-12-09') throw new ReaderError('NO_DATA', 'absent'); return record(date); } });
  await h.experience.start(); h.experience.handleKey('ArrowDown'); const original = h.last();
  h.experience.activate(); h.experience.chooseDate(); h.experience.handleKey('ArrowDown'); await h.experience.activate();
  assert.equal(h.last().mode, 'date-error'); assert.match(h.last().notice, /没有/);
  assert.equal(h.last().selectedDate, original.selectedDate); assert.equal(h.last().pageIndex, original.pageIndex);
  h.expire(); assert.equal(h.last().mode, 'reading'); assert.deepEqual(h.last().bodyLines, original.bodyLines);
  assert.deepEqual(calls, ['2026-12-08', '2026-12-09']);
});
test('hide cancels microphone and selection, and a late load or speech cannot change restored content', async () => {
  const pending = deferred();
  const h = harness({ readRecord: async (date) => date === '2026-12-09' ? pending.promise : record(date) });
  await h.experience.start(); h.experience.activate(); h.experience.chooseVoice(); const callbacks = h.voices[0].callbacks;
  h.experience.hide(); assert.equal(h.voices[0].cancels, 1); assert.equal(h.timers.size, 0);
  const count = h.states.length; callbacks.onFinal('明天'); assert.equal(h.states.length, count);
  h.experience.show(); assert.equal(h.last().mode, 'reading'); h.experience.activate(); h.experience.chooseDate();
  h.experience.handleKey('ArrowDown'); const operation = h.experience.activate(); assert.equal(h.last().mode, 'date-loading');
  h.experience.hide(); pending.resolve(record('2026-12-09')); await operation; h.experience.show();
  assert.equal(h.last().selectedDate, '2026-12-08'); assert.equal(h.last().mode, 'reading');
});
test('destroy is terminal and cancels outstanding voice and selection timers', async () => {
  const h = harness(); await h.experience.start(); h.experience.activate(); h.experience.chooseVoice();
  const callbacks = h.voices[0].callbacks; h.experience.destroy(); const count = h.states.length;
  h.experience.show(); h.experience.activate(); h.experience.chooseVoice(); await h.experience.start(); callbacks.onFinal('今天');
  assert.equal(h.states.length, count); assert.equal(h.voices[0].cancels, 1); assert.equal(h.timers.size, 0);
});
test('explicit cancellation of a pending confirmation also prevents the session commit', async () => {
  const pending = deferred();
  const h = harness({ readRecord: async (date) => date === '2026-12-09' ? pending.promise : record(date) });
  await h.experience.start(); h.experience.handleKey('ArrowDown'); const original = h.last();
  h.experience.activate(); h.experience.chooseDate(); h.experience.handleKey('ArrowDown');
  const operation = h.experience.activate(); h.experience.cancelSelection();
  pending.resolve(record('2026-12-09')); await operation;
  assert.equal(h.last().selectedDate, original.selectedDate); assert.equal(h.last().pageIndex, original.pageIndex);
  assert.deepEqual(h.last().bodyLines, original.bodyLines);
});

test('restart during a pending confirmation returns to reading and prevents the old date from committing', async () => {
  const pending = deferred(), calls = [];
  const h = harness({ readRecord: async (date) => {
    calls.push(date);
    return date === '2026-12-09' ? pending.promise : record(date);
  } });
  await h.experience.start({ date: '2026-12-08' });
  h.experience.handleKey('ArrowDown');
  h.experience.activate(); h.experience.chooseDate(); h.experience.handleKey('ArrowDown');
  const confirmation = h.experience.activate();
  assert.equal(h.last().mode, 'date-loading');
  assert.equal(h.last().candidateDate, '2026-12-09');
  await h.experience.start({ date: '2026-12-10' });
  assert.equal(h.last().mode, 'reading');
  assert.equal(h.last().phase, 'ready');
  assert.equal(h.last().selectedDate, '2026-12-10');
  assert.equal(h.last().pageIndex, 0);
  assert.equal(h.last().candidateDate, '');
  assert.equal(h.last().notice, '');
  assert.equal(h.last().voiceText, '');
  assert.equal(h.timers.size, 0);
  const count = h.states.length, restarted = h.last();
  pending.resolve(record('2026-12-09'));
  await confirmation;
  assert.equal(h.states.length, count, 'old confirmation cannot emit or restore date-loading');
  assert.deepEqual(h.last(), restarted);
  assert.deepEqual(calls, ['2026-12-08', '2026-12-09', '2026-12-10']);
});

test('restart cancels active voice input and ignores all of its late callbacks', async () => {
  const h = harness();
  await h.experience.start({ date: '2026-12-08' });
  h.experience.activate(); h.experience.chooseVoice();
  const voice = h.voices[0];
  voice.callbacks.onPartial('十二月');
  assert.equal(h.last().mode, 'voice-listening');
  assert.equal(h.last().voiceText, '十二月');
  await h.experience.start({ date: '2026-12-10' });
  assert.equal(voice.cancels, 1);
  assert.equal(h.voices.length, 1, 'restart does not automatically open another microphone');
  assert.equal(h.last().mode, 'reading');
  assert.equal(h.last().selectedDate, '2026-12-10');
  assert.equal(h.last().pageIndex, 0);
  assert.equal(h.last().candidateDate, '');
  assert.equal(h.last().voiceText, '');
  assert.equal(h.last().notice, '');
  assert.equal(h.timers.size, 0);
  const count = h.states.length, restarted = h.last();
  voice.callbacks.onState('listening');
  voice.callbacks.onPartial('明天');
  voice.callbacks.onFinal('明天');
  voice.callbacks.onError({ message: 'late error' });
  assert.equal(h.states.length, count);
  assert.deepEqual(h.last(), restarted);
  assert.deepEqual(h.reads, ['2026-12-08', '2026-12-10']);
});

test('menu order is date/language/voice and Enter on language transactionally switches content', async () => {
  const calls = [];
  const h = harness({ readRecord: async (date, lang) => { calls.push([date, lang]); return localized(date, lang); } });
  await h.experience.start({ section: 'commentary' });
  h.experience.handleKey('ArrowDown');
  h.experience.activate();
  assert.equal(h.last().choiceIndex, 0);
  h.experience.handleKey('ArrowUp'); assert.equal(h.last().choiceIndex, 2);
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
  assert.equal(h.last().marker, 'RDS-AGENT-20261211-J');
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

test('voice changes only the date and retains the selected Chinese text language', async () => {
  const calls = [];
  const h = harness({ readRecord: async (date, lang) => { calls.push([date, lang]); return localized(date, lang); } });
  await h.experience.start({ lang: 'zh-CN' });
  h.experience.activate(); h.experience.chooseVoice();
  h.voices[0].callbacks.onFinal('明天');
  await h.experience.activate();
  assert.equal(h.last().selectedDate, '2026-12-09');
  assert.equal(h.last().selectedLanguage, 'zh-CN');
  assert.deepEqual(calls, [['2026-12-08', 'zh-CN'], ['2026-12-09', 'zh-CN']]);
});
