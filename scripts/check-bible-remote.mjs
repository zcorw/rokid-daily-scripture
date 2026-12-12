import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { dirname, resolve, relative, isAbsolute, sep } from 'node:path';
import { parseArgs } from 'node:util';
import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';

const { values } = parseArgs({ options: { manifest: { type: 'string', default: 'data/bible/upload-manifest.json' },
  url: { type: 'string' }, report: { type: 'string', default: 'data/bible-http-report.json' } } });
if (!values.url) throw new Error('--url is required');
const base = new URL(values.url);
if (base.protocol !== 'https:' || base.username || base.password || base.search || base.hash || base.pathname !== '/') throw new Error('Use a credential-free HTTPS root URL');
const manifestPath = resolve(values.manifest), root = dirname(manifestPath);
const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
if (!Array.isArray(manifest.objects)) throw new Error('Invalid object manifest');
const books = manifest.objects.filter((object) => object.kind === 'book');
const result = { status: 'running', origin: base.origin, started: new Date().toISOString(), bookObjectsCompared: 0,
  chaptersCompared: 0, verseTargetsCompared: 0, bookMetadataCompared: 0, htmlReadersChecked: 0,
  errorChecks: [], dailyRegressionChecks: 0, errors: [] };
const catalogs = new Map();
function check(condition, message) { if (!condition) throw new Error(message); }
function url(path, query = {}) {
  const value = new URL(path, base);
  for (const [key, item] of Object.entries(query)) value.searchParams.set(key, String(item));
  return value;
}
async function json(path, query, expectedStatus = 200, init) {
  const response = await fetch(url(path, query), { ...init, signal: AbortSignal.timeout(30000) });
  check(response.status === expectedStatus, `Unexpected HTTP ${response.status} for ${path} ${JSON.stringify(query)}`);
  check(response.headers.get('access-control-allow-origin') === '*', 'Missing CORS response');
  check((response.headers.get('content-type') || '').includes('application/json'), 'Expected JSON response');
  return response.json();
}
async function save() { await mkdir(dirname(resolve(values.report)), { recursive: true }); await writeFile(values.report, JSON.stringify(result, null, 2) + '\n'); }
async function compareBook(object) {
  const path = resolve(root, object.local_path), inside = relative(root, path);
  check(inside && inside !== '..' && !inside.startsWith('..' + sep) && !isAbsolute(inside), 'Unsafe object path');
  const bytes = await readFile(path);
  check(bytes.length === object.bytes && createHash('sha256').update(bytes).digest('hex') === object.sha256, 'Prepared book checksum changed');
  const chapters = bytes.toString('utf8').trimEnd().split('\n').map((line) => JSON.parse(line));
  const first = chapters[0], last = chapters.at(-1);
  check(['zh-CN', 'ja'].includes(first.lang) && Number.isInteger(first.book_id), 'Invalid prepared chapter identity');
  if (!catalogs.has(first.lang)) catalogs.set(first.lang, new Map());
  const metadata = { book_id: first.book_id, name: first.book_name, chapter_count: chapters.length,
    verse_row_count: chapters.reduce((sum, chapter) => sum + chapter.verses.length, 0) };
  catalogs.get(first.lang).set(first.book_id, metadata);
  const info = await json('/bible/books', { lang: first.lang, book: first.book_id });
  check(info.book.book_id === metadata.book_id && info.book.name === metadata.name && info.book.chapter_count === metadata.chapter_count
    && info.book.verse_row_count === metadata.verse_row_count && info.chapters.length === chapters.length, 'Remote book metadata mismatch');
  check(info.edition.edition_id === first.edition_id && info.chapters.every((row, index) =>
    row.chapter_number === chapters[index].chapter && row.verse_row_count === chapters[index].verses.length), 'Remote chapter catalog mismatch');
  result.bookMetadataCompared++;
  for (const expected of chapters) {
    const query = { lang: expected.lang, book: expected.book_id, chapter: expected.chapter };
    const body = await json('/bible/chapter', query);
    const { target, ...chapter } = body;
    check(target === null && isDeepStrictEqual(chapter, expected), `Full source chapter mismatch ${expected.lang} ${expected.book_id}:${expected.chapter}`);
    result.chaptersCompared++;
    const selected = new Map();
    if (expected.chapter === first.chapter) selected.set(expected.verses[0].verse, expected.verses[0]);
    if (expected.chapter === last.chapter) selected.set(expected.verses.at(-1).verse, expected.verses.at(-1));
    for (const verse of expected.verses) if (verse.offset_match === 'acrostic' || verse.kind === 'omitted'
      || (verse.kind === 'superscription' && expected.chapter === 3)) selected.set(verse.verse, verse);
    for (const verse of selected.values()) {
      const located = await json('/bible/chapter', { ...query, verse: verse.verse });
      const { target: position, ...whole } = located;
      check(isDeepStrictEqual(whole, expected), 'Verse request did not return the full chapter');
      for (const [remoteKey, localKey] of [['verse', 'verse'], ['verse_id', 'verse_id'], ['kind', 'kind'], ['label', 'label'],
        ['index', 'index'], ['anchor_id', 'anchor_id'], ['start_utf16', 'start_utf16'], ['end_utf16', 'end_utf16'], ['offset_match', 'offset_match']]) {
        check(position?.[remoteKey] === verse[localKey], `Verse target mismatch ${query.lang} ${query.book}:${query.chapter}:${verse.verse} ${remoteKey}`);
      }
      result.verseTargetsCompared++;
    }
    if (result.chaptersCompared % 100 === 0) console.log(`Cloud Bible compared ${result.chaptersCompared} chapters`);
  }
  result.bookObjectsCompared++;
}

try {
  let next = 0, failed = false;
  await Promise.all(Array.from({ length: 4 }, async () => {
    while (!failed && next < books.length) {
      const object = books[next++];
      try { await compareBook(object); }
      catch (error) { failed = true; result.errors.push({ key: object.key, message: error.message }); }
    }
  }));
  check(!result.errors.length, 'A chapter comparison failed');
  for (const [lang, catalog] of catalogs) {
    const list = await json('/bible/books', { lang });
    check(list.books.length === catalog.size && list.books.every((row) => {
      const expected = catalog.get(row.book_id);
      return expected && row.name === expected.name && row.chapter_count === expected.chapter_count && row.verse_row_count === expected.verse_row_count;
    }), 'Complete book list differs from prepared data');
    const crossName = catalogs.get(lang === 'ja' ? 'zh-CN' : 'ja').get(1).name;
    check((await json('/bible/books', { lang, book: crossName })).book.book_id === 1, 'Cross-language full-name alias failed');
    const reader = await fetch(url('/bible/read', { lang, book: 43, chapter: 8, verse: 12 }), { signal: AbortSignal.timeout(30000) });
    check(reader.status === 200 && reader.headers.get('content-type')?.includes('text/html'), 'HTML reader unavailable');
    const html = await reader.text();
    check(html.includes('id="b43-c8-v12"') && reader.headers.get('content-security-policy')?.includes('sha256-'), 'HTML anchor or CSP missing');
    result.htmlReadersChecked++;
  }
  check((await json('/bible/books', {})).lang === 'zh-CN', 'Default Bible language must be Chinese');
  const cases = [
    ['/bible/books', { lang: 'en' }, 400, 'INVALID_LANGUAGE'],
    ['/bible/chapter', { chapter: 1 }, 400, 'INVALID_BOOK'],
    ['/bible/chapter', { book: 1, chapter: 0 }, 400, 'INVALID_CHAPTER'],
    ['/bible/chapter', { book: 1, chapter: 1, verse: -1 }, 400, 'INVALID_VERSE'],
    ['/bible/books', { book: 'not-a-book' }, 404, 'NO_BOOK'],
    ['/bible/chapter', { book: 1, chapter: 9999 }, 404, 'NO_CHAPTER'],
    ['/bible/chapter', { book: 1, chapter: 1, verse: 9999 }, 404, 'NO_VERSE'],
    ['/bible/chapter', { book: 43, chapter: 8, verse: 1 }, 404, 'NO_VERSE'],
    ['/bible/chapter', { book: 43, chapter: 7, verse: 53 }, 404, 'NO_VERSE'],
    ['/bible/chapter', { book: 41, chapter: 16, verse: 9 }, 404, 'NO_VERSE'],
    ['/bible/unknown', {}, 404, 'NOT_FOUND'],
  ];
  for (const [path, query, status, code] of cases) {
    check((await json(path, query, status)).error.code === code, 'Error code mismatch');
    result.errorChecks.push({ path, query, status, code });
  }
  check((await json('/bible/books', {}, 405, { method: 'POST' })).error.code === 'METHOD_NOT_ALLOWED', 'POST must be rejected');
  result.errorChecks.push({ method: 'POST', status: 405 });
  const preflight = await fetch(url('/bible/books'), { method: 'OPTIONS', signal: AbortSignal.timeout(30000) });
  check(preflight.status === 204 && preflight.headers.get('access-control-allow-origin') === '*', 'GET preflight failed');
  result.errorChecks.push({ method: 'OPTIONS', status: 204 });
  const daily = JSON.parse(await readFile(resolve(root, '../kv-bulk.bilingual.json'), 'utf8'));
  for (const date of ['2026-01-01', '2026-06-30', '2026-12-31']) {
    const original = JSON.parse(daily.find((entry) => entry.key === date).value);
    for (const lang of ['ja', 'zh-CN']) {
      check(isDeepStrictEqual(await json('/', { date, lang }), original.locales[lang]), 'Daily API regression');
      result.dailyRegressionChecks++;
    }
  }
  result.status = 'passed';
} catch (error) {
  result.status = 'failed'; result.errors.push({ message: error.message });
} finally {
  result.finished = new Date().toISOString();
  result.mockOnlyChecks = ['D1 read outage', 'R2 read outage', 'intentional transport corruption'];
  await save();
}
console.log(JSON.stringify({ status: result.status, chaptersCompared: result.chaptersCompared,
  verseTargetsCompared: result.verseTargetsCompared, bookMetadataCompared: result.bookMetadataCompared,
  htmlReadersChecked: result.htmlReadersChecked, errorChecks: result.errorChecks.length, dailyRegressionChecks: result.dailyRegressionChecks }));
if (result.status !== 'passed') { console.error(`Verification failed; see ${values.report}`); process.exitCode = 1; }
