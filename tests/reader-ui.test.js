import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { getAgentLayout, getHostViewport, highlightLineFields, lineFields } from '../agent/lib/agent-layout.js';
import { initialGridData } from '../agent/lib/bible-grid-pointer.js';
import { createTempleControl } from '../agent/lib/temple-control.js';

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
  const calls = [], sourceArguments = [], factoryArguments = [], patches = [], headEvents = [], gridEvents = [];
  let headOptions = null, gridOptions = null, gridActive = false, gridScene = null;
  const config = { mode: 'bundled', utcOffsetMinutes: 540, timeZoneLabel: 'JST' };
  const records = { '2026-12-08': { date: '2026-12-08', text: '自作テスト資料。' } };
  const readRecord = async () => records['2026-12-08'];
  const experience = Object.fromEntries(['start', 'show', 'hide', 'destroy', 'handleKey', 'handleBack', 'handleHeadDirection', 'handleVoiceWakeup', 'activate', 'chooseCitation', 'chooseRecent', 'chooseEdition', 'chooseNotionClip', 'chooseNotionBinding', 'chooseLanguage', 'chooseViewport', 'chooseExit', 'returnDaily', 'openHistory', 'startBookSearch', 'selectBookById', 'selectChapter', 'openCatalogMenu', 'setHostViewport']
    .map((name) => [name, (...args) => calls.push([name, ...args])]));
  experience.canHandleBack = () => false;
  const headTrigger = {
    setEnabled(value) { headEvents.push(['setEnabled', Boolean(value)]); return Boolean(value); },
    destroy() { headEvents.push(['destroy']); },
  };
  const gridPointer = {
    sync(state, visible) {
      gridActive = Boolean(visible && state && state.module === 'bible' && state.mode === 'library-list' && !state.viewportEditing && !state.searchActive && (state.screen === 'books' || state.screen === 'chapters'));
      gridScene = gridActive ? { screen: state.screen, clipHeight: 200 } : null;
      gridEvents.push(['sync', gridActive]);
      return gridActive;
    },
    confirm() { gridEvents.push(['confirm']); return 'book:1'; },
    toggleTestament() { gridEvents.push(['toggleTestament']); return true; },
    setTestament(t) { gridEvents.push(['setTestament', t]); return true; },
    scrollBy(d) { gridEvents.push(['scrollBy', d]); return true; },
    getScene() { return gridScene; },
    isActive() { return gridActive; },
    stop() { gridActive = false; gridEvents.push(['stop']); },
    destroy() { gridActive = false; gridEvents.push(['destroy']); },
  };
  const page = definition(pageSource, {
    config, records, createTempleControl, getAgentLayout, getHostViewport, highlightLineFields, lineFields, initialGridData,
    createDataSource(options) { sourceArguments.push(options); return readRecord; },
    createLibraryExperience(options) { factoryArguments.push(options); return experience; },
    createBibleDataSource() { return { readBooks() {}, readChapter() {} }; },
    createDocHubClient() { return { isConfigured() { return false; } }; },
    createCitationHeadTrigger(options) { headOptions = options; headEvents.push(['create']); return headTrigger; },
    createBibleGridController(options) { gridOptions = options; gridEvents.push(['create']); return gridPointer; },
  });
  const instance = {
    ...page,
    data: structuredClone(page.data),
    setData(patch) { patches.push(patch); Object.assign(this.data, patch); },
  };
  return { instance, calls, sourceArguments, factoryArguments, patches, headEvents, gridEvents, getHeadOptions: () => headOptions, getGridOptions: () => gridOptions, config, records, readRecord, experience };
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
    choiceIndex: 2, hasRecent: true, languageLabel: '中文', selectedLanguage: 'zh-CN', notice: '',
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

test('preview arrows preserve conditional cancellation and book grid priority', () => {
  const h = pageHarness();
  h.instance.onLoad();
  const events = [];
  h.experience.handleKey = code => { events.push(code); return code === 'ArrowLeft'; };
  const press = code => h.instance.onKeyUp({ code, preventDefault() { events.push('cancel'); } });
  press('ArrowRight');
  press('ArrowLeft');
  assert.deepEqual(events, ['ArrowRight', 'ArrowLeft', 'cancel']);
  events.length = 0;
  h.factoryArguments[0].onChange({ module: 'bible', screen: 'books', mode: 'library-list' });
  press('ArrowLeft');
  press('ArrowRight');
  press('ArrowUp');
  assert.deepEqual(events, ['cancel', 'cancel', 'cancel']);
  assert.deepEqual(h.gridEvents.slice(-3), [['setTestament', 'he'], ['setTestament', 'gr'], ['toggleTestament']]);
  h.instance.onUnload();
});

test('Page custom events forward one activation or menu choice to the controller', () => {
  const h = pageHarness();
  h.instance.onLoad(null);
  h.calls.length = 0;
  h.instance.onReaderActivate();
  h.instance.onChooseCitation();
  h.instance.onChooseRecent();
  h.instance.onChooseLanguage();
  h.instance.onChooseViewport();
  h.instance.onReturnDaily();
  h.instance.onExitAgent();
  assert.deepEqual(h.calls, [['activate'], ['chooseCitation'], ['chooseRecent'], ['chooseLanguage'], ['chooseViewport'], ['returnDaily'], ['chooseExit']]);
});

test('Page exitAgent destroys head control and grid pointer and invokes wx.exitMiniProgram or window.close fallback', () => {
  const calls = [];
  const pageWithWx = definition(pageSource, {
    config: {}, records: {}, getAgentLayout, getHostViewport, highlightLineFields, lineFields, initialGridData,
    createDataSource() { return () => {}; }, createLibraryExperience() { return {}; }, createBibleDataSource() { return {}; },
    createDocHubClient() { return { isConfigured() { return false; } }; },
    createCitationHeadTrigger() { return { setEnabled() {}, destroy() {} }; },
    createBibleGridController() { return { sync() {}, stop() {}, destroy() {} }; },
    wx: { exitMiniProgram(opts) { calls.push('wx.exitMiniProgram'); opts.fail?.(); } },
    window: { close() { calls.push('window.close'); } },
  });
  pageWithWx.headTrigger = { destroy() { calls.push('headTrigger.destroy'); } };
  pageWithWx.gridPointer = { destroy() { calls.push('gridPointer.destroy'); } };
  assert.equal(pageWithWx.exitAgent(), true);
  assert.deepEqual(calls, ['headTrigger.destroy', 'gridPointer.destroy', 'wx.exitMiniProgram', 'window.close']);
});

test('Page drives daily citation head control via rokid-head-control lifecycle and removes legacy world awareness', () => {
  assert.doesNotMatch(pageSource, /enableWorldAwareness|disableWorldAwareness|onHeadGesture/);
  const h = pageHarness();
  h.instance.onLoad(null);
  const onChange = h.factoryArguments[0].onChange;
  onChange({ module: 'daily', mode: 'reading', viewportEditing: false });
  h.getHeadOptions().onStep(-1);
  h.getHeadOptions().onStep(1);
  onChange({ module: 'daily', mode: 'daily-menu', viewportEditing: false });
  onChange({ module: 'daily', mode: 'reading', viewportEditing: true });
  onChange({ module: 'bible', mode: 'reading', viewportEditing: false });
  onChange({ module: 'daily', mode: 'reading', viewportEditing: false });
  h.instance.onHide();
  h.instance.onShow();
  h.instance.onUnload();
  assert.deepEqual(h.calls.filter(([name]) => name === 'handleHeadDirection'), [
    ['handleHeadDirection', 'left'],
    ['handleHeadDirection', 'right'],
  ]);
  assert.deepEqual(h.headEvents, [
    ['create'],
    ['setEnabled', true],
    ['setEnabled', false],
    ['setEnabled', false],
    ['setEnabled', false],
    ['setEnabled', true],
    ['setEnabled', false],
    ['setEnabled', true],
    ['destroy'],
  ]);
});

test('Page forwards temple long-press onVoiceWakeup and prevents default only when handled', () => {
  const h = pageHarness();
  h.experience.handleVoiceWakeup = (ev) => { h.calls.push(['handleVoiceWakeup', ev?.keyword || '']); return ev?.keyword === 'assistant'; };
  h.instance.onLoad(null);
  h.calls.length = 0;
  let prevented = 0;
  h.instance.onVoiceWakeup({ keyword: 'assistant', preventDefault() { prevented++; } });
  h.instance.onVoiceWakeup({ keyword: '乐奇', preventDefault() { prevented++; } });
  assert.equal(prevented, 1);
  assert.deepEqual(h.calls, [['handleVoiceWakeup', 'assistant'], ['handleVoiceWakeup', '乐奇']]);
  h.calls.length = 0;
  h.instance.onVoiceWakeup({ keyword: 'assistant', preventDefault() { h.calls.push(['cancel']); } });
  assert.deepEqual(h.calls, [['handleVoiceWakeup', 'assistant'], ['cancel']]);
  h.instance.onUnload();
  h.calls.length = 0;
  h.instance.onVoiceWakeup({ keyword: 'assistant', preventDefault() { prevented++; } });
  assert.equal(prevented, 1);
  assert.deepEqual(h.calls, []);
});

test('Backspace cancels host return before internal navigation, but root returns to host', () => {
  const h = pageHarness(); h.instance.onLoad(); h.calls.length = 0;
  const event = { code: 'Backspace', preventDefault() { h.calls.push(['preventDefault']); } };
  h.experience.canHandleBack = () => true;
  h.instance.onKeyUp(event); assert.deepEqual(h.calls, [['preventDefault'], ['handleBack']]);
  h.calls.length = 0; h.experience.canHandleBack = () => false;
  h.instance.onKeyUp(event); assert.deepEqual(h.calls, []);
  assert.deepEqual(h.headEvents.at(-1), ['setEnabled', false]);
  assert.deepEqual(h.gridEvents.at(-1), ['stop']);
});

test('Page lifecycle hides, shows and destroys its controller, then ignores late input and duplicate unload', () => {
  const h = pageHarness();
  h.instance.onLoad(null);
  h.calls.length = 0;
  h.instance.onHide();
  h.instance.onShow();
  const temple = h.instance.temple;
  h.instance.onUnload();
  assert.equal(h.instance.temple, null);
  assert.equal(temple.onKeyUp({ code: 'Enter', preventDefault: assert.fail }), false);
  assert.equal(h.instance.experience, null);
  h.instance.onUnload();
  h.instance.onShow();
  h.instance.onHide();
  h.instance.onReaderActivate();
  h.instance.onChooseRecent();
  h.instance.onChooseLanguage();
  h.instance.onKeyUp({ code: 'Enter', preventDefault() { throw new Error('Unmounted Page intercepted input'); } });
  assert.deepEqual(h.calls, [['hide'], ['show'], ['destroy']]);
});

test('component activation forwards reading and language retry actions while blocking menu and loading taps', () => {
  for (const mode of ['reading', 'language-error']) {
    const h = cardHarness(mode);
    h.instance.activateReader();
    assert.deepEqual(h.events, ['readeractivate'], mode);
  }
  for (const mode of ['daily-menu', 'language-loading']) {
    const h = cardHarness(mode);
    h.instance.activateReader();
    assert.deepEqual(h.events, [], mode);
  }
});

test('component recent reading and language choices emit distinct events without a reader activation', () => {
  const h = cardHarness('daily-menu');
  h.instance.chooseRecent();
  h.instance.activateReader();
  h.instance.chooseLanguage();
  h.instance.activateReader();
  assert.deepEqual(h.events, ['chooserecent', 'chooselanguage']);
});

test('the component boundary isolates recent reading and the conditional book-search entry', () => {
  const { card } = cardHarness('reading');
  for (const key of ['line1', 'line2', 'line3', 'line4']) {
    assert.equal(card.properties[key].type, String);
    assert.equal(card.properties[key].value, '');
    assert.match(pageSource, new RegExp(`${key}="\\{\\{${key}\\}\\}"`));
  }
  const template = cardSource.match(/<template>\s*([\s\S]*?)<\/template>/)[1];
  assert.doesNotMatch(template, /日期|chooseDate|chooseVoice|candidateDate/);
  assert.match(template, /最近阅读/);
  assert.match(template, /hasRecent \? '' : '暂无记录'/);
  assert.match(template, /<view\b[^>]*ink:if="\{\{bookSearchVisible\}\}"[^>]*catchtap="searchBooks"/);
  assert.match(template, /<view\b[^>]*class="recent-choice[^>]*catchtap="chooseRecent"/);
  assert.match(template, /<view\b[^>]*class="language-choice[^>]*catchtap="chooseLanguage"/);
  assert.equal(card.properties.languageLabel.type, String);
  assert.equal(card.properties.languagePersistence.type, String);
  assert.match(pageSource, /languagePersistence="\{\{languagePersistence\}\}"/);
  assert.match(template, /languagePersistence === 'session' \? '（本次）'/);
  assert.match(pageSource, /languageLabel="\{\{languageLabel\}\}"/);
  assert.match(pageSource, /bindreaderactivate="onReaderActivate"/);
  assert.match(pageSource, /bindchooserecent="onChooseRecent"/);
  assert.match(pageSource, /bindchooselanguage="onChooseLanguage"/);
  assert.doesNotMatch(pageSource, /bindchoosevoice|bindchoosedate/);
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

test('menu order and focus indices distinguish conditional citation jump, recent reading, language, viewport and bottom exit action', () => {
  const template = cardSource.match(/<template>\s*([\s\S]*?)<\/template>/)[1];
  const start = template.indexOf('class="daily-menu"');
  const menu = template.slice(start, template.indexOf('class="mode-body"', start));
  assert(menu.indexOf('catchtap="chooseCitation"') < menu.indexOf('catchtap="chooseRecent"'));
  assert(menu.indexOf('catchtap="chooseRecent"') < menu.indexOf('catchtap="chooseLanguage"'));
  assert(menu.indexOf('catchtap="chooseLanguage"') < menu.indexOf('catchtap="chooseViewport"'));
  assert(menu.indexOf('catchtap="chooseViewport"') < menu.indexOf('catchtap="exitAgent"'));
  assert.match(menu, /class="citation-choice \{\{choiceIndex === 0 \?/);
  assert.match(menu, /class="recent-choice \{\{choiceIndex === \(hasCitation \? 1 : 0\) \?/);
  assert.match(menu, /class="language-choice \{\{choiceIndex === \(hasCitation \? 2 : 1\) \?/);
  assert.match(menu, /class="viewport-choice \{\{choiceIndex === \(hasCitation \? 3 : 2\) \?/);
  const bibleStart = template.indexOf('class="bible-menu"');
  const bibleMenu = template.slice(bibleStart, template.indexOf('class="mode-body"', bibleStart));
  assert(bibleMenu.indexOf('catchtap="returnDaily"') < bibleMenu.indexOf('catchtap="chooseViewport"'));
  assert(bibleMenu.indexOf('catchtap="chooseViewport"') < bibleMenu.indexOf('catchtap="exitAgent"'));
  assert.match(pageSource, /bindchoosecitation="onChooseCitation"/);
  assert.match(pageSource, /bindchooseviewport="onChooseViewport"/);
  assert.match(pageSource, /bindexitagent="onExitAgent"/);
});

test('the edition row opens the selector separately from the language action', () => {
  const h = cardHarness('bible-menu');
  h.instance.chooseEdition();
  h.instance.activateReader();
  assert.deepEqual(h.events, ['chooseedition']);
  const page = pageHarness();
  page.instance.onLoad();
  page.calls.length = 0;
  page.instance.onChooseEdition();
  assert.deepEqual(page.calls, [['chooseEdition']]);
  assert.match(pageSource, /bindchooseedition="onChooseEdition"/);
  assert.match(cardSource, /catchtap="chooseEdition"/);
  assert.match(cardSource, /mode === 'edition-list'/);
});

test('Page switches sensors cleanly between daily head-control and Bible grid head-pointer', () => {
  const h = pageHarness();
  h.instance.onLoad(null);
  const onChange = h.factoryArguments[0].onChange;

  // Daily reading enables headTrigger and keeps gridPointer inactive.
  onChange({ module: 'daily', mode: 'reading', viewportEditing: false });
  assert.equal(h.gridEvents.at(-1)[1], false);
  assert.equal(h.headEvents.at(-1)[1], true);

  // Entering Bible books catalog disables headTrigger first, then activates gridPointer.
  onChange({ module: 'bible', screen: 'books', mode: 'library-list', searchActive: false, viewportEditing: false });
  assert.equal(h.headEvents.at(-1)[1], false);
  assert.equal(h.gridEvents.at(-1)[1], true);

  // Keys while grid is active: ArrowDown toggles Hebrew/Greek, Enter opens catalog function menu.
  h.calls.length = 0;
  let prevented = 0;
  const key = (code) => ({ code, preventDefault() { prevented++; } });
  h.instance.onKeyUp(key('ArrowDown'));
  h.instance.onKeyUp(key('Enter'));
  assert.equal(prevented, 2);
  assert.deepEqual(h.calls, [['openCatalogMenu']]);
  assert.deepEqual(h.gridEvents.slice(-1), [['toggleTestament']]);

  // Opening chapter grid scrolls on ArrowDown; hiding stops gridPointer.
  onChange({ module: 'bible', screen: 'chapters', mode: 'library-list', searchActive: false, viewportEditing: false });
  h.instance.onKeyUp(key('ArrowDown'));
  assert.deepEqual(h.gridEvents.at(-1), ['scrollBy', 150]);
  h.instance.onKeyUp(key('ArrowUp'));
  assert.deepEqual(h.gridEvents.at(-1), ['scrollBy', -150]);
  h.instance.onKeyUp(key('Enter'));
  assert.deepEqual(h.calls, [['openCatalogMenu'], ['openCatalogMenu']]);
  assert.equal(prevented, 5);
  h.instance.onHide();
  assert.equal(h.gridEvents.at(-1)[0], 'stop');
});
