import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import { createDataSource, ReaderError, isSupportedLanguage, languageLabel } from '../agent/lib/data-source.js';
import { createReaderSession } from '../agent/lib/reader-session.js';
import { highlightLineFields, lineFields } from '../agent/lib/agent-layout.js';
import { citationsForDailyPage } from '../agent/lib/bible-citation.js';
import { buildReadingPages, getLocalDate, isIsoDate, shiftDate } from '../agent/lib/reader-model.js';

// Every sentence is invented test text, never copied from a publication.
function record(date = '2026-12-07') {
  return {
    schema_version: 1, date, date_label: '自作の日付', language: 'ja',
    scripture: { text: '自作の経文テストです。'.repeat(16), reference: '架空資料 1:1', reference_note: '，自作注記' },
    commentary: { paragraphs: [
      { text: '第一の自作解説です。'.repeat(18), xhtml: '<p>自作</p>' },
      { text: '第二の自作解説です。'.repeat(13), xhtml: '<p>自作</p>' },
    ] },
    source: { title: '自作テスト資料' },
  };
}

function localized(date, lang = 'ja') {
  const value = record(date);
  value.language = lang;
  if (lang === 'zh-CN') {
    value.scripture = { text: '这是自创的中文经文测试。'.repeat(25), reference: '虚构资料 1:1', reference_note: '，自创注记' };
    value.commentary = { paragraphs: [{ text: '这是完全自创的中文解说文字。'.repeat(36), xhtml: '<p>自创</p>' }] };
  }
  return value;
}

function memoryStore(initial = null) {
  const values = new Map(initial === null ? [] : [['rokid-daily-scripture.language', initial]]), writes = [];
  return { values, writes, getItem(key) { return values.get(key) ?? null; }, setItem(key, value) { values.set(key, value); writes.push([key, value]); } };
}

function deferred() {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

function captureSession(options = {}) {
  const states = [];
  const session = createReaderSession({
    readRecord: async (date) => record(date),
    now: () => new Date(2026, 11, 7, 23, 59).getTime(),
    config: { buildDate: '2026-12-07' },
    preferenceStore: null,
    ...options,
    onChange: (state) => states.push(structuredClone(state)),
  });
  return { session, states, last: () => states.at(-1) };
}

const reply = (status, value) => ({ status, ok: status >= 200 && status < 300, async json() { return value; } });
const apiConfig = (overrides = {}) => ({ mode: 'api', apiUrl: 'https://scripture.example.test/', requestTimeoutMs: 100, ...overrides });

test('bundled source reads exactly the requested key and rejects missing or invalid dates', async () => {
  const original = record();
  const read = createDataSource({ config: { mode: 'bundled' }, records: { '2026-12-07': original } });
  assert.equal(await read('2026-12-07'), original);
  await assert.rejects(read('2026-12-08'), { code: 'NO_DATA' });
  await assert.rejects(read('2026-02-29'), { code: 'INVALID_DATE' });
});

test('API source requests the configured HTTPS URL with a validated ISO date and default Japanese language', async () => {
  const calls = [];
  const original = record();
  const read = createDataSource({ config: apiConfig(), fetchImpl: async (...args) => { calls.push(args); return reply(200, original); } });
  assert.equal(await read('2026-12-07'), original);
  assert.equal(calls.length, 1);
  assert.equal(calls[0][0], 'https://scripture.example.test/?date=2026-12-07&lang=ja');
  await assert.rejects(read('https://other.example.test/'), { code: 'INVALID_DATE' });
  assert.equal(calls.length, 1, 'a date argument cannot redirect the endpoint');
});

test('API status 404, 400 and 503 remain distinct reader errors', async () => {
  for (const [status, code] of [[404, 'NO_DATA'], [400, 'INVALID_DATE'], [503, 'SERVICE']]) {
    const read = createDataSource({ config: apiConfig(), fetchImpl: async () => reply(status, {}) });
    await assert.rejects(read('2026-12-07'), { code });
  }
});

test('API invalid date is rejected before fetch and responses must match the selected day', async () => {
  let calls = 0;
  const read = createDataSource({ config: apiConfig(), fetchImpl: async () => { calls++; return reply(200, record('2026-12-08')); } });
  await assert.rejects(read('2026-12-07&date=2026-12-08'), { code: 'INVALID_DATE' });
  assert.equal(calls, 0);
  await assert.rejects(read('2026-12-07'), { code: 'INVALID_DATA' });
  assert.equal(calls, 1);
});

test('missing, malformed and credentialed endpoints are rejected eagerly before any network operation', () => {
  for (const apiUrl of [undefined, '', 'http://localhost:8787/', 'file:///private/data', 'https://', 'not a URL', 'https://[invalid', 'https://user:password@scripture.example.test/']) {
    let calls = 0;
    assert.throws(() => createDataSource({ config: apiConfig({ apiUrl }), fetchImpl: async () => { calls++; return reply(200, record()); } }), { code: 'CONFIG' });
    assert.equal(calls, 0, String(apiUrl));
  }
});

test('API URL retains configured parameters, replaces prior date parameters and removes fragments', async () => {
  let fetched;
  const read = createDataSource({
    config: apiConfig({ apiUrl: 'https://scripture.example.test/?edition=ja&date=2026-01-01&date=2026-02-01#date=2026-03-01' }),
    fetchImpl: async (url) => { fetched = new URL(url); return reply(200, record()); },
  });
  await read('2026-12-07');
  assert.equal(fetched.origin, 'https://scripture.example.test');
  assert.equal(fetched.searchParams.get('edition'), 'ja');
  assert.deepEqual(fetched.searchParams.getAll('date'), ['2026-12-07']);
  assert.equal(fetched.hash, '');
});

test('API malformed JSON is an invalid-data error rather than a network failure', async () => {
  const read = createDataSource({ config: apiConfig(), fetchImpl: async () => ({
    status: 200, ok: true, async json() { throw new SyntaxError('private parse content'); },
  }) });
  await assert.rejects(read('2026-12-07'), (error) => error.code === 'INVALID_DATA' && !error.message.includes('private parse'));
});

test('API timeout terminates the wait and aborts the pending request', async () => {
  let signal;
  const read = createDataSource({ config: apiConfig({ requestTimeoutMs: 5 }), fetchImpl: async (_url, options) => {
    signal = options.signal;
    return new Promise(() => {});
  } });
  await assert.rejects(read('2026-12-07'), { code: 'TIMEOUT' });
  assert.equal(signal.aborted, true);
});

test('API network failures and unavailable fetch produce a user-facing network error', async () => {
  const read = createDataSource({ config: apiConfig(), fetchImpl: async () => { throw new Error('private backend detail'); } });
  await assert.rejects(read('2026-12-07'), (error) => error.code === 'NETWORK' && !error.message.includes('private backend'));
  const unavailable = createDataSource({ config: apiConfig(), fetchImpl: null });
  await assert.rejects(unavailable('2026-12-07'), { code: 'NETWORK' });
});

test('session defaults to the device local calendar day', async () => {
  const calls = [];
  const { session, states, last } = captureSession({ readRecord: async (date) => { calls.push(date); return record(date); } });
  await session.start();
  assert.deepEqual(calls, ['2026-12-07']);
  assert.equal(states[0].phase, 'loading');
  assert.deepEqual(states[0].bodyLines, []);
  assert.equal(last().phase, 'ready');
  assert.equal(last().selectedDate, '2026-12-07');
  assert.equal(last().dateNote, '');
});

test('configured JST offset selects its calendar day and labels the header consistently', async () => {
  const { session, last } = captureSession({
    config: { utcOffsetMinutes: 540, timeZoneLabel: 'JST', buildDate: '2026-12-07' },
    now: () => Date.parse('2026-12-07T15:15:00Z'),
  });
  await session.start();
  assert.equal(last().selectedDate, '2026-12-08');
  assert.equal(last().dateLabel, '2026-12-08 JST');
  assert.equal(last().phase, 'ready');
  assert.equal(last().statusLabel, '');
});

test('voice-launch missing date variants select configured JST today instead of showing null JST', async () => {
  const variants = [undefined, null, '', ' ', '\t\r\n', 'null', ' NULL ', 'undefined', ' UnDeFiNeD '];
  for (const date of variants) {
    const calls = [];
    const { session, last } = captureSession({
      config: { utcOffsetMinutes: 540, timeZoneLabel: 'JST', buildDate: '2026-12-07' },
      now: () => Date.parse('2026-12-07T15:15:00Z'),
      readRecord: async (selected) => { calls.push(selected); return record(selected); },
    });
    await session.start({ date, section: null });
    assert.deepEqual(calls, ['2026-12-08'], `missing date ${String(date)}`);
    assert.equal(last().phase, 'ready');
    assert.equal(last().selectedDate, '2026-12-08');
    assert.equal(last().dateLabel, '2026-12-08 JST');
    assert.equal(last().dateNote, '');
    assert.equal(last().statusLabel, '');
    assert.match(last().sectionLabel, /^经文 /, 'null section safely selects the scripture section');
    session.destroy();
  }
});

test('null and undefined launch options normalize to missing options', async () => {
  for (const options of [null, undefined]) {
    const { session, last } = captureSession({
      config: { utcOffsetMinutes: 540, timeZoneLabel: 'JST', buildDate: '2026-12-07' },
      now: () => Date.parse('2026-12-07T15:15:00Z'),
    });
    await session.start(options);
    assert.equal(last().phase, 'ready');
    assert.equal(last().dateLabel, '2026-12-08 JST');
  }
});

test('missing voice-launch date retains an intentional test date override', async () => {
  for (const date of [null, '', 'null', 'undefined']) {
    const { session, last } = captureSession({
      config: { dateOverride: '2026-01-01', utcOffsetMinutes: 540, timeZoneLabel: 'JST', buildDate: '2026-12-07' },
      now: () => Date.parse('2026-12-07T15:15:00Z'),
    });
    await session.start({ date });
    assert.equal(last().phase, 'ready');
    assert.equal(last().selectedDate, '2026-01-01');
    assert.equal(last().dateNote, '测试日期');
  }
});

test('trimmed explicit ISO date remains the requested historical date', async () => {
  const calls = [];
  const { session, last } = captureSession({
    config: { utcOffsetMinutes: 540, timeZoneLabel: 'JST', buildDate: '2026-12-07' },
    now: () => Date.parse('2026-12-07T15:15:00Z'),
    readRecord: async (date) => { calls.push(date); return record(date); },
  });
  await session.start({ date: '\t 2026-02-28 \r\n', section: null });
  assert.deepEqual(calls, ['2026-02-28']);
  assert.equal(last().phase, 'ready');
  assert.equal(last().dateLabel, '2026-02-28 JST');
  assert.equal(last().dateNote, '指定日期');
});

test('malformed nonmissing launch dates remain errors and never trigger a data read', async () => {
  const malformed = [false, true, 0, 20261207, {}, [], ['2026-12-07'], 'not-a-date', '2026-02-29', '2026-12-07T00:00:00Z', 'nullish'];
  for (const date of malformed) {
    let calls = 0;
    const { session, last } = captureSession({ readRecord: async (selected) => { calls++; return record(selected); } });
    await session.start({ date });
    assert.equal(calls, 0, `malformed date ${JSON.stringify(date)}`);
    assert.equal(last().phase, 'error');
    assert.deepEqual(last().bodyLines, []);
    assert.match(last().statusLabel, /日期无效/);
  }
});

test('session explicit query date wins over build override and build override wins over device clock', async () => {
  const { session, last } = captureSession({ config: { dateOverride: '2026-11-30', buildDate: '2026-12-07' } });
  await session.start();
  assert.equal(last().selectedDate, '2026-11-30');
  assert.equal(last().dateNote, '测试日期');
  await session.start({ date: '2026-10-31', section: 'commentary' });
  assert.equal(last().selectedDate, '2026-10-31');
  assert.equal(last().dateNote, '指定日期');
  assert.match(last().sectionLabel, /^解说 /);
});

test('invalid query date reports an error without reading any record', async () => {
  let calls = 0;
  const { session, last } = captureSession({ readRecord: async (date) => { calls++; return record(date); } });
  await session.start({ date: '2026-02-29' });
  assert.equal(calls, 0);
  assert.equal(last().phase, 'error');
  assert.deepEqual(last().bodyLines, []);
  assert.match(last().statusLabel, /日期无效/);
});

test('unusable device clock uses the declared build date and exposes its fallback note', async () => {
  const { session, last } = captureSession({ now: () => NaN, config: { buildDate: '2026-12-06' } });
  await session.start();
  assert.equal(last().phase, 'ready');
  assert.equal(last().selectedDate, '2026-12-06');
  assert.match(last().dateNote, /设备日期不可用/);
  const noFallback = captureSession({ now: () => NaN, config: {} });
  await noFallback.session.start();
  assert.equal(noFallback.last().phase, 'error');
  assert.deepEqual(noFallback.last().bodyLines, []);
});

test('session pagination and section toggle display the exact reader-model page content', async () => {
  const original = record();
  const pages = buildReadingPages(original);
  const { session, last } = captureSession();
  await session.start();
  for (let index = 0; index < pages.length; index++) {
    assert.equal(last().pageIndex, index);
    assert.equal(last().pageCount, pages.length);
    assert.deepEqual(last().bodyLines, pages[index].lines.map((line) => line.replace(/\r?\n$/, '')));
    assert.equal(last().statusLabel, '');
    assert.equal(last().line1, last().bodyLines[0] || '');
    assert.equal(last().line2, last().bodyLines[1] || '');
    assert.equal(last().line3, last().bodyLines[2] || '');
    assert.equal(last().sectionLabel, `${pages[index].section} ${index + 1}/${pages.length}`);
    session.next();
  }
  assert.equal(last().pageIndex, pages.length - 1, 'last page is clamped');
  for (let index = pages.length - 1; index >= 0; index--) session.previous();
  assert.equal(last().pageIndex, 0, 'first page is clamped');
  session.toggleSection();
  assert.equal(last().pageIndex, pages.findIndex((page) => page.sectionKey === 'commentary'));
  session.toggleSection();
  assert.equal(last().pageIndex, 0);
});

test('an explicit blank first line keeps the second line visible without a status placeholder', async () => {
  const original = record();
  original.scripture.text = '\n第二の自作行。\r第三の自作行。';
  const pages = buildReadingPages(original);
  assert.equal(pages.filter((page) => page.sectionKey === 'scripture').map((page) => page.text).join(''), original.scripture.text);
  const { session, last } = captureSession({ readRecord: async () => original });
  await session.start();
  assert.equal(last().phase, 'ready');
  assert.equal(last().statusLabel, '');
  assert.equal(last().line1, '');
  assert.equal(last().line2, '第二の自作行。');
  assert.equal(last().line3, '第三の自作行。');
  assert.deepEqual(last().bodyLines, ['', '第二の自作行。', '第三の自作行。']);
});

test('date navigation crosses month boundaries and today restores the local date', async () => {
  const { session, last } = captureSession();
  await session.start({ date: '2026-01-31' });
  await session.stepDate(1);
  assert.equal(last().selectedDate, '2026-02-01');
  await session.stepDate(-1);
  assert.equal(last().selectedDate, '2026-01-31');
  await session.today();
  assert.equal(last().selectedDate, '2026-12-07');
  assert.equal(last().dateNote, '');
});

test('new-date request wins over a stale successful or failed request', async () => {
  for (const staleRejects of [false, true]) {
    const first = deferred();
    const second = deferred();
    const { session, states, last } = captureSession({ readRecord: (date) => date === '2026-12-07' ? first.promise : second.promise });
    const oldLoad = session.start();
    const newLoad = session.selectDate('2026-12-08');
    second.resolve(record('2026-12-08'));
    await newLoad;
    const count = states.length;
    if (staleRejects) first.reject(new ReaderError('NETWORK', '旧请求失败'));
    else first.resolve(record('2026-12-07'));
    await oldLoad;
    assert.equal(states.length, count);
    assert.equal(last().phase, 'ready');
    assert.equal(last().selectedDate, '2026-12-08');
  }
});

test('hide suppresses pending updates and show reloads rather than displaying a stale result', async () => {
  const pending = [deferred(), deferred()];
  let calls = 0;
  const { session, states, last } = captureSession({ readRecord: () => pending[calls++].promise });
  const firstLoad = session.start();
  session.hide();
  const count = states.length;
  pending[0].resolve(record());
  await firstLoad;
  assert.equal(states.length, count);
  const shown = session.show();
  assert.equal(calls, 2);
  assert.equal(last().phase, 'loading');
  assert.deepEqual(last().bodyLines, []);
  pending[1].resolve(record());
  await shown;
  assert.equal(last().phase, 'ready');
});

test('automatic date reloads the new JST calendar day when shown after midnight', async () => {
  let stamp = Date.parse('2026-12-07T14:59:00Z');
  const calls = [];
  const { session, last } = captureSession({
    config: { utcOffsetMinutes: 540, timeZoneLabel: 'JST', buildDate: '2026-12-07' },
    now: () => stamp,
    readRecord: async (date) => { calls.push(date); return record(date); },
  });
  await session.start();
  session.hide();
  stamp = Date.parse('2026-12-07T15:01:00Z');
  await session.show();
  assert.deepEqual(calls, ['2026-12-07', '2026-12-08']);
  assert.equal(last().phase, 'ready');
  assert.equal(last().selectedDate, '2026-12-08');
  assert.equal(last().dateLabel, '2026-12-08 JST');
});

test('missing voice-launch dates retain automatic day rollover after hide and show', async () => {
  for (const date of [null, '', ' null ', 'undefined']) {
    let stamp = Date.parse('2026-12-07T14:59:00Z');
    const calls = [];
    const { session, last } = captureSession({
      config: { utcOffsetMinutes: 540, timeZoneLabel: 'JST', buildDate: '2026-12-07' },
      now: () => stamp,
      readRecord: async (selected) => { calls.push(selected); return record(selected); },
    });
    await session.start({ date, section: null });
    session.hide();
    stamp = Date.parse('2026-12-07T15:01:00Z');
    await session.show();
    assert.deepEqual(calls, ['2026-12-07', '2026-12-08']);
    assert.equal(last().phase, 'ready');
    assert.equal(last().dateLabel, '2026-12-08 JST');
    assert.equal(last().dateNote, '');
  }
});

test('an explicit query date remains selected after the automatic day changes overnight', async () => {
  let stamp = Date.parse('2026-12-07T14:59:00Z');
  const calls = [];
  const { session, last } = captureSession({
    config: { utcOffsetMinutes: 540, timeZoneLabel: 'JST', buildDate: '2026-12-07' },
    now: () => stamp,
    readRecord: async (date) => { calls.push(date); return record(date); },
  });
  await session.start({ date: '2026-11-30' });
  session.hide();
  stamp = Date.parse('2026-12-07T15:01:00Z');
  await session.show();
  assert.deepEqual(calls, ['2026-11-30']);
  assert.equal(last().phase, 'ready');
  assert.equal(last().selectedDate, '2026-11-30');
  assert.equal(last().dateNote, '指定日期');
});

test('destroy prevents an in-flight completion from changing the UI', async () => {
  const pending = deferred();
  const { session, states } = captureSession({ readRecord: () => pending.promise });
  const loading = session.start();
  session.destroy();
  const count = states.length;
  pending.resolve(record());
  await loading;
  session.next();
  session.previous();
  assert.equal(states.length, count);
});

test('destroy is terminal: show or start cannot resurrect updates or record reads', async () => {
  let calls = 0;
  const { session, states } = captureSession({ readRecord: async (date) => { calls++; return record(date); } });
  await session.start();
  session.destroy();
  const count = states.length;
  session.show();
  await session.start();
  await session.selectDate('2026-12-08');
  await session.retry();
  assert.equal(states.length, count);
  assert.equal(calls, 1);
});

test('loading and failed date changes remove old content; retry can recover the same selected date', async () => {
  let fail = true;
  const { session, states, last } = captureSession({ readRecord: async (date) => {
    if (date === '2026-12-08' && fail) throw new ReaderError('NO_DATA', 'not used');
    return record(date);
  } });
  await session.start();
  assert(last().bodyLines.length > 0);
  const before = states.length;
  await session.selectDate('2026-12-08');
  assert.equal(states[before].phase, 'loading');
  assert.deepEqual(states[before].bodyLines, []);
  assert.equal(last().phase, 'error');
  assert.deepEqual(last().bodyLines, []);
  assert.equal(last().pageCount, 0);
  assert.equal(last().statusLabel, '这一天没有经文数据');
  fail = false;
  await session.retry();
  assert.equal(last().phase, 'ready');
  assert.equal(last().selectedDate, '2026-12-08');
});

test('session rejects a mismatched response date and forwards only safe user-facing errors', async () => {
  const mismatch = captureSession({ readRecord: async () => record('2026-12-09') });
  await mismatch.session.start();
  assert.equal(mismatch.last().phase, 'error');
  assert.deepEqual(mismatch.last().bodyLines, []);
  const service = captureSession({ readRecord: async () => { throw new ReaderError('SERVICE', '数据服务暂时不可用，请重试'); } });
  await service.session.start();
  assert.equal(service.last().statusLabel, '数据服务暂时不可用，请重试');
  const unknown = captureSession({ readRecord: async () => { throw new Error('private-service-token'); } });
  await unknown.session.start();
  assert.equal(unknown.last().phase, 'error');
  assert.doesNotMatch(unknown.last().statusLabel, /private-service-token/);
});

test('bundled bilingual envelopes select one exact locale and distinguish missing day from missing language', async () => {
  const date = '2026-12-07', ja = localized(date), zh = localized(date, 'zh-CN');
  const read = createDataSource({ config: { mode: 'bundled' }, records: {
    [date]: { schema_version: 2, date, locales: { ja, 'zh-CN': zh } },
    '2026-12-08': { schema_version: 2, date: '2026-12-08', locales: { ja: localized('2026-12-08') } },
    '2026-12-09': localized('2026-12-09'),
  } });
  assert.equal(await read(date), ja);
  assert.equal(await read(date, 'zh-CN'), zh);
  await assert.rejects(read('2026-12-08', 'zh-CN'), { code: 'NO_LANGUAGE' });
  await assert.rejects(read('2026-12-09', 'zh-CN'), { code: 'NO_LANGUAGE' }, 'legacy Japanese data cannot silently satisfy Chinese');
  await assert.rejects(read('2026-12-10', 'zh-CN'), { code: 'NO_DATA' });
  await assert.rejects(read(date, 'zh-TW'), { code: 'INVALID_LANGUAGE' });
});

test('bundled envelope outer and inner date/language/schema must agree', async () => {
  const date = '2026-12-07';
  const invalid = [
    { schema_version: 2, date: '2026-12-08', locales: { ja: localized(date) } },
    { schema_version: 2, date, locales: { 'zh-CN': localized(date) } },
    { schema_version: 2, date, locales: { ja: localized('2026-12-08') } },
    { schema_version: 2, date, locales: [] },
    { ...localized(date), schema_version: 99 },
  ];
  for (let index = 0; index < invalid.length; index++) {
    const read = createDataSource({ config: { mode: 'bundled' }, records: { [date]: invalid[index] } });
    await assert.rejects(read(date, index === 1 ? 'zh-CN' : 'ja'), { code: 'INVALID_DATA' });
  }
});

test('API replaces language parameters, validates selected language and distinguishes NO_LANGUAGE from NO_DATA', async () => {
  let fetched;
  const date = '2026-12-07', chinese = localized(date, 'zh-CN');
  const read = createDataSource({ config: apiConfig({ apiUrl: 'https://scripture.example.test/?lang=ja&lang=zh-TW' }),
    fetchImpl: async (url) => { fetched = new URL(url); return reply(200, chinese); } });
  assert.equal(await read(date, 'zh-CN'), chinese);
  assert.deepEqual(fetched.searchParams.getAll('lang'), ['zh-CN']);
  const mismatch = createDataSource({ config: apiConfig(), fetchImpl: async () => reply(200, localized(date)) });
  await assert.rejects(mismatch(date, 'zh-CN'), { code: 'INVALID_DATA' });
  for (const code of ['NO_LANGUAGE', 'NO_DATA']) {
    const missing = createDataSource({ config: apiConfig(), fetchImpl: async () => reply(404, { error: { code } }) });
    await assert.rejects(missing(date, 'zh-CN'), { code });
  }
  const unavailable = createDataSource({ config: apiConfig(), fetchImpl: async () => { throw new Error('must not fetch'); } });
  await assert.rejects(unavailable(date, 'en'), { code: 'INVALID_LANGUAGE' });
});

test('session explicit/default/saved languages follow precedence and invalid nonmissing language never reads data', async () => {
  const store = memoryStore('zh-CN'), calls = [];
  const saved = captureSession({ preferenceStore: store, config: { defaultLanguage: 'ja' },
    readRecord: async (date, lang) => { calls.push(lang); return localized(date, lang); } });
  await saved.session.start();
  assert.equal(saved.last().selectedLanguage, 'zh-CN');
  await saved.session.start({ lang: 'ja' });
  assert.equal(saved.last().selectedLanguage, 'ja');
  assert.deepEqual(calls, ['zh-CN', 'ja']);
  const configured = captureSession({ config: { defaultLanguage: 'zh-CN' }, readRecord: async (date, lang) => localized(date, lang) });
  await configured.session.start({ lang: null });
  assert.equal(configured.last().selectedLanguage, 'zh-CN');
  for (const lang of ['en', 'zh-TW', false, {}]) {
    const invalid = captureSession({ readRecord: async () => { throw new Error('must not read'); } });
    await invalid.session.start({ lang });
    assert.equal(invalid.last().phase, 'error');
    assert.match(invalid.last().statusLabel, /日文或简体中文/);
  }
});

test('language switching preserves date and section, then starts at that section in the new language', async () => {
  for (const section of ['scripture', 'reference', 'commentary']) {
    const calls = [], store = memoryStore();
    const h = captureSession({ preferenceStore: store, readRecord: async (date, lang) => { calls.push([date, lang]); return localized(date, lang); } });
    await h.session.start({ date: '2026-11-30', section });
    if (section !== 'reference') h.session.next();
    assert.equal(h.last().selectedSection, section);
    const result = await h.session.confirmLanguage('zh-CN');
    assert.equal(result.ok, true);
    const expected = buildReadingPages(localized('2026-11-30', 'zh-CN'));
    const first = expected.findIndex((page) => page.sectionKey === section);
    assert.equal(h.last().selectedDate, '2026-11-30');
    assert.equal(h.last().selectedLanguage, 'zh-CN');
    assert.equal(h.last().languageLabel, '中文');
    assert.equal(h.last().selectedSection, section);
    assert.equal(h.last().pageIndex, first);
    assert.deepEqual(h.last().bodyLines, expected[first].lines.map((line) => line.replace(/(?:\r\n|\r|\n)$/, '')));
    assert.deepEqual(calls, [['2026-11-30', 'ja'], ['2026-11-30', 'zh-CN']]);
    assert.equal(store.values.get('rokid-daily-scripture.language'), 'zh-CN');
  }
});

test('missing language, network failure or mismatched translation retains the exact old language/body/page', async () => {
  for (const failure of ['NO_LANGUAGE', 'NETWORK', 'mismatch']) {
    const store = memoryStore();
    const h = captureSession({ preferenceStore: store, readRecord: async (date, lang) => {
      if (lang === 'zh-CN') {
        if (failure === 'mismatch') return localized(date);
        throw new ReaderError(failure, '网络暂时不可用');
      }
      return localized(date, lang);
    } });
    await h.session.start({ section: 'commentary' }); h.session.next();
    const original = h.last(), count = h.states.length, writes = store.writes.length;
    const result = await h.session.confirmLanguage('zh-CN');
    assert.equal(result.ok, false);
    assert.equal(result.code, failure === 'mismatch' ? 'INVALID_DATA' : failure);
    assert.equal(h.states.length, count);
    assert.deepEqual(h.last(), original);
    assert.equal(store.writes.length, writes, 'a failed locale must not be remembered');
  }
});

test('cancel/hide/destroy invalidate a pending language transaction and do not persist the late translation', async () => {
  for (const action of ['cancelConfirmation', 'hide', 'destroy']) {
    const pending = deferred(), store = memoryStore();
    const h = captureSession({ preferenceStore: store, readRecord: async (date, lang) => lang === 'zh-CN' ? pending.promise : localized(date, lang) });
    await h.session.start(); h.session.next();
    const original = h.last(), writes = store.writes.length;
    const operation = h.session.confirmLanguage('zh-CN');
    h.session[action]();
    const count = h.states.length;
    pending.resolve(localized('2026-12-07', 'zh-CN'));
    assert.equal((await operation).cancelled, true);
    assert.equal(h.states.length, count);
    assert.equal(store.writes.length, writes);
    if (action !== 'destroy') {
      h.session.show();
      assert.equal(h.last().selectedLanguage, 'ja');
      assert.equal(h.last().pageIndex, original.pageIndex);
      assert.deepEqual(h.last().bodyLines, original.bodyLines);
    }
  }
});

test('a newer date or current-language request defeats an older pending language request', async () => {
  for (const operation of ['date', 'language']) {
    const pending = deferred();
    const h = captureSession({ readRecord: async (date, lang) => lang === 'zh-CN' ? pending.promise : localized(date, lang) });
    await h.session.start();
    const old = h.session.confirmLanguage('zh-CN');
    if (operation === 'date') await h.session.confirmDate('2026-12-08');
    else await h.session.confirmLanguage('ja');
    const count = h.states.length;
    pending.resolve(localized('2026-12-07', 'zh-CN'));
    assert.equal((await old).cancelled, true);
    assert.equal(h.states.length, count);
    assert.equal(h.last().selectedLanguage, 'ja');
    assert.equal(h.last().selectedDate, operation === 'date' ? '2026-12-08' : '2026-12-07');
  }
});

test('language preference persists between sessions and stores only the validated language string', async () => {
  const store = memoryStore();
  const first = captureSession({ preferenceStore: store, readRecord: async (date, lang) => localized(date, lang) });
  await first.session.start(); await first.session.confirmLanguage('zh-CN'); first.session.destroy();
  const restored = captureSession({ preferenceStore: store, readRecord: async (date, lang) => localized(date, lang) });
  await restored.session.start();
  assert.equal(restored.last().selectedLanguage, 'zh-CN');
  assert.equal(restored.last().languagePersistence, 'device');
  assert(store.writes.every(([key, value]) => key === 'rokid-daily-scripture.language' && ['ja', 'zh-CN'].includes(value)));
  const corrupt = captureSession({ preferenceStore: memoryStore('untrusted-or-obsolete'), readRecord: async (date, lang) => localized(date, lang) });
  await corrupt.session.start(); assert.equal(corrupt.last().selectedLanguage, 'ja');
});

test('unavailable/read-failing/write-failing preferences degrade safely to session language memory', async () => {
  const stores = [null,
    { getItem() { throw new Error('storage unavailable'); }, setItem() { throw new Error('must not write'); } },
    { getItem() { return null; }, setItem() { throw new Error('quota exceeded'); } },
  ];
  for (const preferenceStore of stores) {
    const h = captureSession({ preferenceStore, readRecord: async (date, lang) => localized(date, lang) });
    await h.session.start(); await h.session.confirmLanguage('zh-CN');
    assert.equal(h.last().phase, 'ready');
    assert.equal(h.last().languagePersistence, 'session');
    await h.session.start({ date: '2026-12-08' });
    assert.equal(h.last().selectedLanguage, 'zh-CN');
  }
});

test('confirmed date changes and automatic midnight rollover retain the chosen language', async () => {
  let stamp = Date.parse('2026-12-07T14:59:00Z');
  const h = captureSession({ config: { utcOffsetMinutes: 540 }, now: () => stamp,
    readRecord: async (date, lang) => localized(date, lang) });
  await h.session.start(); await h.session.confirmLanguage('zh-CN');
  h.session.hide(); stamp = Date.parse('2026-12-07T15:01:00Z'); await h.session.show();
  assert.equal(h.last().selectedDate, '2026-12-08');
  assert.equal(h.last().selectedLanguage, 'zh-CN');
  await h.session.confirmDate('2026-01-01');
  assert.equal(h.last().selectedLanguage, 'zh-CN');
});

test('successful date recovery remembers the requested language after the initial day failed', async () => {
  const store = memoryStore();
  const h = captureSession({ preferenceStore: store, readRecord: async (date, lang) => {
    if (date === '2026-12-07') throw new ReaderError('NO_DATA', 'missing');
    return localized(date, lang);
  } });
  await h.session.start({ date: '2026-12-07', lang: 'zh-CN' });
  assert.equal(h.last().phase, 'error');
  assert.equal(store.writes.length, 0);
  assert.equal((await h.session.confirmDate('2026-12-08')).ok, true);
  assert.equal(store.values.get('rokid-daily-scripture.language'), 'zh-CN');
  await h.session.start({ date: '2026-12-09' });
  assert.equal(h.last().selectedLanguage, 'zh-CN');
});

test('native Ink lexical localStorage is used without relying on a globalThis storage member', async () => {
  const source = await readFile(new URL('../agent/lib/reader-session.js', import.meta.url), 'utf8');
  const store = memoryStore('zh-CN');
  const create = runInNewContext(`
    const { buildReadingPages, getLocalDate, isIsoDate, shiftDate,
      isSupportedLanguage, languageLabel, ReaderError, highlightLineFields, lineFields, citationsForDailyPage } = dependencies;
    const localStorage = preferences;
    ${source.replace(/^import[^\n]*\n/gm, '').replace(/^export\s+/gm, '')}
    createReaderSession;
  `, { globalThis: {}, preferences: store, dependencies: {
    buildReadingPages, getLocalDate, isIsoDate, shiftDate, isSupportedLanguage, languageLabel, ReaderError, highlightLineFields, lineFields, citationsForDailyPage,
  } });
  const states = [];
  const session = create({ readRecord: async (date, lang) => localized(date, lang), onChange: (state) => states.push(state) });
  await session.start({ date: '2026-12-07' });
  assert.equal(states.at(-1).selectedLanguage, 'zh-CN');
  assert.equal(states.at(-1).languagePersistence, 'device');
  await session.confirmLanguage('ja');
  assert.equal(store.values.get('rokid-daily-scripture.language'), 'ja');
  session.destroy();
});
