// Read-only D1 metadata + integrity-checked R2 chapters. Source HTML is data only.
const LANGUAGES = new Set(['zh-CN', 'ja']);
const ROUTES = new Set(['/bible/editions', '/bible/books', '/bible/chapter', '/bible/read']);
const WHITE_SPACE = /[\u0009-\u000d\u0020\u0085\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000]/gu;
const SHA256 = /^[a-f0-9]{64}$/i;
const COMMON_HEADERS = {
  'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
  'Access-Control-Allow-Origin': '*', 'Referrer-Policy': 'no-referrer',
};
const EDITION_ID = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,95}$/;
const SQL = {
  editions: 'SELECT lang, edition_id, title, revision, is_default FROM bible_editions_v2 WHERE published = 1 AND (? IS NULL OR lang = ?) ORDER BY lang, is_default DESC, edition_id',
  edition: 'SELECT lang, edition_id, title, revision, source_hash, book_count, chapter_count, verse_row_count, object_prefix FROM bible_editions_v2 WHERE lang = ? AND published = 1 AND ((? IS NULL AND is_default = 1) OR edition_id = ?) LIMIT 1',
  books: 'SELECT book_id, name, section, chapter_count, verse_row_count FROM bible_books_v2 WHERE edition_id = ? ORDER BY book_id',
  alias: 'SELECT book_id FROM bible_book_aliases_v2 WHERE edition_id = ? AND alias = ? LIMIT 1',
  book: 'SELECT book_id, name, section, chapter_count, verse_row_count FROM bible_books_v2 WHERE edition_id = ? AND book_id = ? LIMIT 1',
  chapters: 'SELECT chapter_number, verse_row_count FROM bible_chapters_v2 WHERE edition_id = ? AND book_id = ? ORDER BY chapter_number',
  chapter: 'SELECT chapter_number, source_chapter_id, verse_row_count, object_key, object_offset, object_sha256, object_bytes FROM bible_chapters_v2 WHERE edition_id = ? AND book_id = ? AND chapter_number = ? LIMIT 1',
  verse: 'SELECT verse_number, verse_id, kind, label, verse_index, anchor_id, start_utf16, end_utf16, offset_match FROM bible_verses_v2 WHERE edition_id = ? AND book_id = ? AND chapter_number = ? AND verse_number = ? LIMIT 1',
};

class BibleError extends Error {
  constructor(status, code, message) { super(message); this.status = status; this.code = code; }
}
const invalidData = () => new BibleError(502, 'BIBLE_INTEGRITY_ERROR', 'Stored Bible data failed integrity validation.');
const requireValid = (condition) => { if (!condition) throw invalidData(); };
const integer = (value, minimum = 0) => Number.isSafeInteger(value) && value >= minimum;
const plainObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const nonempty = (value) => typeof value === 'string' && value.length > 0;
const withoutSpace = (value) => value.replace(WHITE_SPACE, '');
const normalizedAlias = (value) => withoutSpace(value.normalize('NFKC').toLowerCase());
const escapeHtml = (value) => String(value).replace(/[&<>"']/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);

function json(value, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(value), { status, headers: {
    ...COMMON_HEADERS, 'Content-Type': 'application/json; charset=utf-8', ...extraHeaders,
  } });
}

function parseInteger(value, name, minimum) {
  const pattern = minimum === 0 ? /^(?:0|[1-9][0-9]*)$/ : /^[1-9][0-9]*$/;
  if (typeof value !== 'string' || !pattern.test(value) || !integer(Number(value), minimum)) {
    throw new BibleError(400, `INVALID_${name.toUpperCase()}`, `Use one valid integer ${name}${minimum === 0 ? ' (zero only when present in the source)' : ''}.`);
  }
  return Number(value);
}

function parameters(url) {
  const listing = url.pathname === '/bible/editions';
  const allowed = new Set(listing ? ['lang'] : ['lang', 'edition', 'book']);
  if (!listing && url.pathname !== '/bible/books') { allowed.add('chapter'); allowed.add('verse'); }
  for (const name of url.searchParams.keys()) {
    if (!allowed.has(name)) throw new BibleError(400, 'INVALID_PARAMETER', 'An unknown query parameter was supplied.');
    if (url.searchParams.getAll(name).length !== 1) throw new BibleError(400, `INVALID_${name === 'lang' ? 'LANGUAGE' : name.toUpperCase()}`, `Supply ${name} only once.`);
  }
  const lang = url.searchParams.has('lang') ? url.searchParams.get('lang') : 'zh-CN';
  if (!LANGUAGES.has(lang)) throw new BibleError(400, 'INVALID_LANGUAGE', 'Use lang=zh-CN or lang=ja.');
  if (listing) return { lang: url.searchParams.get('lang') };
  const edition = url.searchParams.get('edition');
  if (edition !== null && !EDITION_ID.test(edition)) throw new BibleError(400, 'INVALID_EDITION', 'Invalid edition ID.');
  const bookInput = url.searchParams.get('book');
  let book;
  if (bookInput !== null) {
    if (!bookInput || bookInput.length > 160) throw new BibleError(400, 'INVALID_BOOK', 'Supply a book ID, canonical name, or alias.');
    const alias = normalizedAlias(bookInput);
    if (!alias) throw new BibleError(400, 'INVALID_BOOK', 'Supply a book ID, canonical name, or alias.');
    if (/^[0-9]+$/.test(alias)) {
      const id = parseInteger(alias, 'book', 1);
      if (id > 66) throw new BibleError(400, 'INVALID_BOOK', 'Book IDs must be between 1 and 66.');
      book = { id };
    } else book = { alias };
  }
  if (url.pathname === '/bible/books') return { lang, edition, book };
  if (!book) throw new BibleError(400, 'INVALID_BOOK', 'The book parameter is required.');
  const chapter = parseInteger(url.searchParams.get('chapter'), 'chapter', 1);
  const verse = url.searchParams.has('verse') ? parseInteger(url.searchParams.get('verse'), 'verse', 0) : undefined;
  return { lang, edition, book, chapter, verse };
}

async function first(db, sql, values) {
  try { return await db.prepare(sql).bind(...values).first(); }
  catch { throw new BibleError(503, 'D1_READ_FAILED', 'Bible metadata could not be read.'); }
}
async function all(db, sql, values) {
  try {
    const result = await db.prepare(sql).bind(...values).all();
    if (!result || result.success === false || !Array.isArray(result.results)) throw new Error();
    return result.results;
  } catch { throw new BibleError(503, 'D1_READ_FAILED', 'Bible metadata could not be read.'); }
}
function validateBook(book) {
  requireValid(plainObject(book) && integer(book.book_id, 1) && book.book_id <= 66
    && nonempty(book.name) && nonempty(book.section) && integer(book.chapter_count, 1) && integer(book.verse_row_count, 1));
}
async function getBook(db, editionId, query) {
  let id = query.id;
  if (!id) {
    const alias = await first(db, SQL.alias, [editionId, query.alias]);
    if (!alias) throw new BibleError(404, 'NO_BOOK', 'This Bible book was not found.');
    requireValid(integer(alias.book_id, 1) && alias.book_id <= 66);
    id = alias.book_id;
  }
  const book = await first(db, SQL.book, [editionId, id]);
  if (!book) throw new BibleError(404, 'NO_BOOK', 'This Bible book was not found.');
  validateBook(book); requireValid(book.book_id === id);
  return book;
}

async function digest(bytes) { return new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)); }
const hex = (bytes) => Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
function safeBoundary(text, offset) {
  if (offset <= 0 || offset >= text.length) return true;
  const previous = text.charCodeAt(offset - 1), next = text.charCodeAt(offset);
  return !(previous >= 0xd800 && previous <= 0xdbff && next >= 0xdc00 && next <= 0xdfff);
}
function validRange(text, range) {
  return integer(range.start_utf16) && integer(range.end_utf16) && range.start_utf16 <= range.end_utf16
    && range.end_utf16 <= text.length && safeBoundary(text, range.start_utf16) && safeBoundary(text, range.end_utf16);
}
function removeAcrosticRanges(text, start, end, ranges) {
  let cursor = start, value = '', removed = 0;
  for (const range of ranges) {
    if (range.end_utf16 <= start || range.start_utf16 >= end) continue;
    const left = Math.max(start, range.start_utf16), right = Math.min(end, range.end_utf16);
    value += text.slice(cursor, left); cursor = right; removed += right - left;
  }
  return { text: value + text.slice(cursor, end), removed };
}
function validateChapter(body, edition, book, metadata, lang, chapter) {
  requireValid(plainObject(body) && body.schema_version === 1 && body.lang === lang
    && body.edition_id === edition.edition_id && body.book_id === book.book_id && body.book_name === book.name
    && body.chapter === chapter && String(body.source_chapter_id) === String(metadata.source_chapter_id)
    && nonempty(body.text) && typeof body.html === 'string' && typeof body.pre_text === 'string' && typeof body.post_text === 'string'
    && plainObject(body.source) && typeof body.source.sqlite_sha256 === 'string'
    && body.source.sqlite_sha256.toLowerCase() === edition.source_hash.toLowerCase()
    && Array.isArray(body.verses) && body.verses.length === metadata.verse_row_count);
  const ranges = body.acrostic_ranges === undefined ? [] : body.acrostic_ranges;
  requireValid(Array.isArray(ranges));
  let end = 0;
  for (const range of ranges) {
    requireValid(plainObject(range) && validRange(body.text, range) && range.start_utf16 >= end
      && range.end_utf16 > range.start_utf16 && nonempty(range.text)
      && body.text.slice(range.start_utf16, range.end_utf16) === range.text);
    end = range.end_utf16;
  }
  let previousEnd = 0, previousVerse = -1;
  for (let i = 0; i < body.verses.length; i++) {
    const verse = body.verses[i];
    requireValid(plainObject(verse) && integer(verse.verse) && verse.verse > previousVerse
      && verse.index === i && nonempty(String(verse.verse_id ?? '')) && nonempty(verse.kind)
      && typeof verse.label === 'string' && typeof verse.text === 'string' && typeof verse.html === 'string'
      && verse.anchor_id === `b${book.book_id}-c${chapter}-v${verse.verse}`
      && validRange(body.text, verse) && verse.start_utf16 >= previousEnd
      && ['exact', 'whitespace', 'acrostic'].includes(verse.offset_match)
      && (verse.verse !== 0 || verse.kind === 'superscription'));
    const span = body.text.slice(verse.start_utf16, verse.end_utf16);
    if (verse.offset_match === 'exact') requireValid(span === verse.text);
    if (verse.offset_match === 'whitespace') requireValid(nonempty(withoutSpace(verse.text)) && withoutSpace(span) === withoutSpace(verse.text));
    if (verse.offset_match === 'acrostic') {
      const projection = removeAcrosticRanges(body.text, verse.start_utf16, verse.end_utf16, ranges);
      requireValid(projection.removed > 0 && nonempty(withoutSpace(verse.text)) && withoutSpace(projection.text) === withoutSpace(verse.text));
    }
    previousEnd = verse.end_utf16; previousVerse = verse.verse;
  }
  return body;
}

async function chapterObject(bucket, edition, book, metadata, lang, chapter) {
  const hash = edition.source_hash.slice(0, 16).toLowerCase();
  const prefix = edition.object_prefix;
  requireValid(prefix === `bible/v1/${lang}/${hash}` || prefix === `bible/v1/${lang}/${edition.edition_id}/${hash}`);
  const key = `${prefix}/${book.book_id}.jsonl`;
  requireValid(metadata.chapter_number === chapter && integer(metadata.verse_row_count, 1)
    && nonempty(String(metadata.source_chapter_id ?? ''))
    && metadata.object_key === key && SHA256.test(metadata.object_sha256)
    && integer(metadata.object_offset) && integer(metadata.object_bytes, 1)
    && Number.isSafeInteger(metadata.object_offset + metadata.object_bytes));
  let object, bytes;
  try { object = await bucket.get(key, { range: { offset: metadata.object_offset, length: metadata.object_bytes } }); }
  catch { throw new BibleError(503, 'R2_READ_FAILED', 'Bible chapter storage could not be read.'); }
  if (!object) throw new BibleError(502, 'R2_OBJECT_MISSING', 'The indexed Bible chapter object is unavailable.');
  // R2 object's size is the whole JSONL shard size, not this requested chapter.
  requireValid(object.key === key);
  try { bytes = new Uint8Array(await object.arrayBuffer()); }
  catch { throw new BibleError(503, 'R2_READ_FAILED', 'Bible chapter storage could not be read.'); }
  requireValid(bytes.byteLength === metadata.object_bytes && hex(await digest(bytes)) === metadata.object_sha256.toLowerCase());
  let body;
  try { body = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); }
  catch { throw invalidData(); }
  return validateChapter(body, edition, book, metadata, lang, chapter);
}

const STYLES = 'body{font:20px/1.8 system-ui,sans-serif;max-width:60rem;margin:2rem auto;padding:0 1rem;color:#17251c;background:#f8faf8}nav{display:flex;gap:1rem;flex-wrap:wrap}a{color:#145d35}h1{font-size:1.5rem}#chapter-text{white-space:pre-wrap;overflow-wrap:anywhere}.verse{scroll-margin-top:3rem}.target{background:#ffe998;outline:2px solid #ae7c00;border-radius:2px}aside{font-size:.85rem;color:#395746}';
const SCROLL = 'document.querySelector("[data-target=true]")?.scrollIntoView({block:"center"});';
let contentPolicy;
function htmlPolicy() {
  if (!contentPolicy) contentPolicy = Promise.all([STYLES, SCROLL].map(async (source) => {
    const bytes = await digest(new TextEncoder().encode(source));
    return `'sha256-${btoa(String.fromCharCode(...bytes))}'`;
  })).then(([style, script]) => `default-src 'none'; base-uri 'none'; object-src 'none'; frame-ancestors 'none'; form-action 'none'; style-src ${style}; script-src ${script}`);
  return contentPolicy;
}
function readUrl(lang, book, chapter, edition) {
  return `/bible/read?lang=${encodeURIComponent(lang)}&book=${book}&chapter=${chapter}&edition=${encodeURIComponent(edition)}`;
}
async function htmlReader(body, book, target) {
  let cursor = 0, article = '';
  for (const verse of body.verses) {
    article += escapeHtml(body.text.slice(cursor, verse.start_utf16));
    const marked = target?.verse === verse.verse;
    article += `<span id="${verse.anchor_id}" class="verse${marked ? ' target' : ''}"${marked ? ' data-target="true"' : ''}>${escapeHtml(body.text.slice(verse.start_utf16, verse.end_utf16))}</span>`;
    cursor = verse.end_utf16;
  }
  article += escapeHtml(body.text.slice(cursor));
  const label = `${body.book_name} ${body.chapter}`;
  const previous = body.chapter > 1 ? `<a href="${escapeHtml(readUrl(body.lang, body.book_id, body.chapter - 1, body.edition_id))}">上一章</a>` : '';
  const next = body.chapter < book.chapter_count ? `<a href="${escapeHtml(readUrl(body.lang, body.book_id, body.chapter + 1, body.edition_id))}">下一章</a>` : '';
  const targetNote = target ? `<aside>定位：第 ${target.verse} 节${target.kind === 'superscription' ? '（诗题）' : target.kind === 'omitted' ? '（原文缺省标记）' : ''}；仍显示完整章节。</aside>` : '';
  const html = `<!doctype html><html lang="${body.lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(label)}</title><style>${STYLES}</style></head><body><nav><a href="/bible/books?lang=${encodeURIComponent(body.lang)}&amp;edition=${encodeURIComponent(body.edition_id)}">书卷与章节</a>${previous}${next}</nav><h1>${escapeHtml(label)}</h1>${targetNote}<main id="chapter-text">${article}</main>${target ? `<script>${SCROLL}</script>` : ''}</body></html>`;
  return new Response(html, { headers: { ...COMMON_HEADERS, 'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': await htmlPolicy() } });
}

/** Returns null outside /bible/* so the daily API remains separately routed. */
export async function handleBibleRequest(request, env) {
  const url = new URL(request.url);
  if (!url.pathname.startsWith('/bible/')) return null;
  try {
    if (!ROUTES.has(url.pathname)) throw new BibleError(404, 'NOT_FOUND', 'Bible route not found.');
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: {
      ...COMMON_HEADERS, Allow: 'GET, OPTIONS', 'Access-Control-Allow-Methods': 'GET, OPTIONS',
    } });
    if (request.method !== 'GET') return json({ error: { code: 'METHOD_NOT_ALLOWED', message: 'Use GET.' } }, 405, { Allow: 'GET, OPTIONS' });
    const query = parameters(url), { lang } = query;
    const db = env?.BIBLE_DB;
    if (!db || typeof db.prepare !== 'function') throw new BibleError(503, 'D1_UNAVAILABLE', 'Bible metadata storage is unavailable.');
    if (url.pathname === '/bible/editions') {
      const rows = await all(db, SQL.editions, [lang, lang]);
      const editions = rows.map((row) => {
        requireValid(LANGUAGES.has(row.lang) && (!lang || row.lang === lang)
          && nonempty(row.edition_id) && EDITION_ID.test(row.edition_id) && nonempty(row.title)
          && typeof row.revision === 'string' && [0, 1].includes(row.is_default));
        return { lang: row.lang, edition_id: row.edition_id, title: row.title, revision: row.revision, is_default: row.is_default === 1 };
      });
      return json({ editions });
    }
    const edition = await first(db, SQL.edition, [lang, query.edition, query.edition]);
    if (!edition) throw new BibleError(404, 'NO_EDITION', 'No Bible edition is available for this language.');
    requireValid(edition.lang === lang && nonempty(edition.edition_id) && EDITION_ID.test(edition.edition_id)
      && (!query.edition || query.edition === edition.edition_id) && nonempty(edition.title)
      && typeof edition.revision === 'string' && SHA256.test(edition.source_hash) && integer(edition.book_count, 1));
    const editionInfo = { edition_id: edition.edition_id, title: edition.title, revision: edition.revision };
    if (url.pathname === '/bible/books' && !query.book) {
      const books = await all(db, SQL.books, [edition.edition_id]);
      requireValid(books.length === edition.book_count);
      let previous = 0;
      for (const book of books) { validateBook(book); requireValid(book.book_id > previous); previous = book.book_id; }
      return json({ lang, edition: editionInfo, books });
    }
    const book = await getBook(db, edition.edition_id, query.book);
    if (url.pathname === '/bible/books') {
      const chapters = await all(db, SQL.chapters, [edition.edition_id, book.book_id]);
      requireValid(chapters.length === book.chapter_count && chapters.every((chapter, index) =>
        chapter.chapter_number === index + 1 && integer(chapter.verse_row_count, 1)));
      return json({ lang, edition: editionInfo, book, chapters });
    }
    const metadata = await first(db, SQL.chapter, [edition.edition_id, book.book_id, query.chapter]);
    if (!metadata) throw new BibleError(404, 'NO_CHAPTER', 'This Bible chapter was not found.');
    if (!env?.BIBLE_BUCKET || typeof env.BIBLE_BUCKET.get !== 'function') throw new BibleError(503, 'R2_UNAVAILABLE', 'Bible chapter storage is unavailable.');
    const body = await chapterObject(env.BIBLE_BUCKET, edition, book, metadata, lang, query.chapter);
    let target = null;
    if (query.verse !== undefined) {
      const row = await first(db, SQL.verse, [edition.edition_id, book.book_id, query.chapter, query.verse]);
      const verse = body.verses.find((value) => value.verse === query.verse);
      if (!row && !verse) throw new BibleError(404, 'NO_VERSE', 'This verse number is not present in the source chapter.');
      requireValid(verse && row && row.verse_number === verse.verse && String(row.verse_id) === String(verse.verse_id)
        && row.kind === verse.kind && row.label === verse.label && row.verse_index === verse.index
        && row.anchor_id === verse.anchor_id && row.start_utf16 === verse.start_utf16
        && row.end_utf16 === verse.end_utf16 && row.offset_match === verse.offset_match);
      target = { verse: verse.verse, verse_id: verse.verse_id, kind: verse.kind, label: verse.label,
        index: verse.index, anchor_id: verse.anchor_id, start_utf16: verse.start_utf16,
        end_utf16: verse.end_utf16, offset_match: verse.offset_match };
    }
    if (url.pathname === '/bible/read') return await htmlReader(body, book, target);
    return json({ ...body, target });
  } catch (error) {
    if (error instanceof BibleError) return json({ error: { code: error.code, message: error.message } }, error.status);
    return json({ error: { code: 'BIBLE_READ_FAILED', message: 'Bible data could not be read.' } }, 503);
  }
}

export default { fetch: handleBibleRequest };
