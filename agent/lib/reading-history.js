import { validEditionId } from './bible-data-source.js';

// Deduplicates by (editionId, book_id, chapter), keeping most-recent reads first.

export const READING_HISTORY_KEY = 'rokid-daily-scripture.bible.reading-history';
export const MAX_HISTORY_ITEMS = 10;

const validBookId = (v) => Number.isSafeInteger(v) && v >= 1 && v <= 66;
const validChapter = (v) => Number.isSafeInteger(v) && v >= 1;
const validNonNeg = (v) => Number.isSafeInteger(v) && v >= 0;

function runtimeStore() {
  try { return typeof localStorage !== 'undefined' ? localStorage : null; }
  catch { return null; }
}

function sanitizeEntry(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  if (!validBookId(raw.book_id) || !validChapter(raw.chapter)) return null;
  const pageIndex = validNonNeg(raw.pageIndex) ? raw.pageIndex : 0;
  const offsetUtf16 = validNonNeg(raw.offsetUtf16) ? raw.offsetUtf16 : 0;
  const verse = validNonNeg(raw.verse) ? raw.verse : null;
  const lang = raw.lang === 'ja' || raw.lang === 'zh-CN' ? raw.lang : null;
  const columns = Number.isSafeInteger(raw.columns) && raw.columns >= 1 ? raw.columns : null;
  const lines = Number.isSafeInteger(raw.lines) && raw.lines >= 1 ? raw.lines : null;
  const updatedAt = Number.isSafeInteger(raw.updatedAt) && raw.updatedAt >= 0 ? raw.updatedAt : 0;
  if (raw.editionId != null && !validEditionId(raw.editionId)) return null;
  const editionId = raw.editionId ?? null;
  const editionTitle = typeof raw.editionTitle === 'string' ? raw.editionTitle.slice(0, 80) : '';
  return { editionId, editionTitle, book_id: raw.book_id, chapter: raw.chapter, pageIndex, offsetUtf16, verse, lang, columns, lines, updatedAt };
}

export function createReadingHistory({ preferenceStore, maxItems = MAX_HISTORY_ITEMS, now = () => Date.now() } = {}) {
  const limit = Number.isSafeInteger(maxItems) && maxItems >= 1 ? maxItems : MAX_HISTORY_ITEMS;
  let items = [];
  let store = preferenceStore === undefined ? runtimeStore() : preferenceStore;
  let persistence = 'session';

  try {
    if (!store || typeof store.getItem !== 'function' || typeof store.setItem !== 'function') store = null;
    if (store) {
      const raw = store.getItem(READING_HISTORY_KEY);
      persistence = 'device';
      if (typeof raw === 'string' && raw.length > 0 && raw.length <= 16384) {
        try {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed)) {
            const seen = new Set();
            // Sort before deduplication so an older copy cannot mask a later read.
            const entries = parsed.map(sanitizeEntry).filter(Boolean);
            entries.sort((a, b) => b.updatedAt - a.updatedAt);
            for (const clean of entries) {
              const key = `${clean.editionId ?? ''}:${clean.book_id}:${clean.chapter}`;
              if (seen.has(key)) continue;
              seen.add(key);
              items.push(clean);
              if (items.length >= limit) break;
            }
          }
        } catch {
          items = [];
        }
      }
    }
  } catch {
    store = null;
    persistence = 'session';
    items = [];
  }

  function persist() {
    if (!store) return;
    try { store.setItem(READING_HISTORY_KEY, JSON.stringify(items)); }
    catch { store = null; persistence = 'session'; }
  }

  return {
    persistence() { return persistence; },
    latest() { return items.length ? { ...items[0] } : null; },
    list() { return items.map((entry) => ({ ...entry })); },
    record(input) {
      const entry = sanitizeEntry({ ...input, updatedAt: Number.isSafeInteger(input?.updatedAt) ? input.updatedAt : now() });
      if (!entry) return false;
      items = [
        entry,
        ...items.filter((existing) => !(existing.book_id === entry.book_id && existing.chapter === entry.chapter
          && (existing.editionId === entry.editionId || (!existing.editionId && existing.lang === entry.lang)))),
      ].slice(0, limit);
      persist();
      return true;
    },
    clear() {
      items = [];
      persist();
    },
  };
}
