import { validateBibleChapter } from './bible-reader-model.js';

export class BibleDataError extends Error {
  constructor(code, message, status) { super(message); this.name = 'BibleDataError'; this.code = code; if (status !== undefined) this.status = status; }
}

const object = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const nonempty = (value) => typeof value === 'string' && value.length > 0;
const integer = (value, min = 0) => Number.isSafeInteger(value) && value >= min;
const validLanguage = (value) => value === 'ja' || value === 'zh-CN';
const failData = () => { throw new BibleDataError('INVALID_DATA', '返回的圣经数据格式或身份不一致'); };

// No global URL dependency: Ink hosts may expose fetch without a URL constructor.
function endpointBase(value) {
  if (typeof value !== 'string') throw new BibleDataError('CONFIG', '请先配置有效的 HTTPS 圣经服务');
  const match = /^https:\/\/([a-z0-9.-]+)(?::([0-9]{1,5}))?(\/[^\s?#]*)?$/i.exec(value);
  if (!match || match[1].split('.').some((label) => !/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/i.test(label))
    || (match[2] !== undefined && (Number(match[2]) < 1 || Number(match[2]) > 65535))) {
    throw new BibleDataError('CONFIG', '请先配置有效的 HTTPS 圣经服务');
  }
  return value.replace(/\/+$/, '');
}

function validateEdition(value) {
  return object(value) && nonempty(value.edition_id) && nonempty(value.title) && typeof value.revision === 'string';
}
function validateBook(value) {
  return object(value) && integer(value.book_id, 1) && value.book_id <= 66 && nonempty(value.name)
    && nonempty(value.section) && integer(value.chapter_count, 1) && integer(value.verse_row_count, 1);
}

function remember(map, key, value, limit) {
  map.delete(key);
  map.set(key, value);
  if (map.size > limit) map.delete(map.keys().next().value);
}

/** Transport-only client; fetch, cancellation and timers are injectable for host portability. */
export function createBibleDataSource({ config = {},
  fetchImpl = typeof fetch === 'function' ? fetch : undefined,
  AbortControllerImpl = typeof AbortController === 'function' ? AbortController : undefined,
  setTimeoutFn = typeof setTimeout === 'function' ? setTimeout : undefined,
  clearTimeoutFn = typeof clearTimeout === 'function' ? clearTimeout : undefined,
  bilingualPrefetch = false, maxChapterCacheEntries = 32,
} = {}) {
  const booksCache = new Map();
  const booksInFlight = new Map();
  const chapterCache = new Map();
  const chapterInFlight = new Map();

  async function get(path, query, defaultMissingCode) {
    // Optional Bible browsing must not prevent an older daily-only package from opening.
    const base = endpointBase(config.apiUrl);
    const timeoutMs = config.requestTimeoutMs === undefined ? 10000 : config.requestTimeoutMs;
    if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) throw new BibleDataError('CONFIG', '圣经服务超时设置无效');
    if (typeof fetchImpl !== 'function') throw new BibleDataError('NETWORK', '当前环境无法连接圣经服务');
    if (typeof setTimeoutFn !== 'function' || typeof clearTimeoutFn !== 'function') throw new BibleDataError('NETWORK', '当前环境无法设置连接超时');
    const parameters = Object.entries(query).map(([key, value]) => `${key}=${encodeURIComponent(value)}`).join('&');
    let timer, abort;
    try { if (typeof AbortControllerImpl === 'function') abort = new AbortControllerImpl(); } catch { /* Timeout still works without native abort. */ }
    try {
      const deadline = new Promise((_, reject) => {
        timer = setTimeoutFn(() => {
          reject(new BibleDataError('TIMEOUT', '连接圣经服务超时，请重试'));
          try { if (abort) abort.abort(); } catch { /* A host abort failure cannot replace the timeout. */ }
        }, timeoutMs);
      });
      return await Promise.race([deadline, (async () => {
        const response = await fetchImpl(`${base}${path}?${parameters}`, abort ? { signal: abort.signal } : {});
        if (!response || !Number.isInteger(response.status) || typeof response.json !== 'function') failData();
        if (response.status < 200 || response.status >= 300) {
          let code;
          try { code = (await response.json())?.error?.code; } catch { /* HTTP status still supplies a safe error. */ }
          if (response.status === 404) {
            const known = ['NO_EDITION', 'NO_BOOK', 'NO_CHAPTER', 'NO_VERSE'];
            const result = known.includes(code) ? code : defaultMissingCode;
            throw new BibleDataError(result, result === 'NO_BOOK' ? '没有找到这卷圣经' : result === 'NO_CHAPTER' ? '没有找到这一章' : result === 'NO_VERSE' ? '原始章节中没有这个经节' : '没有所选语言的圣经版本', 404);
          }
          if (response.status === 400) throw new BibleDataError(['INVALID_LANGUAGE', 'INVALID_BOOK', 'INVALID_CHAPTER', 'INVALID_VERSE'].includes(code) ? code : 'INVALID_REQUEST', '圣经服务拒绝了请求参数', 400);
          if (response.status === 502) throw new BibleDataError('INVALID_DATA', '圣经服务的数据校验失败', 502);
          throw new BibleDataError('SERVICE', '圣经服务暂时不可用，请重试', response.status);
        }
        try { return await response.json(); }
        catch { throw new BibleDataError('INVALID_DATA', '返回的圣经数据格式无效'); }
      })()]);
    } catch (error) {
      if (error instanceof BibleDataError) throw error;
      throw new BibleDataError('NETWORK', '连接失败，请检查网络后重试');
    } finally { if (timer !== undefined) clearTimeoutFn(timer); }
  }

  async function fetchBooks(lang) {
    const result = await get('/bible/books', { lang }, 'NO_EDITION');
    if (!object(result) || result.lang !== lang || !validateEdition(result.edition)
      || !Array.isArray(result.books) || !result.books.length) failData();
    let previous = 0;
    for (const book of result.books) {
      if (!validateBook(book) || book.book_id <= previous) failData();
      previous = book.book_id;
    }
    return result;
  }

  function loadBooksCached(lang) {
    if (booksCache.has(lang)) return Promise.resolve(booksCache.get(lang));
    if (booksInFlight.has(lang)) return booksInFlight.get(lang);
    const pending = fetchBooks(lang).then((result) => {
      booksCache.set(lang, result);
      return result;
    }).finally(() => {
      if (booksInFlight.get(lang) === pending) booksInFlight.delete(lang);
    });
    booksInFlight.set(lang, pending);
    return pending;
  }

  async function fetchChapter(bookId, chapter, lang) {
    const result = await get('/bible/chapter', { book: bookId, chapter, lang }, 'NO_CHAPTER');
    if (!object(result) || result.lang !== lang || result.book_id !== bookId || result.chapter !== chapter
      || !nonempty(result.edition_id) || !nonempty(result.book_name) || !integer(result.source_chapter_id, 1)
      || typeof result.html !== 'string' || typeof result.pre_text !== 'string' || typeof result.post_text !== 'string'
      || !object(result.source) || !/^[a-f0-9]{64}$/i.test(result.source.sqlite_sha256)) failData();
    try { validateBibleChapter(result); } catch { failData(); }
    for (const verse of result.verses) if (typeof verse.html !== 'string') failData();
    if (result.target !== undefined && result.target !== null) {
      const verse = result.verses.find((value) => value.verse === result.target?.verse);
      if (!verse || !object(result.target)) failData();
      for (const key of ['verse_id', 'kind', 'label', 'index', 'anchor_id', 'start_utf16', 'end_utf16', 'offset_match']) {
        if (result.target[key] !== verse[key]) failData();
      }
    }
    return result;
  }

  function loadChapterCached(bookId, chapter, lang) {
    const key = `${bookId}:${chapter}:${lang}`;
    if (chapterCache.has(key)) {
      const hit = chapterCache.get(key);
      remember(chapterCache, key, hit, maxChapterCacheEntries);
      return Promise.resolve(hit);
    }
    if (chapterInFlight.has(key)) return chapterInFlight.get(key);
    const pending = fetchChapter(bookId, chapter, lang).then((result) => {
      remember(chapterCache, key, result, maxChapterCacheEntries);
      return result;
    }).finally(() => {
      if (chapterInFlight.get(key) === pending) chapterInFlight.delete(key);
    });
    chapterInFlight.set(key, pending);
    return pending;
  }

  return {
    async readBooks(lang) {
      if (!validLanguage(lang)) throw new BibleDataError('INVALID_LANGUAGE', '仅支持中文或日文圣经');
      if (!bilingualPrefetch) return fetchBooks(lang);
      const sibling = lang === 'ja' ? 'zh-CN' : 'ja';
      if (!booksCache.has(sibling) && !booksInFlight.has(sibling)) {
        loadBooksCached(sibling).catch(() => {});
      }
      return loadBooksCached(lang);
    },
    async readChapter(bookId, chapter, lang) {
      if (!validLanguage(lang)) throw new BibleDataError('INVALID_LANGUAGE', '仅支持中文或日文圣经');
      if (!integer(bookId, 1) || bookId > 66) throw new BibleDataError('INVALID_BOOK', '书卷编号必须为 1–66 的整数');
      if (!integer(chapter, 1)) throw new BibleDataError('INVALID_CHAPTER', '章编号必须为正整数');
      if (!bilingualPrefetch) return fetchChapter(bookId, chapter, lang);
      const sibling = lang === 'ja' ? 'zh-CN' : 'ja';
      const siblingKey = `${bookId}:${chapter}:${sibling}`;
      if (!chapterCache.has(siblingKey) && !chapterInFlight.has(siblingKey)) {
        loadChapterCached(bookId, chapter, sibling).catch(() => {});
      }
      return loadChapterCached(bookId, chapter, lang);
    },
  };
}
