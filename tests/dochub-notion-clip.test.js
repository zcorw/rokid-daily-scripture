import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../src/index.js';
import { handleDocHubProxyRequest, validateDocHubBaseUrl } from '../src/dochub-proxy.js';
import {
  BIBLE_CLIP_DATABASE_SCHEMA,
  DOCHUB_BINDING_KEY,
  DocHubClientError,
  createDocHubClient,
  formatBibleClipEntry,
  formatVerseSelectionLabel,
} from '../agent/lib/dochub-client.js';
import { createLibraryExperience } from '../agent/lib/library-experience.js';

function memoryStore() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { map.set(k, String(v)); },
    removeItem: (k) => { map.delete(k); },
    dump: () => Object.fromEntries(map.entries()),
  };
}

function makeChapter(book_id = 40, number = 6) {
  const texts = [
    '不要为生命忧虑吃什么喝什么。'.repeat(6),
    '你们要先求他的国和他的义，这些东西都要加给你们了。',
    '所以，不要为明天忧虑，因为明天自有明天的忧虑。',
    '一天的难处一天当就够了。'.repeat(8),
    '你们不要论断人，免得你们被论断。',
  ];
  let full = '';
  const verses = texts.map((value, i) => {
    const verse = i + 32;
    const start = full.length;
    full += value + '\n';
    return {
      verse,
      verse_id: verse,
      index: i,
      label: String(verse),
      kind: 'verse',
      text: value,
      start_utf16: start,
      end_utf16: start + value.length,
      anchor_id: `b${book_id}-c${number}-v${verse}`,
      offset_match: 'exact',
    };
  });
  return { schema_version: 1, edition_id: 'cuv-zh-CN', book_id, chapter: number, lang: 'zh-CN', text: full, verses };
}

test('Cloudflare Worker /dochub/ proxy enforces route allowlist, HTTPS upstream, body cap, and header forwarding', async () => {
  assert.equal(validateDocHubBaseUrl('https://api.dochub.test/'), 'https://api.dochub.test');
  assert.equal(validateDocHubBaseUrl('http://api.dochub.test'), null);
  assert.equal(validateDocHubBaseUrl('https://user:pass@api.dochub.test'), null);

  // Disallowed route -> 404
  const r404 = await worker.fetch(new Request('https://worker.test/dochub/v1/admin', { method: 'POST' }), {});
  assert.equal(r404.status, 404);

  // Wrong method -> 405
  const r405 = await worker.fetch(new Request('https://worker.test/dochub/v1/entries', { method: 'GET' }), {});
  assert.equal(r405.status, 405);

  // CORS preflight -> 204
  const rOpt = await worker.fetch(new Request('https://worker.test/dochub/v1/entries', { method: 'OPTIONS' }), {});
  assert.equal(rOpt.status, 204);

  // Missing upstream URL -> 503
  const r503 = await worker.fetch(new Request('https://worker.test/dochub/v1/pairing/start', {
    method: 'POST', body: JSON.stringify({ deviceName: 'Rokid' }),
  }), {});
  assert.equal(r503.status, 503);
  assert.equal((await r503.json()).code, 'DOCHUB_NOT_CONFIGURED');

  // Oversized body -> 413
  const big = 'x'.repeat(65 * 1024);
  const r413 = await handleDocHubProxyRequest(
    new Request('https://worker.test/dochub/v1/entries', { method: 'POST', body: big }),
    { DOCHUB_API_URL: 'https://api.dochub.test' },
  );
  assert.equal(r413.status, 413);

  // Valid forwarded POST /v1/entries
  const forwarded = [];
  const r202 = await handleDocHubProxyRequest(
    new Request('https://worker.test/dochub/v1/entries', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer tok-1',
        'Idempotency-Key': 'idem-1',
        'Content-Type': 'application/json',
        'X-Ignored-Header': 'drop-me',
      },
      body: JSON.stringify({ blocks: [{ type: 'quote', text: 'abc' }] }),
    }),
    { DOCHUB_API_URL: 'https://api.dochub.test/', DOCHUB_PROJECT_KEY: 'rokid-daily-scripture' },
    {
      fetchImpl: async (url, init) => {
        forwarded.push({ url, method: init.method, headers: Object.fromEntries(init.headers.entries()) });
        return new Response(JSON.stringify({ entryId: 'e1', syncStatus: 'queued' }), {
          status: 202,
          headers: { 'Content-Type': 'application/json' },
        });
      },
    },
  );
  assert.equal(r202.status, 202);
  assert.equal(forwarded[0].url, 'https://api.dochub.test/v1/entries');
  assert.equal(forwarded[0].headers.authorization, 'Bearer tok-1');
  assert.equal(forwarded[0].headers['x-project-key'], 'rokid-daily-scripture');
  assert.equal(forwarded[0].headers['idempotency-key'], 'idem-1');
  assert.equal(forwarded[0].headers['x-ignored-header'], undefined);

  // Upstream network failure -> 502 without leaking internals
  const r502 = await handleDocHubProxyRequest(
    new Request('https://worker.test/dochub/v1/device/me', { method: 'GET' }),
    { DOCHUB_API_URL: 'https://api.dochub.test' },
    { fetchImpl: async () => { throw new Error('ECONNREFUSED 10.0.0.5'); } },
  );
  assert.equal(r502.status, 502);
  const body502 = await r502.json();
  assert.equal(body502.code, 'DOCHUB_UPSTREAM_FAILED');
  assert(!body502.message.includes('10.0.0.5'));

  // Upstream 3xx redirect -> rejected with 502 (uses workerd-compatible redirect: 'manual')
  const r302 = await handleDocHubProxyRequest(
    new Request('https://worker.test/dochub/v1/device/me', { method: 'GET' }),
    { DOCHUB_API_URL: 'https://api.dochub.test' },
    { fetchImpl: async () => new Response('', { status: 302, headers: { Location: 'https://evil.test' } }) },
  );
  assert.equal(r302.status, 502);
  assert.equal((await r302.json()).code, 'DOCHUB_UPSTREAM_REDIRECT');
});

test('formatBibleClipEntry builds 1A/1B adaptive payload with quote blocks, fields, and databaseSchema', () => {
  const payload = formatBibleClipEntry({
    bookName: '马太福音',
    chapter: 6,
    startVerse: 33,
    endVerse: 34,
    verses: [
      { verse: 33, text: '你们要先求他的国和他的义。' },
      { verse: 34, text: '所以，不要为明天忧虑。' },
    ],
    editionTitle: '圣经（和合本）',
    lang: 'zh-CN',
    nowMs: Date.parse('2026-12-27T06:00:00Z'),
    utcOffsetMinutes: 540,
  });
  assert.equal(payload.title, '马太福音 6:33–34');
  assert.equal(payload.slotKey, 'default');
  assert.deepEqual(payload.tags, ['圣经摘录', '和合本']);
  assert.deepEqual(payload.blocks, [{
    type: 'quote',
    text: '[33] 你们要先求他的国和他的义。\n[34] 所以，不要为明天忧虑。',
  }]);
  assert.equal(payload.fields['书卷'], '马太福音');
  assert.equal(payload.fields['译本'], '圣经（和合本）');
  assert.equal(payload.fields['摘录日期'], '2026-12-27');
  assert.deepEqual(payload.fields['标签'], ['圣经摘录', '和合本']);
  assert.deepEqual(payload.databaseSchema, BIBLE_CLIP_DATABASE_SCHEMA);

  // Discontinuous verses (e.g. 1-3, 5) format cleanly in title and quote blocks.
  assert.equal(formatVerseSelectionLabel([1, 2, 3, 5]), '1–3, 5');
  assert.equal(formatVerseSelectionLabel([5, 1, 3, 2, 7, 8]), '1–3, 5, 7–8');
  const skipped = formatBibleClipEntry({
    bookName: '创世记',
    chapter: 1,
    verses: [
      { verse: 1, text: '起初，神创造天地。' },
      { verse: 2, text: '地是空虚混沌。' },
      { verse: 3, text: '神说：要有光，就有了光。' },
      { verse: 5, text: '神称光为昼。' },
    ],
    editionTitle: '圣经（和合本）',
    lang: 'zh-CN',
    nowMs: Date.parse('2026-12-27T06:00:00Z'),
    utcOffsetMinutes: 540,
  });
  assert.equal(skipped.title, '创世记 1:1–3, 5');
  assert.equal(skipped.blocks[0].text, '[1] 起初，神创造天地。\n[2] 地是空虚混沌。\n[3] 神说：要有光，就有了光。\n[5] 神称光为昼。');
});

test('DocHubClient handles pairing persistence, automatic 401 refresh, and DEVICE_REVOKED cleanup', async () => {
  const store = memoryStore();
  const calls = [];
  let entryAttempts = 0;

  const client = createDocHubClient({
    config: { apiUrl: 'https://rokid-daily-scripture.zcorw.workers.dev/', utcOffsetMinutes: 540 },
    preferenceStore: store,
    fetchImpl: async (url, init) => {
      calls.push({ url, method: init.method, headers: init.headers, body: init.body ? JSON.parse(init.body) : null });
      if (url.endsWith('/dochub/v1/pairing/start')) {
        return new Response(JSON.stringify({ shortCode: 'K7M9-4X', pollToken: 'pt_12345678901234567890', expiresInSeconds: 600 }), { status: 201 });
      }
      if (url.endsWith('/dochub/v1/pairing/poll')) {
        return new Response(JSON.stringify({
          status: 'confirmed', bindingId: 'b-1', accessToken: 'acc-1', refreshToken: 'ref-1', targetTitle: '读经摘录',
        }), { status: 200 });
      }
      if (url.endsWith('/dochub/v1/entries')) {
        entryAttempts++;
        if (entryAttempts === 1) {
          return new Response(JSON.stringify({ code: 'TOKEN_EXPIRED', message: 'expired' }), { status: 401 });
        }
        if (entryAttempts === 2) {
          return new Response(JSON.stringify({ entryId: 'ent-1', syncStatus: 'queued' }), { status: 202 });
        }
        return new Response(JSON.stringify({ code: 'DEVICE_REVOKED', message: 'revoked' }), { status: 401 });
      }
      if (url.endsWith('/dochub/v1/auth/refresh')) {
        return new Response(JSON.stringify({ accessToken: 'acc-2', refreshToken: 'ref-2' }), { status: 200 });
      }
      return new Response('{}', { status: 404 });
    },
  });

  assert.equal(client.isConfigured(), true);
  assert.equal(client.isBound(), false);

  const started = await client.startPairing();
  assert.equal(started.shortCode, 'K7M9-4X');
  const polled = await client.pollPairing(started.pollToken);
  assert.equal(polled.status, 'confirmed');
  assert.equal(client.isBound(), true);
  assert(store.getItem(DOCHUB_BINDING_KEY));

  // 401 triggers refresh and retries with the same Idempotency-Key and new Bearer token.
  const clip = await client.appendBibleClip({
    bookName: '马太福音', chapter: 6, startVerse: 33, endVerse: 33,
    verses: [{ verse: 33, text: '你们要先求他的国和他的义。' }],
    idempotencyKey: 'idem-fixed-1',
  });
  assert.equal(clip.entryId, 'ent-1');
  const entryCalls = calls.filter((c) => c.url.endsWith('/dochub/v1/entries'));
  assert.equal(entryCalls.length, 2);
  assert.equal(entryCalls[0].headers['Idempotency-Key'], 'idem-fixed-1');
  assert.equal(entryCalls[1].headers['Idempotency-Key'], 'idem-fixed-1');
  assert.equal(entryCalls[1].headers.Authorization, 'Bearer acc-2');
  assert.equal(entryCalls[1].body.fields['书卷'], '马太福音');
  assert.deepEqual(entryCalls[1].body.databaseSchema, BIBLE_CLIP_DATABASE_SCHEMA);

  // DEVICE_REVOKED clears stored binding automatically.
  await assert.rejects(
    () => client.appendBibleClip({
      bookName: '马太福音', chapter: 6, startVerse: 33, endVerse: 33,
      verses: [{ verse: 33, text: 'test' }],
    }),
    (err) => err instanceof DocHubClientError && err.isDeviceRevoked,
  );
  assert.equal(client.isBound(), false);
});

test('library-experience supports unbound pairing, single/multi-verse selection, idempotent retry, and DEVICE_REVOKED re-pair', async () => {
  const states = [];
  const timers = new Map();
  let timerId = 0;
  let bound = false;
  let pollCalls = 0;
  const savedClips = [];
  let failMode = null; // 'network' | 'revoked' | null

  const fakeDocHub = {
    isConfigured: () => true,
    isBound: () => bound,
    getBinding: () => (bound ? { bindingId: 'b1', targetTitle: '我的圣经摘录' } : null),
    getPersistence: () => 'device',
    clearBinding: () => { bound = false; },
    async startPairing() {
      return { shortCode: 'H8N2-9P', pollToken: 'pt_abc', expiresInSeconds: 600 };
    },
    async pollPairing() {
      pollCalls++;
      if (pollCalls === 1) return { status: 'pending' };
      bound = true;
      return { status: 'confirmed', bindingId: 'b1', accessToken: 'a', refreshToken: 'r', targetTitle: '我的圣经摘录' };
    },
    async appendBibleClip(input) {
      savedClips.push(input);
      if (failMode === 'network') throw new DocHubClientError('NETWORK', '网络暂不可用');
      if (failMode === 'revoked') { bound = false; throw new DocHubClientError('DEVICE_REVOKED', '绑定已失效', 401); }
      return { entryId: 'e1', syncStatus: 'queued', title: `${input.bookName} ${input.chapter}:${input.startVerse}`, targetTitle: '我的圣经摘录' };
    },
  };

  const exp = createLibraryExperience({
    dochubClient: fakeDocHub,
    enableViewport: true,
    hostViewport: { width: 480, height: 352 },
    config: { defaultLanguage: 'zh-CN', utcOffsetMinutes: 540 },
    preferenceStore: null,
    setTimeoutFn: (fn) => { timers.set(++timerId, fn); return timerId; },
    clearTimeoutFn: (id) => { timers.delete(id); },
    readRecord: async (date, lang) => ({
      schema_version: 1, date, language: lang,
      scripture: { text: '每日经文', reference: '马太 6:33' },
      commentary: { paragraphs: [{ text: '解说' }] },
    }),
    readBooks: async () => ({
      books: Array.from({ length: 66 }, (_, i) => ({ book_id: i + 1, name: i + 1 === 40 ? '马太福音' : `卷${i + 1}`, chapter_count: 28 })),
      edition: { edition_id: 'cuv-zh-CN', title: '圣经（和合本）' },
    }),
    readChapter: async () => makeChapter(40, 6),
    onChange: (s) => states.push(structuredClone(s)),
  });

  const last = () => states.at(-1);
  const runTimers = async () => {
    const fns = [...timers.values()];
    timers.clear();
    for (const fn of fns) await fn();
  };

  await exp.start();
  await exp.showBooks();
  exp.selectBookById(40);
  await exp.selectChapter(6);
  assert.equal(last().screen, 'chapter');
  assert.equal(last().mode, 'reading');

  // Open menu and pick 摘录到 Notion while unbound -> starts short-code pairing.
  exp.handleKey('Enter');
  assert.equal(last().mode, 'bible-menu');
  assert.equal(last().canClipNotion, true);
  assert.equal(last().notionBound, false);
  await exp.chooseNotionClip();
  assert.equal(last().mode, 'notion-pairing');
  assert.equal(last().pairingCode, 'H8N2-9P');

  // First poll pending, second poll confirms and auto-enters clip-select!
  await runTimers();
  assert.equal(last().mode, 'notion-pairing');
  await runTimers();
  assert.equal(last().mode, 'clip-select');
  assert.equal(last().clipCursorVerse, 32);
  assert.deepEqual(last().clipSelectedVerses, []);

  // Backspace with 0 verses selected exits clip-select immediately back to reading.
  exp.handleBack();
  assert.equal(last().mode, 'reading');

  // Re-enter clip-select and toggle discontinuous verses: 32, 33, 34, skip 35, select 36 -> "32–34, 36"!
  exp.chooseNotionClip();
  assert.equal(last().mode, 'clip-select');
  exp.handleKey('Enter'); // select 32
  exp.handleKey('ArrowDown');
  exp.handleKey('Enter'); // select 33
  exp.handleKey('ArrowDown');
  exp.handleKey('Enter'); // select 34
  exp.handleKey('ArrowDown'); // cursor on 35 (skip!)
  exp.handleKey('ArrowDown'); // cursor on 36
  exp.handleKey('Enter'); // select 36
  assert.deepEqual(last().clipSelectedVerses, [32, 33, 34, 36]);
  assert.equal(savedClips.length, 0);

  // Double-tap (Backspace) with >=1 verse selected opens floating clip-confirm dialog!
  exp.handleBack();
  assert.equal(last().mode, 'clip-confirm');
  assert.equal(last().clipConfirmIndex, 0);
  assert.match(last().clipSummary, /马太福音 6:32–34, 36（共4节）/);

  // Pick "继续选节" (index 1) -> returns to clip-select, toggle 34 OFF -> "32–33, 36"!
  exp.handleKey('ArrowDown');
  assert.equal(last().clipConfirmIndex, 1);
  exp.handleKey('Enter');
  assert.equal(last().mode, 'clip-select');
  assert.deepEqual(last().clipSelectedVerses, [32, 33, 34, 36]);
  exp.handleKey('ArrowUp'); // 35
  exp.handleKey('ArrowUp'); // 34
  exp.handleKey('Enter'); // uncheck 34
  assert.deepEqual(last().clipSelectedVerses, [32, 33, 36]);

  // Open floating clip-confirm again; Backspace from clip-confirm returns to clip-select without losing selection.
  exp.handleBack();
  assert.equal(last().mode, 'clip-confirm');
  assert.match(last().clipSummary, /马太福音 6:32–33, 36（共3节）/);
  exp.handleBack();
  assert.equal(last().mode, 'clip-select');
  assert.deepEqual(last().clipSelectedVerses, [32, 33, 36]);

  // Confirm submit (simulate transient network failure -> idempotent retry!).
  exp.handleBack();
  assert.equal(last().mode, 'clip-confirm');
  failMode = 'network';
  await exp.activate();
  assert.equal(last().mode, 'clip-error');
  const firstKey = savedClips[0].idempotencyKey;
  assert(firstKey);

  // Retry succeeds with the EXACT same idempotencyKey and discontinuous verses [32, 33, 36]!
  failMode = null;
  await exp.activate();
  assert.equal(last().mode, 'reading');
  assert.match(last().notice, /已摘录 6:32–33, 36/);
  assert.equal(savedClips.length, 2);
  assert.equal(savedClips[1].idempotencyKey, firstKey);
  assert.deepEqual(savedClips[1].verses.map((v) => v.verse), [32, 33, 36]);

  // Choosing "取消" (index 2) in clip-confirm returns to reading without submitting.
  exp.chooseNotionClip();
  exp.handleKey('Enter'); // select 32
  exp.handleBack(); // open clip-confirm
  assert.equal(last().mode, 'clip-confirm');
  exp.handleKey('ArrowRight');
  exp.handleKey('ArrowRight');
  assert.equal(last().clipConfirmIndex, 2);
  exp.handleKey('Enter');
  assert.equal(last().mode, 'reading');
  assert.equal(savedClips.length, 2);

  // If DEVICE_REVOKED happens during save, enters pairing and retries saving automatically once re-paired!
  exp.chooseNotionClip();
  assert.equal(last().mode, 'clip-select');
  exp.handleKey('Enter'); // select 32
  exp.handleBack(); // open clip-confirm
  failMode = 'revoked';
  pollCalls = 1; // next poll confirms immediately
  await exp.activate();
  assert.equal(last().mode, 'notion-pairing');
  failMode = null;
  await runTimers();
  assert.equal(last().mode, 'reading');
  assert.equal(savedClips.length, 4);

  // Opening Notion Binding screen allows clearing local binding.
  exp.chooseNotionBinding();
  assert.equal(last().mode, 'notion-binding');
  exp.handleKey('ArrowDown'); // focus 清除本机绑定
  exp.handleKey('Enter');
  assert.equal(bound, false);
  exp.handleBack();
  assert.equal(last().mode, 'reading');
  exp.destroy();
});
