import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { getAgentLayout, getHostViewport, highlightLineFields, lineFields } from '../agent/lib/agent-layout.js';

const pageSource = await readFile(new URL('../agent/pages/index/index.ink', import.meta.url), 'utf8');
const cardSource = await readFile(new URL('../agent/components/scripture-card/index.ink', import.meta.url), 'utf8');
const manifest = JSON.parse(await readFile(new URL('../agent/app.json', import.meta.url), 'utf8'));

// Execute the actual trusted SFC script, replacing imports with test doubles.
// Native template rendering, event bubbling and microphone access require host testing.
function definition(source, injected = {}) {
  const setup = source.match(/<script setup>\s*([\s\S]*?)<\/script>/)?.[1];
  assert(setup, 'SFC has a setup script');
  const script = setup.replace(/^import[^\n]+;\s*$/gm, '')
    .replace(/export default\s+/, 'globalThis.definition = ');
  const context = { String, Number, Boolean, Array, Object, console: { log() {} }, ...injected };
  vm.runInNewContext(script, context, { timeout: 1000 });
  return context.definition;
}

function pageHarness() {
  const calls = [], sourceArguments = [], factoryArguments = [], patches = [];
  const config = { mode: 'bundled', utcOffsetMinutes: 540, timeZoneLabel: 'JST' };
  const records = { '2026-12-08': { date: '2026-12-08', text: '自作テスト資料。' } };
  const readRecord = async () => records['2026-12-08'];
  const experience = Object.fromEntries(['start', 'show', 'hide', 'destroy', 'handleKey', 'handleBack', 'handleHeadGesture', 'activate', 'chooseCitation', 'chooseDate', 'chooseLanguage', 'chooseVoice', 'chooseViewport', 'chooseExit', 'returnDaily', 'openHistory', 'startBookSearch', 'setHostViewport']
    .map((name) => [name, (...args) => calls.push([name, ...args])]));
  experience.canHandleBack = () => false;
  const page = definition(pageSource, {
    config, records, getAgentLayout, getHostViewport, highlightLineFields, lineFields,
    createDataSource(options) { sourceArguments.push(options); return readRecord; },
    createLibraryExperience(options) { factoryArguments.push(options); return experience; },
    createBibleDataSource() { return { readBooks() {}, readChapter() {} }; },
  });
  const instance = {
    ...page,
    data: structuredClone(page.data),
    setData(patch) { patches.push(patch); Object.assign(this.data, patch); },
  };
  return { instance, calls, sourceArguments, factoryArguments, patches, config, records, readRecord, experience };
}

function cardHarness(mode) {
  const card = definition(cardSource);
  const events = [];
  const instance = {
    data: Object.fromEntries(Object.entries(card.properties).map(([key, property]) => [key, property.value])),
    triggerEvent(name) { events.push(name); },
    ...card.methods,
  };
  instance.data.mode = mode;
  return { card, instance, events };
}

test('the declared entry is an immersive Page with optional date, language and section arguments', () => {
  const page = JSON.parse(pageSource.match(/<script def>\s*([\s\S]*?)<\/script>/)[1]);
  assert.equal(manifest.entryPagePath, 'pages/index/index');
  assert(manifest.pages.includes(manifest.entryPagePath));
  assert.equal(page.target, '_blank');
  assert.equal(page.schema.data.properties.date.type, 'string');
  assert(!page.schema.data.required?.includes('date'));
  assert.deepEqual(page.schema.data.properties.section.enum, ['scripture', 'commentary']);
  assert.deepEqual(page.schema.data.properties.lang.enum, ['ja', 'zh-CN']);
  assert(!page.schema.data.required?.includes('lang'));
});

test('Page load passes null or explicit launch arguments to the controller without creating UI state from the controller object', () => {
  for (const query of [null, undefined, { date: '2026-11-30', section: 'commentary', lang: 'zh-CN' }, { lang: 'ja' }]) {
    const h = pageHarness();
    h.instance.onLoad(query);
    assert.equal(h.sourceArguments.length, 1);
    assert.equal(h.sourceArguments[0].config, h.config);
    assert.equal(h.sourceArguments[0].records, h.records);
    assert.equal(h.factoryArguments.length, 1);
    assert.equal(h.factoryArguments[0].config, h.config);
    assert.equal(h.factoryArguments[0].readRecord, h.readRecord);
    assert.equal(typeof h.factoryArguments[0].onChange, 'function');
    assert.equal(h.instance.experience, h.experience);
    assert.deepEqual(h.calls, [['start', query]]);
    assert.equal(h.patches.length, 0);
    assert(!Object.values(h.instance.data).includes(h.experience));
  }
});

test('controller view patches reach all four string lines and menu fields through setData', () => {
  const h = pageHarness();
  h.instance.onLoad(null);
  const patch = {
    mode: 'reading', dateLabel: '12/08', sectionLabel: '经文 1/6',
    line1: '第一の自作行。', line2: '第二の自作行。', line3: '', line4: '第四の自作行。', statusLabel: '',
    choiceIndex: 2, candidateDate: '2026-12-09', languageLabel: '中文', selectedLanguage: 'zh-CN', voiceText: '明日', notice: '',
  };
  h.factoryArguments[0].onChange(patch);
  assert.equal(h.patches.length, 1);
  for (const [key, value] of Object.entries(patch)) assert.equal(h.instance.data[key], value);
  for (const key of ['line1', 'line2', 'line3', 'line4']) assert.equal(typeof h.instance.data[key], 'string');
  assert.doesNotThrow(() => JSON.stringify(h.instance.data));
});

test('Page consumes each reading key once and leaves root Backspace and GlobalHook to the host', () => {
  const h = pageHarness();
  h.instance.onLoad(null);
  h.calls.length = 0;
  for (const code of ['ArrowUp', 'ArrowDown', 'Enter']) {
    const start = h.calls.length;
    h.instance.onKeyUp({ code, preventDefault() { h.calls.push(['preventDefault', code]); } });
    assert.deepEqual(h.calls.slice(start), [['preventDefault', code], ['handleKey', code]]);
  }
  const count = h.calls.length;
  for (const code of ['Backspace', 'GlobalHook', 'Escape']) {
    h.instance.onKeyUp({ code, preventDefault() { throw new Error(`Unexpected interception of ${code}`); } });
  }
  assert.equal(h.calls.length, count);
});

test('Page custom events forward one activation, date, language or voice choice to the controller', () => {
  const h = pageHarness();
  h.instance.onLoad(null);
  h.calls.length = 0;
  h.instance.onReaderActivate();
  h.instance.onChooseCitation();
  h.instance.onChooseDate();
  h.instance.onChooseLanguage();
  h.instance.onChooseVoice();
  h.instance.onChooseViewport();
  h.instance.onReturnDaily();
  h.instance.onExitAgent();
  assert.deepEqual(h.calls, [['activate'], ['chooseCitation'], ['chooseDate'], ['chooseLanguage'], ['chooseVoice'], ['chooseViewport'], ['returnDaily'], ['chooseExit']]);
});

test('Page exitAgent stops world awareness and invokes wx.exitMiniProgram or window.close fallback', () => {
  const calls = [];
  const pageWithWx = definition(pageSource, {
    config: {}, records: {}, getAgentLayout, getHostViewport, highlightLineFields, lineFields,
    createDataSource() { return () => {}; }, createLibraryExperience() { return {}; }, createBibleDataSource() { return {}; },
    wx: { exitMiniProgram(opts) { calls.push('wx.exitMiniProgram'); opts.fail?.(); } },
    window: { close() { calls.push('window.close'); } },
  });
  pageWithWx.disableWorldAwareness = () => calls.push('disableWorldAwareness');
  assert.equal(pageWithWx.exitAgent(), true);
  assert.deepEqual(calls, ['disableWorldAwareness', 'wx.exitMiniProgram', 'window.close']);
});

test('Page enables world awareness on load/show, disables on hide/unload, and forwards head gestures', () => {
  const h = pageHarness();
  const awareness = [];
  h.instance.enableWorldAwareness = (opts) => awareness.push(['enable', opts?.mode]);
  h.instance.disableWorldAwareness = () => awareness.push(['disable']);
  h.experience.handleHeadGesture = (g) => { h.calls.push(['handleHeadGesture', g]); return g === 'shake'; };
  h.instance.onLoad(null);
  let prevented = 0;
  h.instance.onHeadGesture({ gesture: 'shake', preventDefault() { prevented++; } });
  h.instance.onHeadGesture({ gesture: 'unknown', preventDefault() { prevented++; } });
  h.instance.onHide();
  h.instance.onShow();
  h.instance.onUnload();
  assert.equal(prevented, 1);
  assert.deepEqual(awareness, [
    ['enable', 'normal'],
    ['disable'],
    ['enable', 'normal'],
    ['disable'],
  ]);
});

test('Backspace cancels host return before internal navigation, but root returns to host', () => {
  const h = pageHarness(); h.instance.onLoad(); h.calls.length = 0;
  const event = { code: 'Backspace', preventDefault() { h.calls.push(['preventDefault']); } };
  h.experience.canHandleBack = () => true;
  h.instance.onKeyUp(event); assert.deepEqual(h.calls, [['preventDefault'], ['handleBack']]);
  h.calls.length = 0; h.experience.canHandleBack = () => false;
  h.instance.onKeyUp(event); assert.deepEqual(h.calls, []);
});

test('Page lifecycle hides, shows and destroys its controller, then ignores late input and duplicate unload', () => {
  const h = pageHarness();
  h.instance.onLoad(null);
  h.calls.length = 0;
  h.instance.onHide();
  h.instance.onShow();
  h.instance.onUnload();
  assert.equal(h.instance.experience, null);
  h.instance.onUnload();
  h.instance.onShow();
  h.instance.onHide();
  h.instance.onReaderActivate();
  h.instance.onChooseDate();
  h.instance.onChooseLanguage();
  h.instance.onChooseVoice();
  h.instance.onKeyUp({ code: 'Enter', preventDefault() { throw new Error('Unmounted Page intercepted input'); } });
  assert.deepEqual(h.calls, [['hide'], ['show'], ['destroy']]);
});

test('component activation forwards reading, language retry and voice actions while blocking menu and loading taps', () => {
  for (const mode of ['reading', 'date-adjust', 'voice-listening', 'voice-confirm', 'voice-error', 'date-error', 'language-error']) {
    const h = cardHarness(mode);
    h.instance.activateReader();
    assert.deepEqual(h.events, ['readeractivate'], mode);
  }
  for (const mode of ['date-menu', 'date-loading', 'language-loading']) {
    const h = cardHarness(mode);
    h.instance.activateReader();
    assert.deepEqual(h.events, [], mode);
  }
});

test('component date, language and voice choices emit distinct events without a reader activation', () => {
  const h = cardHarness('date-menu');
  h.instance.chooseDate();
  h.instance.activateReader();
  h.instance.chooseLanguage();
  h.instance.activateReader();
  h.instance.chooseVoice();
  h.instance.activateReader();
  assert.deepEqual(h.events, ['choosedate', 'chooselanguage', 'choosevoice']);
});

test('the component boundary isolates date voice and the conditional book-search entry', () => {
  const { card } = cardHarness('reading');
  for (const key of ['line1', 'line2', 'line3', 'line4']) {
    assert.equal(card.properties[key].type, String);
    assert.equal(card.properties[key].value, '');
    assert.match(pageSource, new RegExp(`${key}="\\{\\{${key}\\}\\}"`));
  }
  const template = cardSource.match(/<template>\s*([\s\S]*?)<\/template>/)[1];
  assert.equal((template.match(/<button\b/g) || []).length, 1);
  assert.match(template, /<view\b[^>]*ink:if="\{\{bookSearchVisible\}\}"[^>]*catchtap="searchBooks"/);
  assert.match(template, /<button\b[^>]*catchtap="chooseVoice"[^>]*>语音指定日期<\/button>/);
  assert.match(template, /<view\b[^>]*class="date-choice[^>]*catchtap="chooseDate"/);
  assert.match(template, /<view\b[^>]*class="language-choice[^>]*catchtap="chooseLanguage"/);
  assert.equal(card.properties.languageLabel.type, String);
  assert.equal(card.properties.languagePersistence.type, String);
  assert.match(pageSource, /languagePersistence="\{\{languagePersistence\}\}"/);
  assert.match(template, /languagePersistence === 'session' \? '（本次）'/);
  assert.match(pageSource, /languageLabel="\{\{languageLabel\}\}"/);
  assert.match(pageSource, /bindreaderactivate="onReaderActivate"/);
  assert.match(pageSource, /bindchoosedate="onChooseDate"/);
  assert.match(pageSource, /bindchooselanguage="onChooseLanguage"/);
  assert.match(pageSource, /bindchoosevoice="onChooseVoice"/);
});

test('the explicit book-search and reading-history entries forward independent events', () => {
  const h = cardHarness('library-list'); h.instance.searchBooks(); h.instance.openHistory(); assert.deepEqual(h.events, ['searchbooks', 'openhistory']);
  const page = pageHarness(); page.instance.onLoad(); page.calls.length = 0;
  page.instance.onBookSearch(); page.instance.onOpenHistory(); assert.deepEqual(page.calls, [['startBookSearch'], ['openHistory']]);
  assert.match(pageSource, /bindsearchbooks="onBookSearch"/);
  assert.match(pageSource, /bindopenhistory="onOpenHistory"/);
  const template = cardSource.match(/<template>\s*([\s\S]*?)<\/template>/)[1];
  assert.match(template, /<view\b[^>]*ink:if="\{\{historyVisible\}\}"[^>]*catchtap="openHistory"/);
  const loading = cardHarness('book-search-loading'); loading.instance.activateReader(); assert.deepEqual(loading.events, []);
});

test('menu order and focus indices distinguish conditional citation jump, date, language, voice, viewport and bottom exit action', () => {
  const template = cardSource.match(/<template>\s*([\s\S]*?)<\/template>/)[1];
  const start = template.indexOf('class="date-menu"');
  const menu = template.slice(start, template.indexOf('class="mode-body"', start));
  assert(menu.indexOf('catchtap="chooseCitation"') < menu.indexOf('catchtap="chooseDate"'));
  assert(menu.indexOf('catchtap="chooseDate"') < menu.indexOf('catchtap="chooseLanguage"'));
  assert(menu.indexOf('catchtap="chooseLanguage"') < menu.indexOf('catchtap="chooseVoice"'));
  assert(menu.indexOf('catchtap="chooseVoice"') < menu.indexOf('catchtap="chooseViewport"'));
  assert(menu.indexOf('catchtap="chooseViewport"') < menu.indexOf('catchtap="exitAgent"'));
  assert.match(menu, /class="citation-choice \{\{choiceIndex === 0 \?/);
  assert.match(menu, /class="date-choice \{\{choiceIndex === \(hasCitation \? 1 : 0\) \?/);
  assert.match(menu, /class="language-choice \{\{choiceIndex === \(hasCitation \? 2 : 1\) \?/);
  assert.match(menu, /class="voice-choice \{\{choiceIndex === \(hasCitation \? 3 : 2\) \?/);
  assert.match(menu, /class="viewport-choice \{\{choiceIndex === \(hasCitation \? 4 : 3\) \?/);
  const bibleStart = template.indexOf('class="bible-menu"');
  const bibleMenu = template.slice(bibleStart, template.indexOf('class="mode-body"', bibleStart));
  assert(bibleMenu.indexOf('catchtap="returnDaily"') < bibleMenu.indexOf('catchtap="chooseViewport"'));
  assert(bibleMenu.indexOf('catchtap="chooseViewport"') < bibleMenu.indexOf('catchtap="exitAgent"'));
  assert.match(pageSource, /bindchoosecitation="onChooseCitation"/);
  assert.match(pageSource, /bindchooseviewport="onChooseViewport"/);
  assert.match(pageSource, /bindexitagent="onExitAgent"/);
});
