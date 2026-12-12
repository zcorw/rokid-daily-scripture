// Persisted user viewport height and vertical position settings.
// Keeps the reading box within the host viewport bounds on every screen size.

export const VIEWPORT_STORAGE_KEY = 'rokid-daily-scripture.viewport';
export const HEADER_AND_PADDING = 64;
export const LINE_HEIGHT = 28;
export const MIN_VIEWPORT_LINES = 3;
export const MIN_VIEWPORT_HEIGHT = HEADER_AND_PADDING + MIN_VIEWPORT_LINES * LINE_HEIGHT; // 148px
export const HEIGHT_STEP = LINE_HEIGHT; // 28px (1 reading line per step)
export const TOP_STEP = 20;

function runtimeStore() {
  try { return typeof localStorage !== 'undefined' ? localStorage : null; }
  catch { return null; }
}

function validHeight(value) {
  return value === null || (Number.isSafeInteger(value) && value >= MIN_VIEWPORT_HEIGHT && value <= 4096);
}

function validTop(value) {
  return Number.isSafeInteger(value) && value >= 0 && value <= 4096;
}

/** Resolve safe effective viewport box { height, top, maxTop, minHeight, hostHeight }. */
export function resolveViewportBox(hostHeight, pref = { height: null, top: 0 }) {
  const safeHost = Number.isFinite(hostHeight) && hostHeight > 0 ? Math.floor(hostHeight) : 352;
  const minHeight = Math.min(safeHost, MIN_VIEWPORT_HEIGHT);
  const rawHeight = pref && pref.height !== null && pref.height !== undefined ? Math.floor(pref.height) : safeHost;
  const height = Math.max(minHeight, Math.min(safeHost, Number.isFinite(rawHeight) ? rawHeight : safeHost));
  const maxTop = Math.max(0, safeHost - height);
  const rawTop = pref && Number.isFinite(pref.top) ? Math.floor(pref.top) : 0;
  const top = Math.max(0, Math.min(maxTop, rawTop));
  return { height, top, maxTop, minHeight, hostHeight: safeHost };
}

export function createViewportSettings({ preferenceStore } = {}) {
  let state = { height: null, top: 0 };
  let store = preferenceStore === undefined ? runtimeStore() : preferenceStore;
  let persistence = 'session';
  try {
    if (!store || typeof store.getItem !== 'function' || typeof store.setItem !== 'function') store = null;
    if (store) {
      const raw = store.getItem(VIEWPORT_STORAGE_KEY);
      persistence = 'device';
      if (typeof raw === 'string' && raw.length > 0 && raw.length <= 256) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)
          && validHeight(parsed.height) && validTop(parsed.top)) {
          state = { height: parsed.height, top: parsed.height === null ? 0 : parsed.top };
        }
      }
    }
  } catch {
    store = null;
    persistence = 'session';
  }

  function save(next, hostHeight) {
    if (!next || typeof next !== 'object') return false;
    const box = resolveViewportBox(hostHeight, next);
    const storedHeight = box.height >= box.hostHeight ? null : box.height;
    const storedTop = storedHeight === null ? 0 : box.top;
    state = { height: storedHeight, top: storedTop };
    if (store) {
      try { store.setItem(VIEWPORT_STORAGE_KEY, JSON.stringify(state)); }
      catch { store = null; persistence = 'session'; }
    }
    return true;
  }

  return {
    get() { return { ...state }; },
    persistence() { return persistence; },
    resolve(hostHeight) { return resolveViewportBox(hostHeight, state); },
    save,
  };
}
