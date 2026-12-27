import { DocHubClient, DocHubError } from './dochub-sdk.js';

export const DOCHUB_BINDING_KEY = 'rokid-daily-scripture.dochub.binding';
export const DEFAULT_DOCHUB_PROJECT_KEY = 'rokid-daily-scripture';
export const DEFAULT_DOCHUB_SLOT_KEY = 'default';

export const BIBLE_CLIP_DATABASE_SCHEMA = Object.freeze({
  title: '圣经摘录',
  titleProperty: '出处',
  properties: Object.freeze([
    Object.freeze({ name: '经文原文', type: 'rich_text' }),
    Object.freeze({ name: '书卷', type: 'select' }),
    Object.freeze({ name: '译本', type: 'select' }),
    Object.freeze({ name: '摘录日期', type: 'date' }),
    Object.freeze({ name: '标签', type: 'multi_select' }),
  ]),
});

export class DocHubClientError extends Error {
  constructor(code, message, status = 0) {
    super(message);
    this.name = 'DocHubClientError';
    this.code = code;
    this.status = status;
  }

  get isDeviceRevoked() {
    return this.code === 'DEVICE_REVOKED';
  }
}

function normalizeProxyBaseUrl(config = {}) {
  const explicit = typeof config.dochubApiUrl === 'string' ? config.dochubApiUrl.trim() : '';
  if (explicit) {
    if (!/^https:\/\/[^\s/?#@]+(?:\/[^\s?#]*)?$/.test(explicit)) return '';
    return explicit.replace(/\/+$/, '');
  }
  const apiUrl = typeof config.apiUrl === 'string' ? config.apiUrl.trim() : '';
  if (!apiUrl || !/^https:\/\/[^\s/?#@]+(?:\/[^\s?#]*)?$/.test(apiUrl)) return '';
  const match = apiUrl.match(/^(https:\/\/[^/?#]+)/);
  return match ? `${match[1]}/dochub` : '';
}

function resolveStore(preferenceStore) {
  let store = preferenceStore;
  if (store === undefined) {
    try { store = typeof localStorage !== 'undefined' ? localStorage : null; } catch { store = null; }
  }
  if (!store || typeof store.getItem !== 'function' || typeof store.setItem !== 'function') return null;
  try { store.getItem(DOCHUB_BINDING_KEY); return store; } catch { return null; }
}

function validBinding(value) {
  return Boolean(
    value
    && typeof value === 'object'
    && typeof value.accessToken === 'string' && value.accessToken.length > 0
    && typeof value.refreshToken === 'string' && value.refreshToken.length > 0,
  );
}

function formatOffsetDate(nowMs, utcOffsetMinutes = 540) {
  const shifted = new Date(nowMs + utcOffsetMinutes * 60_000);
  const y = shifted.getUTCFullYear();
  const m = String(shifted.getUTCMonth() + 1).padStart(2, '0');
  const d = String(shifted.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function compactEditionTag(editionTitle, lang) {
  const raw = String(editionTitle || '').trim();
  if (!raw) return lang === 'ja' ? '日本語' : '中文';
  const paren = raw.match(/[（(]([^）)]+)[）)]/);
  const chosen = (paren ? paren[1] : raw).trim();
  return chosen.slice(0, 30) || (lang === 'ja' ? '日本語' : '中文');
}

export function formatVerseRangeLabel(startVerse, endVerse) {
  return endVerse > startVerse ? `${startVerse}–${endVerse}` : String(startVerse);
}

/**
 * Formats an arbitrary set/array of verse numbers into compact ranges,
 * e.g. [1, 2, 3, 5] -> "1–3, 5", [33, 34] -> "33–34", [7] -> "7".
 */
export function formatVerseSelectionLabel(verseNumbers = []) {
  const unique = [...new Set(verseNumbers.filter((n) => Number.isSafeInteger(n) && n >= 0))].sort((a, b) => a - b);
  if (!unique.length) return '';
  const runs = [];
  let start = unique[0];
  let end = unique[0];
  for (let i = 1; i < unique.length; i++) {
    if (unique[i] === end + 1) {
      end = unique[i];
    } else {
      runs.push(formatVerseRangeLabel(start, end));
      start = unique[i];
      end = unique[i];
    }
  }
  runs.push(formatVerseRangeLabel(start, end));
  return runs.join(', ');
}

/**
 * Formats selected Bible verses into DocHub's source-agnostic entry payload.
 * Carries standard `blocks` plus `fields` and `databaseSchema` for 1A/1B
 * adaptive Notion Database syncing and blank-page inline DB initialization.
 */
export function formatBibleClipEntry({
  bookName,
  chapter,
  startVerse,
  endVerse,
  verses,
  editionTitle = '',
  lang = 'zh-CN',
  slotKey = DEFAULT_DOCHUB_SLOT_KEY,
  nowMs = Date.now(),
  utcOffsetMinutes = 540,
}) {
  if (!bookName || !Number.isSafeInteger(chapter) || !Array.isArray(verses) || !verses.length) {
    throw new DocHubClientError('INVALID_CLIP', '缺少可摘录的经文内容');
  }
  const sorted = [...verses].sort((a, b) => a.verse - b.verse);
  const firstV = Number.isSafeInteger(startVerse) ? startVerse : sorted[0].verse;
  const lastV = Number.isSafeInteger(endVerse) ? endVerse : sorted[sorted.length - 1].verse;
  const selectionLabel = formatVerseSelectionLabel(sorted.map((item) => item.verse));
  const rangeLabel = selectionLabel || formatVerseRangeLabel(firstV, lastV);
  const editionDisplay = String(editionTitle || '').trim() || (lang === 'ja' ? '日本語' : '中文');
  const editionTag = compactEditionTag(editionTitle, lang);
  const quoteText = sorted
    .map((item) => (item.verse > 0 ? `[${item.verse}] ${item.text}` : item.text))
    .join('\n');
  const clipDate = formatOffsetDate(nowMs, utcOffsetMinutes);
  const occurredAt = new Date(nowMs).toISOString();
  const title = `${bookName} ${chapter}:${rangeLabel}`;
  const tags = ['圣经摘录', editionTag];

  return {
    title,
    occurredAt,
    tags,
    slotKey,
    blocks: [{ type: 'quote', text: quoteText }],
    fields: {
      书卷: bookName,
      译本: editionDisplay,
      经文原文: quoteText,
      摘录日期: clipDate,
      标签: tags,
    },
    databaseSchema: BIBLE_CLIP_DATABASE_SCHEMA,
  };
}

export function createIdempotencyKey(prefix = 'rds') {
  const rand = Math.random().toString(36).slice(2, 10);
  return `${prefix}-${Date.now().toString(36)}-${rand}`.slice(0, 120);
}

/**
 * Rokid Ink-safe wrapper around `@zcorw/dochub-sdk` (`./dochub-sdk.js`),
 * adding request timeout protection, localStorage binding persistence,
 * Chinese error mapping, and Bible verse entry formatting.
 */
export function createDocHubClient({
  config = {},
  fetchImpl,
  preferenceStore,
  setTimeoutFn = setTimeout,
  clearTimeoutFn = clearTimeout,
  now = () => Date.now(),
} = {}) {
  const baseUrl = normalizeProxyBaseUrl(config);
  const projectKey = (typeof config.dochubProjectKey === 'string' && config.dochubProjectKey.trim())
    ? config.dochubProjectKey.trim()
    : DEFAULT_DOCHUB_PROJECT_KEY;
  const slotKey = (typeof config.dochubSlotKey === 'string' && config.dochubSlotKey.trim())
    ? config.dochubSlotKey.trim()
    : DEFAULT_DOCHUB_SLOT_KEY;
  const timeoutMs = Number.isInteger(config.requestTimeoutMs) && config.requestTimeoutMs >= 1000
    ? config.requestTimeoutMs
    : 10000;
  const utcOffsetMinutes = Number.isInteger(config.utcOffsetMinutes) ? config.utcOffsetMinutes : 540;

  let store = resolveStore(preferenceStore);
  let persistence = store ? 'device' : 'session';
  let binding = null;
  let sdk = null;

  if (store) {
    try {
      const raw = store.getItem(DOCHUB_BINDING_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (validBinding(parsed)) {
          binding = {
            bindingId: String(parsed.bindingId || ''),
            accessToken: parsed.accessToken,
            refreshToken: parsed.refreshToken,
            targetTitle: String(parsed.targetTitle || ''),
          };
        }
      }
    } catch { /* Ignore corrupted local binding state. */ }
  }

  function saveBinding(next) {
    binding = next ? {
      bindingId: String(next.bindingId || ''),
      accessToken: String(next.accessToken || ''),
      refreshToken: String(next.refreshToken || ''),
      targetTitle: String(next.targetTitle || ''),
    } : null;
    if (sdk) {
      if (binding) sdk.setTokens(binding.accessToken, binding.refreshToken);
      else sdk.setTokens(undefined, undefined);
    }
    if (!store) return;
    try {
      if (binding) store.setItem(DOCHUB_BINDING_KEY, JSON.stringify(binding));
      else if (typeof store.removeItem === 'function') store.removeItem(DOCHUB_BINDING_KEY);
      else store.setItem(DOCHUB_BINDING_KEY, '');
    } catch {
      store = null;
      persistence = 'session';
    }
  }

  function getFetch() {
    const fn = fetchImpl || (typeof fetch === 'function' ? fetch : null);
    if (!fn) throw new DocHubClientError('UNAVAILABLE', '当前环境不支持网络请求');
    return fn;
  }

  async function timedFetch(url, options) {
    const fn = getFetch();
    const controller = typeof AbortController === 'function' ? new AbortController() : null;
    const init = controller ? { ...options, signal: controller.signal } : options;
    let timerId = null;
    try {
      const timeoutPromise = new Promise((_, reject) => {
        timerId = setTimeoutFn(() => {
          try { controller?.abort(); } catch { /* ignore */ }
          reject(new DocHubClientError('TIMEOUT', '连接 Notion 中台超时，请稍后重试', 408));
        }, timeoutMs);
      });
      return await Promise.race([fn(url, init), timeoutPromise]);
    } catch (error) {
      if (error instanceof DocHubClientError) throw error;
      throw new DocHubClientError('NETWORK', '无法连接 Notion 中台，请检查网络', 0);
    } finally {
      if (timerId !== null) clearTimeoutFn(timerId);
    }
  }

  if (baseUrl) {
    sdk = new DocHubClient({
      baseUrl,
      projectKey,
      accessToken: binding?.accessToken,
      refreshToken: binding?.refreshToken,
      fetchImpl: timedFetch,
      onTokensUpdated: (pair) => {
        if (pair && typeof pair.accessToken === 'string' && typeof pair.refreshToken === 'string') {
          saveBinding({
            ...(binding || {}),
            accessToken: pair.accessToken,
            refreshToken: pair.refreshToken,
          });
        }
      },
    });
  }

  function ensureConfigured() {
    if (!sdk) {
      throw new DocHubClientError('UNCONFIGURED', '未配置在线 API 地址，无法连接 DocHub');
    }
    return sdk;
  }

  function mapError(error, { auth = false } = {}) {
    if (error instanceof DocHubClientError) return error;
    if (error instanceof DocHubError) {
      const code = error.code || 'HTTP_ERROR';
      const status = error.status || 0;
      const serverMsg = error.message || '';
      if (error.isDeviceRevoked) {
        saveBinding(null);
        return new DocHubClientError('DEVICE_REVOKED', 'Notion 绑定已失效，请重新配对', status || 401);
      }
      if (code === 'DOCHUB_NOT_CONFIGURED') {
        return new DocHubClientError(code, '云端尚未配置 DocHub 地址', status);
      }
      if (code === 'DOCHUB_UPSTREAM_FAILED' || code === 'DOCHUB_UPSTREAM_REDIRECT') {
        return new DocHubClientError(code, 'Notion 中台暂不可达，请稍后重试', status);
      }
      if (code === 'INVALID_PROJECT_KEY') {
        return new DocHubClientError(code, 'DocHub 未注册本项目，请先在后台创建项目', status);
      }
      if (code === 'SLOT_NOT_FOUND') {
        return new DocHubClientError(code, 'DocHub 项目缺少默认槽位配置', status);
      }
      if (status === 401) {
        if (auth) saveBinding(null);
        return new DocHubClientError(code || 'UNAUTHORIZED', 'Notion 授权已过期，请重新配对', 401);
      }
      return new DocHubClientError(
        code,
        serverMsg ? `中台请求失败：${serverMsg.slice(0, 60)}` : `中台请求失败 (${status})`,
        status,
      );
    }
    if (error instanceof SyntaxError) {
      return new DocHubClientError('INVALID_RESPONSE', '中台返回数据格式异常', 0);
    }
    return new DocHubClientError('NETWORK', '无法连接 Notion 中台，请检查网络', 0);
  }

  return {
    isConfigured: () => Boolean(sdk),
    isBound: () => Boolean(binding && binding.accessToken && binding.refreshToken),
    getBinding: () => (binding ? { ...binding } : null),
    getPersistence: () => persistence,
    clearBinding: () => saveBinding(null),

    async startPairing(deviceName = 'Rokid Glasses') {
      const client = ensureConfigured();
      let data;
      try {
        data = await client.pairing.start({ deviceName, slotKey });
      } catch (error) {
        throw mapError(error);
      }
      if (!data || typeof data.shortCode !== 'string' || typeof data.pollToken !== 'string') {
        throw new DocHubClientError('INVALID_RESPONSE', '获取配对短码失败');
      }
      return {
        shortCode: data.shortCode,
        pollToken: data.pollToken,
        expiresInSeconds: Number(data.expiresInSeconds) || 600,
      };
    },

    async pollPairing(pollToken) {
      const client = ensureConfigured();
      let data;
      try {
        data = await client.pairing.poll(pollToken);
      } catch (error) {
        throw mapError(error);
      }
      if (data?.status === 'confirmed' && validBinding(data)) {
        saveBinding({
          bindingId: data.bindingId || '',
          accessToken: data.accessToken,
          refreshToken: data.refreshToken,
          targetTitle: data.targetTitle || 'Notion 文档',
        });
      }
      return data;
    },

    async getDeviceInfo() {
      const client = ensureConfigured();
      if (!binding) throw new DocHubClientError('NOT_BOUND', '尚未绑定 Notion', 401);
      let data;
      try {
        data = await client.device.me();
      } catch (error) {
        throw mapError(error, { auth: true });
      }
      if (data && typeof data.targetTitle === 'string' && data.targetTitle !== binding.targetTitle) {
        saveBinding({ ...binding, targetTitle: data.targetTitle });
      }
      return data;
    },

    async appendBibleClip(input) {
      const client = ensureConfigured();
      if (!binding) throw new DocHubClientError('NOT_BOUND', '请先绑定 Notion', 401);
      const idempotencyKey = input.idempotencyKey || createIdempotencyKey('bible');
      const payload = formatBibleClipEntry({
        ...input,
        slotKey,
        nowMs: now(),
        utcOffsetMinutes,
      });
      let result;
      try {
        result = await client.entries.append({
          ...payload,
          idempotencyKey,
        });
      } catch (error) {
        throw mapError(error, { auth: true });
      }
      return {
        entryId: result?.entryId || '',
        syncStatus: result?.syncStatus || 'queued',
        title: payload.title,
        targetTitle: binding?.targetTitle || '',
        idempotencyKey,
      };
    },
  };
}
