import { isIsoDate } from './reader-model.js';

export class ReaderError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

export function isSupportedLanguage(value) { return value === 'ja' || value === 'zh-CN'; }
export function languageLabel(value) { return value === 'zh-CN' ? '中文' : '日文'; }

function localizedRecord(value, date, lang, legacyFlat = false) {
  if (!value || value.date !== date) throw new ReaderError('INVALID_DATA', '返回的日期不一致');
  let record = value;
  if (value.schema_version === 2) {
    if (!value.locales || typeof value.locales !== 'object' || Array.isArray(value.locales)) {
      throw new ReaderError('INVALID_DATA', '返回的数据格式无效');
    }
    if (!Object.prototype.hasOwnProperty.call(value.locales, lang)) throw new ReaderError('NO_LANGUAGE', '这一天没有所选语言的数据');
    record = value.locales[lang];
  } else if (legacyFlat && value.schema_version === 1 && isSupportedLanguage(value.language) && value.language !== lang) {
    throw new ReaderError('NO_LANGUAGE', '这一天没有所选语言的数据');
  }
  if (record?.schema_version !== 1 || record.date !== date || record.language !== lang) {
    throw new ReaderError('INVALID_DATA', '返回的日期或语言不一致');
  }
  return record;
}

function remember(map, key, value, limit) {
  map.delete(key);
  map.set(key, value);
  if (map.size > limit) map.delete(map.keys().next().value);
}

/** Data transport only. No UI or Page/Widget lifecycle dependencies. */
export function createDataSource({ config, records = {}, fetchImpl = typeof fetch === 'function' ? fetch : undefined,
  bilingualPrefetch = false, maxCacheEntries = 32 }) {
  if (!['bundled', 'api'].includes(config.mode)) throw new ReaderError('CONFIG', '数据来源配置无效');
  let endpoint;
  if (config.mode === 'api') {
    try {
      endpoint = new URL(config.apiUrl);
      if (endpoint.protocol !== 'https:' || !endpoint.hostname || endpoint.username || endpoint.password) throw new Error();
      endpoint.hash = '';
    } catch { throw new ReaderError('CONFIG', '请先配置有效的 HTTPS 数据服务'); }
  }
  const cache = new Map();
  const inFlight = new Map();

  async function fetchRecord(date, lang) {
    if (typeof fetchImpl !== 'function') throw new ReaderError('NETWORK', '当前环境无法连接数据服务');
    const url = new URL(endpoint.href);
    url.searchParams.set('date', date);
    url.searchParams.set('lang', lang);
    let timer;
    let abort;
    try {
      if (typeof AbortController === 'function') abort = new AbortController();
      const timeout = new Promise((_, reject) => {
        timer = setTimeout(() => {
          if (abort) abort.abort();
          reject(new ReaderError('TIMEOUT', '连接超时，请重试'));
        }, config.requestTimeoutMs || 10000);
      });
      return await Promise.race([timeout, (async () => {
        const response = await fetchImpl(url.href, abort ? { signal: abort.signal } : {});
        if (response.status === 404) {
          let details;
          try { details = await response.json(); } catch { /* Legacy APIs may omit JSON error bodies. */ }
          if (details?.error?.code === 'NO_LANGUAGE') throw new ReaderError('NO_LANGUAGE', '这一天没有所选语言的数据');
          throw new ReaderError('NO_DATA', '这一天没有经文数据');
        }
        if (response.status === 400) throw new ReaderError('INVALID_DATE', '数据服务拒绝了这个日期');
        if (!response.ok) throw new ReaderError('SERVICE', '数据服务暂时不可用，请重试');
        let record;
        try { record = await response.json(); }
        catch { throw new ReaderError('INVALID_DATA', '返回的数据格式无效'); }
        return localizedRecord(record, date, lang);
      })()]);
    } catch (error) {
      if (error instanceof ReaderError) throw error;
      throw new ReaderError('NETWORK', '连接失败，请检查手机或眼镜网络');
    } finally {
      clearTimeout(timer);
    }
  }

  function loadCached(date, lang) {
    const key = `${date}|${lang}`;
    if (cache.has(key)) {
      const hit = cache.get(key);
      remember(cache, key, hit, maxCacheEntries);
      return Promise.resolve(hit);
    }
    if (inFlight.has(key)) return inFlight.get(key);
    const pending = fetchRecord(date, lang).then((record) => {
      remember(cache, key, record, maxCacheEntries);
      return record;
    }).finally(() => {
      if (inFlight.get(key) === pending) inFlight.delete(key);
    });
    inFlight.set(key, pending);
    return pending;
  }

  return async function readRecord(date, lang = 'ja') {
    if (!isIsoDate(date)) throw new ReaderError('INVALID_DATE', '日期格式应为 YYYY-MM-DD');
    if (!isSupportedLanguage(lang)) throw new ReaderError('INVALID_LANGUAGE', '仅支持日文或简体中文');
    if (config.mode === 'bundled') {
      if (!Object.prototype.hasOwnProperty.call(records, date)) throw new ReaderError('NO_DATA', '这一天没有经文数据');
      return localizedRecord(records[date], date, lang, true);
    }
    if (!bilingualPrefetch) return fetchRecord(date, lang);
    const sibling = lang === 'ja' ? 'zh-CN' : 'ja';
    const siblingKey = `${date}|${sibling}`;
    if (!cache.has(siblingKey) && !inFlight.has(siblingKey)) {
      loadCached(date, sibling).catch(() => {});
    }
    return loadCached(date, lang);
  };
}
