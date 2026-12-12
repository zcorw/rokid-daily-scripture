export const RECENT_BOOK_KEY = 'rokid-daily-scripture.bible.recent-book';

const validBookId = (value) => Number.isSafeInteger(value) && value >= 1 && value <= 66;

function runtimeStore() {
  try { return typeof localStorage !== 'undefined' ? localStorage : null; }
  catch { return null; }
}

/** Remember only successful chapter reads; callers decide when a read is successful. */
export function createRecentBook({ preferenceStore } = {}) {
  let recent = null;
  let store = preferenceStore === undefined ? runtimeStore() : preferenceStore;
  try {
    if (!store || typeof store.getItem !== 'function' || typeof store.setItem !== 'function') store = null;
    if (store) {
      const saved = store.getItem(RECENT_BOOK_KEY);
      if (typeof saved === 'string' && /^(?:[1-9]|[1-5][0-9]|6[0-6])$/.test(saved)) recent = Number(saved);
    }
  } catch { store = null; }

  return {
    get() { return recent; },
    remember(bookId) {
      if (!validBookId(bookId)) return false;
      recent = bookId;
      if (store) {
        try { store.setItem(RECENT_BOOK_KEY, String(bookId)); }
        catch { store = null; }
      }
      return true;
    },
    /** Input is the canonical catalog; retain its order and original object identities. */
    order(books) {
      if (!Array.isArray(books)) return [];
      const result = [], seen = new Set();
      for (const book of books) {
        const id = book?.book_id;
        if (!validBookId(id) || seen.has(id)) continue;
        seen.add(id); result.push(book);
      }
      const index = recent === null ? -1 : result.findIndex((book) => book.book_id === recent);
      if (index > 0) result.unshift(result.splice(index, 1)[0]);
      return result;
    },
  };
}
