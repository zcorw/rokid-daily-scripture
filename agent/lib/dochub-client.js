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
 * Formats selected Bible verses into DocHub's source-agnostic entry payload.
 * Carries standard `blocks` (compatible with existing DocHub servers) plus optional
 * `fields` and `databaseSchema` for 1A/1B adaptive Database & blank-page auto-init.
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
  const rangeLabel = formatVerseRangeLabel(firstV, lastV);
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
 * Dependency-free, Rokid Ink-safe DocHub client talking through the Cloudflare Worker proxy.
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
  let inflightRefresh = null;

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

  async function parseError(res) {
    let code = 'HTTP_ERROR';
    let serverMsg = '';
    try {
      const body = await res.json();
      if (typeof body?.code === 'string') code = body.code;
      if (typeof body?.message === 'string') serverMsg = body.message;
    } catch { /* ignore non-JSON */ }

    if (code === 'DEVICE_REVOKED') {
      return new DocHubClientError('DEVICE_REVOKED', 'Notion 绑定已失效，请重新配对', res.status);
    }
    if (code === 'DOCHUB_NOT_CONFIGURED') {
      return new DocHubClientError(code, '云端尚未配置 DocHub 地址', res.status);
    }
    if (code === 'DOCHUB_UPSTREAM_FAILED') {
      return new DocHubClientError(code, 'Notion 中台暂不可达，请稍后重试', res.status);
    }
    if (code === 'INVALID_PROJECT_KEY') {
      return new DocHubClientError(code, 'DocHub 未注册本项目，请先在后台创建项目', res.status);
    }
    if (code === 'SLOT_NOT_FOUND') {
      return new DocHubClientError(code, 'DocHub 项目缺少默认槽位配置', res.status);
    }
    if (res.status === 401) {
      return new DocHubClientError(code || 'UNAUTHORIZED', 'Notion 授权已过期，请重新配对', 401);
    }
    return new DocHubClientError(code, serverMsg ? `中台请求失败：${serverMsg.slice(0, 60)}` : `中台请求失败 (${res.status})`, res.status);
  }

  async function rawRequest(path, { method = 'GET', auth = false, body, extraHeaders = {} } = {}) {
    if (!baseUrl) {
      throw new DocHubClientError('UNCONFIGURED', '未配置在线 API 地址，无法连接 DocHub');
    }
    const headers = { 'X-Project-Key': projectKey, ...extraHeaders };
    if (typeof body === 'string') headers['Content-Type'] = 'application/json';
    if (auth && binding?.accessToken) headers.Authorization = `Bearer ${binding.accessToken}`;
    return timedFetch(`${baseUrl}${path}`, { method, headers, body });
  }

  async function refreshTokens() {
    if (!binding?.refreshToken) {
      throw new DocHubClientError('MISSING_REFRESH_TOKEN', '请先绑定 Notion', 401);
    }
    if (!inflightRefresh) {
      const refreshToken = binding.refreshToken;
      inflightRefresh = (async () => {
        try {
          const res = await rawRequest('/v1/auth/refresh', {
            method: 'POST',
            auth: false,
            body: JSON.stringify({ refreshToken }),
          });
          if (!res.ok) {
            const err = await parseError(res);
            if (err.isDeviceRevoked || res.status === 401) saveBinding(null);
            throw err;
          }
          const data = await res.json();
          if (!data || typeof data.accessToken !== 'string' || typeof data.refreshToken !== 'string') {
            throw new DocHubClientError('INVALID_RESPONSE', '中台刷新凭据响应异常', res.status);
          }
          saveBinding({
            ...binding,
            accessToken: data.accessToken,
            refreshToken: data.refreshToken,
          });
          return binding;
        } finally {
          inflightRefresh = null;
        }
      })();
    }
    return inflightRefresh;
  }

  async function requestJson(path, options = {}) {
    let res = await rawRequest(path, options);
    if (res.status === 401 && options.auth && binding?.refreshToken) {
      const firstErr = await parseError(res);
      if (firstErr.isDeviceRevoked) {
        saveBinding(null);
        throw firstErr;
      }
      await refreshTokens();
      res = await rawRequest(path, options);
    }
    if (!res.ok) {
      const err = await parseError(res);
      if (err.isDeviceRevoked) saveBinding(null);
      throw err;
    }
    try {
      return await res.json();
    } catch {
      throw new DocHubClientError('INVALID_RESPONSE', '中台返回数据格式异常', res.status);
    }
  }

  return {
    isConfigured: () => Boolean(baseUrl),
    isBound: () => Boolean(binding && binding.accessToken && binding.refreshToken),
    getBinding: () => (binding ? { ...binding } : null),
    getPersistence: () => persistence,
    clearBinding: () => saveBinding(null),

    async startPairing(deviceName = 'Rokid Glasses') {
      const data = await requestJson('/v1/pairing/start', {
        method: 'POST',
        auth: false,
        body: JSON.stringify({ deviceName, slotKey }),
      });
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
      const data = await requestJson('/v1/pairing/poll', {
        method: 'POST',
        auth: false,
        body: JSON.stringify({ pollToken }),
      });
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
      if (!binding) throw new DocHubClientError('NOT_BOUND', '尚未绑定 Notion', 401);
      const data = await requestJson('/v1/device/me', { method: 'GET', auth: true });
      if (data && typeof data.targetTitle === 'string' && data.targetTitle !== binding.targetTitle) {
        saveBinding({ ...binding, targetTitle: data.targetTitle });
      }
      return data;
    },

    async appendBibleClip(input) {
      if (!binding) throw new DocHubClientError('NOT_BOUND', '请先绑定 Notion', 401);
      const idempotencyKey = input.idempotencyKey || createIdempotencyKey('bible');
      const payload = formatBibleClipEntry({
        ...input,
        slotKey,
        nowMs: now(),
        utcOffsetMinutes,
      });
      const result = await requestJson('/v1/entries', {
        method: 'POST',
        auth: true,
        extraHeaders: { 'Idempotency-Key': idempotencyKey },
        body: JSON.stringify(payload),
      });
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
