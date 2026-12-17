import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { handleBibleRequest } from '../src/bible.js';

// All chapter wording below is invented, including the malicious-looking text.
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');
const request = (path, options) => new Request(`https://example.test${path}`, options);
const alias = (value) => value.normalize('NFKC').toLowerCase().replace(/[\u0009-\u000d\u0020\u0085\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000]/gu, '');

function fixture({ mode = 'exact' } = {}) {
  const state = { editions: {}, books: {}, bodies: {}, chapters: {}, verses: {}, objects: new Map(), calls: [], gets: [] };
  const names = { 'zh-CN': '测试卷一', ja: '試験巻一' };
  for (const [lang, name] of Object.entries(names)) {
    const sourceHash = (lang === 'ja' ? 'b' : 'a').repeat(64);
    const prefix = `bible/v1/${lang}/${sourceHash.slice(0, 16)}`;
    state.editions[lang] = { lang, edition_id: `nwtsty-${lang}-${sourceHash.slice(0, 16)}`, title: '自创测试版本',
      revision: '2026-01-01T00:00:00Z', source_hash: sourceHash, book_count: 1, chapter_count: 2, object_prefix: prefix };
    state.books[lang] = { book_id: 1, name, section: 'Hebrew-Aramaic', chapter_count: 2, verse_row_count: 0 };
    state.bodies[lang] = {}; state.chapters[lang] = {}; state.verses[lang] = {};
    for (const chapter of [1, 2]) {
      const body = { schema_version: 1, lang, edition_id: state.editions[lang].edition_id, book_id: 1, book_name: name,
        chapter, source_chapter_id: chapter - 1, pre_text: '序文😀\n', post_text: '\n後記 & 終わり', html: '<script>sourceHtmlMustNeverExecute()</script>',
        text: '', verses: [], acrostic_ranges: [], source: { sqlite_sha256: sourceHash } };
      let text = body.pre_text;
      const samples = [
        { verse: 0, kind: 'superscription', label: '', text: '自作の詩題' },
        { verse: 1, kind: 'verse', label: String(chapter), text: '第一😀节 <script>sourceTextOnly()</script> & 原文' },
        { verse: 2, kind: 'verse', label: '2', text: '第二段落' },
        { verse: 16, kind: 'omitted', label: '16', text: '—' },
      ];
      for (const item of samples) {
        const start = text.length;
        let span = item.text, offsetMatch = 'exact';
        if (item.verse === 2 && mode === 'whitespace') { span = '第二\n\u3000段落'; offsetMatch = 'whitespace'; }
        if (item.verse === 2 && mode === 'acrostic') {
          span = '第二\nא\n段落'; offsetMatch = 'acrostic';
          body.acrostic_ranges.push({ start_utf16: start + 3, end_utf16: start + 5, text: 'א\n' });
        }
        text += span;
        body.verses.push({ ...item, verse_id: body.verses.length, index: body.verses.length,
          html: '<img src=x onerror=sourceHtmlMustNeverExecute()>', source: {}, note_ids: [],
          anchor_id: `b1-c${chapter}-v${item.verse}`, start_utf16: start, end_utf16: text.length, offset_match: offsetMatch });
        text += '\n';
      }
      body.text = text + body.post_text;
      state.bodies[lang][chapter] = body;
    }
  }

  function rebuild() {
    state.objects.clear();
    for (const lang of Object.keys(state.bodies)) {
      const edition = state.editions[lang], key = `${edition.object_prefix}/1.jsonl`;
      const parts = []; let offset = 0, verseCount = 0;
      for (const chapter of [1, 2]) {
        const body = state.bodies[lang][chapter];
        const bytes = Buffer.from(JSON.stringify(body));
        state.chapters[lang][chapter] = { chapter_number: chapter, source_chapter_id: body.source_chapter_id,
          verse_row_count: body.verses.length, object_key: key, object_offset: offset,
          object_sha256: hash(bytes), object_bytes: bytes.length };
        state.verses[lang][chapter] = body.verses.map((verse) => ({
          verse_number: verse.verse, verse_id: verse.verse_id, kind: verse.kind, label: verse.label,
          verse_index: verse.index, anchor_id: verse.anchor_id, start_utf16: verse.start_utf16,
          end_utf16: verse.end_utf16, offset_match: verse.offset_match,
        }));
        parts.push(bytes, Buffer.from('\n')); offset += bytes.length + 1; verseCount += body.verses.length;
      }
      state.books[lang].verse_row_count = verseCount;
      edition.verse_row_count = verseCount;
      state.objects.set(key, Buffer.concat(parts));
    }
  }
  rebuild();
  function lookup(sql, values, list) {
    const [key, book, chapter, verse] = values;
    const lang = Object.values(state.editions).find((edition) => edition.edition_id === key)?.lang || key;
    if (sql.includes('FROM bible_editions')) return state.editions[lang] || null;
    if (sql.includes('FROM bible_book_aliases')) return ['testbook', ...Object.values(names).map(alias)].includes(book) ? { book_id: 1 } : null;
    if (sql.includes('FROM bible_books')) return list ? (state.books[lang] ? [state.books[lang]] : []) : book === 1 ? state.books[lang] : null;
    if (sql.includes('FROM bible_chapters')) return list
      ? Object.values(state.chapters[lang]).map(({ chapter_number, verse_row_count }) => ({ chapter_number, verse_row_count }))
      : book === 1 ? state.chapters[lang][chapter] || null : null;
    if (sql.includes('FROM bible_verses')) return state.verses[lang][chapter].find((item) => item.verse_number === verse) || null;
    throw new Error('Unexpected query');
  }
  const env = {
    BIBLE_DB: { prepare(sql) {
      assert.match(sql, /^SELECT /);
      return { bind(...values) {
        state.calls.push({ sql, values });
        return {
          async first() { if (state.d1Error) throw new Error('secret internal database path'); return lookup(sql, values, false); },
          async all() {
            if (state.d1Error) throw new Error('secret internal database path');
            return state.unsuccessfulAll ? { success: false } : { success: true, results: lookup(sql, values, true) };
          },
        };
      } };
    } },
    BIBLE_BUCKET: { async get(key, options) {
      state.gets.push({ key, options });
      if (state.r2Error) throw new Error('secret bucket details');
      const bytes = state.objects.get(key);
      if (!bytes || state.r2Missing) return null;
      return { key: state.wrongKey || key, size: bytes.length, async arrayBuffer() {
        if (state.r2ReadError) throw new Error('secret stream details');
        const range = options.range;
        return state.wholeShard ? Uint8Array.from(bytes).buffer
          : Uint8Array.from(bytes.subarray(range.offset, range.offset + range.length)).buffer;
      } };
    } },
  };
  return { state, env, rebuild };
}

async function response(path, env, options) { return handleBibleRequest(request(path, options), env); }
async function expectError(path, env, status, code, options) {
  const result = await response(path, env, options);
  assert.equal(result.status, status, path);
  assert.equal(result.headers.get('Access-Control-Allow-Origin'), '*');
  const body = await result.text();
  assert.equal(JSON.parse(body).error.code, code);
  assert.doesNotMatch(body, /secret|internal database|bucket details|stream details/);
}

test('book listing defaults to Chinese; canonical cross-language aliases and normalized aliases return chapters', async () => {
  const { env } = fixture();
  let result = await response('/bible/books', env);
  assert.equal(result.status, 200);
  let body = await result.json();
  assert.equal(body.lang, 'zh-CN'); assert.equal(body.books[0].chapter_count, 2);
  assert.equal(body.books[0].name, '测试卷一');
  for (const book of ['1', '試験巻一', '测试卷一', 'ＴＥＳＴ　ＢＯＯＫ']) {
    result = await response(`/bible/books?lang=ja&book=${encodeURIComponent(book)}`, env);
    assert.equal(result.status, 200, book); body = await result.json();
    assert.equal(body.book.name, '試験巻一');
    assert.deepEqual(body.chapters, [{ chapter_number: 1, verse_row_count: 4 }, { chapter_number: 2, verse_row_count: 4 }]);
  }
});

test('chapter returns the whole original chapter and locates the real verse number rather than the printed label', async () => {
  const { env, state } = fixture();
  const result = await response('/bible/chapter?book=1&chapter=2&verse=1', env);
  assert.equal(result.status, 200);
  const body = await result.json();
  assert.equal(body.text, state.bodies['zh-CN'][2].text);
  assert.equal(body.verses.length, 4);
  assert.equal(body.target.verse, 1);
  assert.equal(body.target.label, '2', 'source label is the chapter number, not the target verse');
  assert.equal(body.target.anchor_id, 'b1-c2-v1');
  assert.equal(body.text.slice(body.target.start_utf16, body.target.end_utf16), body.verses[1].text);
  assert.equal(body.source.sqlite_sha256, state.editions['zh-CN'].source_hash);
});

test('R2 only reads the indexed chapter range of a book JSONL shard, including a nonzero byte offset', async () => {
  const { env, state } = fixture();
  const result = await response('/bible/chapter?lang=ja&book=1&chapter=2', env);
  assert.equal(result.status, 200);
  assert.equal((await result.json()).target, null);
  const metadata = state.chapters.ja[2];
  assert(metadata.object_offset > 0);
  assert.deepEqual(state.gets, [{ key: metadata.object_key, options: { range: { offset: metadata.object_offset, length: metadata.object_bytes } } }]);
  assert(state.objects.get(metadata.object_key).length > metadata.object_bytes);
  state.wholeShard = true;
  await expectError('/bible/chapter?lang=ja&book=1&chapter=2', env, 502, 'BIBLE_INTEGRITY_ERROR');
});

test('superscription zero and omitted verse 16 retain their exact source kinds and full chapter context', async () => {
  const { env, state } = fixture();
  for (const [verse, kind] of [[0, 'superscription'], [16, 'omitted']]) {
    const result = await response(`/bible/chapter?book=1&chapter=1&verse=${verse}`, env);
    assert.equal(result.status, 200); const body = await result.json();
    assert.equal(body.target.verse, verse); assert.equal(body.target.kind, kind);
    assert.equal(body.text, state.bodies['zh-CN'][1].text);
  }
  const missing = fixture();
  // A different source can have unindexed leading material without verse zero.
  const originalText = missing.state.bodies['zh-CN'][1].text;
  missing.state.bodies['zh-CN'][1].verses.shift();
  missing.state.bodies['zh-CN'][1].verses.forEach((verse, index) => { verse.index = index; });
  missing.rebuild();
  await expectError('/bible/chapter?book=1&chapter=1&verse=0', missing.env, 404, 'NO_VERSE');
  assert.equal(missing.state.bodies['zh-CN'][1].text, originalText);
});

test('invalid or duplicate parameters are rejected before D1/R2 access', async () => {
  const cases = [
    ['/bible/books?lang=', 'INVALID_LANGUAGE'], ['/bible/books?lang=en', 'INVALID_LANGUAGE'],
    ['/bible/books?lang=ja&lang=zh-CN', 'INVALID_LANGUAGE'], ['/bible/books?extra=x', 'INVALID_PARAMETER'],
    ['/bible/chapter?chapter=1', 'INVALID_BOOK'], ['/bible/chapter?book=0&chapter=1', 'INVALID_BOOK'],
    ['/bible/chapter?book=67&chapter=1', 'INVALID_BOOK'], ['/bible/chapter?book=1', 'INVALID_CHAPTER'],
    ['/bible/chapter?book=1&chapter=1%20OR%201=1', 'INVALID_CHAPTER'],
    ['/bible/chapter?book=1&chapter=-1', 'INVALID_CHAPTER'], ['/bible/chapter?book=1&chapter=01', 'INVALID_CHAPTER'],
    ['/bible/chapter?book=1&chapter=1&chapter=2', 'INVALID_CHAPTER'],
    ['/bible/chapter?book=1&chapter=1&verse=-1', 'INVALID_VERSE'],
    ['/bible/chapter?book=1&chapter=1&verse=1e2', 'INVALID_VERSE'],
    ['/bible/chapter?book=1&chapter=1&verse=0&verse=1', 'INVALID_VERSE'],
    ['/bible/books?book=1&verse=1', 'INVALID_PARAMETER'],
  ];
  for (const [path, code] of cases) await expectError(path, {}, 400, code);
});

test('book alias input is bound as data and cannot change SQL', async () => {
  const { env, state } = fixture();
  await expectError('/bible/books?book=' + encodeURIComponent("x' OR 1=1 --"), env, 404, 'NO_BOOK');
  const call = state.calls.find((entry) => entry.sql.includes('FROM bible_book_aliases'));
  assert.equal(call.values[1], "x'or1=1--");
  assert(!state.calls.some((entry) => entry.sql.includes("x'")));
});

test('missing edition, book, chapter and verse have distinct 404 responses', async () => {
  const f = fixture();
  await expectError('/bible/books?book=66', f.env, 404, 'NO_BOOK');
  await expectError('/bible/chapter?book=1&chapter=3', f.env, 404, 'NO_CHAPTER');
  await expectError('/bible/chapter?book=1&chapter=1&verse=3', f.env, 404, 'NO_VERSE');
  delete f.state.editions.ja;
  await expectError('/bible/books?lang=ja', f.env, 404, 'NO_EDITION');
});

test('binding/read failures distinguish D1 from R2 and never expose implementation errors', async () => {
  await expectError('/bible/books', {}, 503, 'D1_UNAVAILABLE');
  let f = fixture(); f.state.d1Error = true;
  await expectError('/bible/books', f.env, 503, 'D1_READ_FAILED');
  f = fixture(); f.state.unsuccessfulAll = true;
  await expectError('/bible/books', f.env, 503, 'D1_READ_FAILED');
  f = fixture(); delete f.env.BIBLE_BUCKET;
  await expectError('/bible/chapter?book=1&chapter=1', f.env, 503, 'R2_UNAVAILABLE');
  for (const flag of ['r2Error', 'r2ReadError']) {
    f = fixture(); f.state[flag] = true;
    await expectError('/bible/chapter?book=1&chapter=1', f.env, 503, 'R2_READ_FAILED');
  }
  f = fixture(); f.state.r2Missing = true;
  await expectError('/bible/chapter?book=1&chapter=1', f.env, 502, 'R2_OBJECT_MISSING');
});

test('R2 key, byte range, content hash and chapter identity must all match D1', async () => {
  const mutations = [
    (f) => { f.state.chapters['zh-CN'][1].object_key += '.wrong'; },
    (f) => { f.state.chapters['zh-CN'][1].object_offset = 2; },
    (f) => { f.state.chapters['zh-CN'][1].object_sha256 = '0'.repeat(64); },
    (f) => { f.state.wrongKey = 'other/book.jsonl'; },
    (f) => { f.state.bodies['zh-CN'][1].lang = 'ja'; f.rebuild(); },
    (f) => { f.state.bodies['zh-CN'][1].book_id = 2; f.rebuild(); },
    (f) => { f.state.bodies['zh-CN'][1].chapter = 2; f.rebuild(); },
    (f) => { f.state.bodies['zh-CN'][1].edition_id = 'other-edition'; f.rebuild(); },
    (f) => { f.state.bodies['zh-CN'][1].source.sqlite_sha256 = 'f'.repeat(64); f.rebuild(); },
  ];
  for (const mutate of mutations) {
    const f = fixture(); mutate(f);
    await expectError('/bible/chapter?book=1&chapter=1&verse=1', f.env, 502, 'BIBLE_INTEGRITY_ERROR');
  }
});

test('matching transport checksums do not make malformed JSON or invalid UTF8 into valid chapter data', async () => {
  for (const bytes of [Buffer.from('{not-json'), Buffer.from([0xff, 0xfe, 0x7b])]) {
    const f = fixture(), metadata = f.state.chapters['zh-CN'][1];
    metadata.object_offset = 0; metadata.object_bytes = bytes.length; metadata.object_sha256 = hash(bytes);
    f.state.objects.set(metadata.object_key, bytes);
    await expectError('/bible/chapter?book=1&chapter=1', f.env, 502, 'BIBLE_INTEGRITY_ERROR');
  }
});

test('target metadata and UTF16 offsets are verified independently of its printable label', async () => {
  for (const field of ['start_utf16', 'end_utf16', 'verse_index']) {
    const f = fixture(); f.state.verses['zh-CN'][1][1][field]++;
    await expectError('/bible/chapter?book=1&chapter=1&verse=1', f.env, 502, 'BIBLE_INTEGRITY_ERROR');
  }
  const f = fixture(); f.state.verses['zh-CN'][1][1].label = '100';
  await expectError('/bible/chapter?book=1&chapter=1&verse=1', f.env, 502, 'BIBLE_INTEGRITY_ERROR');
  const broken = fixture();
  broken.state.bodies['zh-CN'][1].verses[1].start_utf16 += 3; broken.rebuild();
  await expectError('/bible/chapter?book=1&chapter=1&verse=1', broken.env, 502, 'BIBLE_INTEGRITY_ERROR');
  const missingIndex = fixture();
  missingIndex.state.verses['zh-CN'][1] = missingIndex.state.verses['zh-CN'][1].filter((verse) => verse.verse_number !== 1);
  await expectError('/bible/chapter?book=1&chapter=1&verse=1', missingIndex.env, 502, 'BIBLE_INTEGRITY_ERROR');
});

test('strict whitespace mapping preserves original chapter text and rejects non-whitespace rewrites', async () => {
  const f = fixture({ mode: 'whitespace' });
  const result = await response('/bible/chapter?book=1&chapter=1&verse=2', f.env);
  assert.equal(result.status, 200); const body = await result.json();
  assert.equal(body.target.offset_match, 'whitespace');
  assert.equal(body.text, f.state.bodies['zh-CN'][1].text);
  assert.notEqual(body.text.slice(body.target.start_utf16, body.target.end_utf16), body.verses[2].text);
  for (const extra of ['x', '\ufeff', '\u001c']) {
    const broken = fixture({ mode: 'whitespace' });
    broken.state.bodies['zh-CN'][1].verses[2].text += extra; broken.rebuild();
    await expectError('/bible/chapter?book=1&chapter=1&verse=2', broken.env, 502, 'BIBLE_INTEGRITY_ERROR');
  }
});

test('acrostic matching removes only independently verified exact original ranges, never arbitrary letters', async () => {
  const f = fixture({ mode: 'acrostic' });
  const result = await response('/bible/chapter?book=1&chapter=1&verse=2', f.env);
  assert.equal(result.status, 200); const body = await result.json();
  assert.equal(body.target.offset_match, 'acrostic'); assert(body.text.includes('א'));
  for (const mutate of [
    (body) => { body.acrostic_ranges = []; },
    (body) => { body.acrostic_ranges[0].text = 'invented'; },
    (body) => { body.acrostic_ranges[0].end_utf16++; },
    (body) => { body.acrostic_ranges.push({ ...body.acrostic_ranges[0] }); },
  ]) {
    const broken = fixture({ mode: 'acrostic' }); mutate(broken.state.bodies['zh-CN'][1]); broken.rebuild();
    await expectError('/bible/chapter?book=1&chapter=1&verse=2', broken.env, 502, 'BIBLE_INTEGRITY_ERROR');
  }
});

test('HTML reader preserves every original character, highlights/scrolls by real verse number and never executes source HTML', async () => {
  const f = fixture({ mode: 'acrostic' });
  const result = await response('/bible/read?book=1&chapter=2&verse=1', f.env);
  assert.equal(result.status, 200); assert.match(result.headers.get('Content-Type'), /^text\/html/);
  const html = await result.text();
  assert.match(html, /id="b1-c2-v1" class="verse target" data-target="true"/);
  assert.match(html, /scrollIntoView/); assert.match(html, /上一章/);
  assert.doesNotMatch(html, /<script>source|<img src=x/);
  assert.match(html, /&lt;script&gt;sourceTextOnly\(\)&lt;\/script&gt;/);
  const rendered = html.match(/<main id="chapter-text">([\s\S]*?)<\/main>/)[1]
    .replace(/<\/?span\b[^>]*>/g, '')
    .replace(/&(amp|lt|gt|quot|#39);/g, (_match, name) => ({ amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'" })[name]);
  assert.equal(rendered, f.state.bodies['zh-CN'][2].text);
  const csp = result.headers.get('Content-Security-Policy');
  assert.doesNotMatch(csp, /unsafe-inline/);
  const script = html.match(/<script>([\s\S]*?)<\/script>/)[1];
  const style = html.match(/<style>([\s\S]*?)<\/style>/)[1];
  for (const text of [script, style]) assert(csp.includes(`'sha256-${createHash('sha256').update(text).digest('base64')}'`));
  const unselected = await response('/bible/read?book=1&chapter=1', f.env);
  assert.doesNotMatch(await unselected.text(), /<script>/);
});

test('Bible routes are read-only, permit public GET preflight, and leave unrelated routes untouched', async () => {
  const { env } = fixture();
  assert.equal(await handleBibleRequest(request('/?date=2026-12-09'), env), null);
  await expectError('/bible/unknown', env, 404, 'NOT_FOUND');
  await expectError('/bible/books', env, 405, 'METHOD_NOT_ALLOWED', { method: 'POST' });
  const result = await response('/bible/chapter', {}, { method: 'OPTIONS' });
  assert.equal(result.status, 204);
  assert.equal(result.headers.get('Access-Control-Allow-Origin'), '*');
  assert.equal(result.headers.get('Access-Control-Allow-Methods'), 'GET, OPTIONS');
});
