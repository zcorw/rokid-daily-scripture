import test from 'node:test';
import assert from 'node:assert/strict';
import { createRecentBook, RECENT_BOOK_KEY } from '../agent/lib/recent-book.js';

// Self-authored names only; stable numeric IDs represent cross-language book identity.
const catalog = () => [1, 2, 3, 19, 66].map((book_id) => ({ book_id, name: `自作书卷 ${book_id}` }));
function memoryStore(initial = {}) {
  const values = new Map(Object.entries(initial));
  return { values, getItem(key) { return values.get(key) ?? null; }, setItem(key, value) { values.set(key, value); } };
}

test('no remembered book returns a fresh catalog array in original canonical order', () => {
  const books = catalog();
  const recent = createRecentBook({ preferenceStore: null });
  const result = recent.order(books);
  assert.equal(recent.get(), null);
  assert.deepEqual(result, books);
  assert.notEqual(result, books);
  for (let index = 0; index < books.length; index++) assert.equal(result[index], books[index]);
});

test('only explicit remember updates the preference and a new instance restores it', () => {
  const store = memoryStore({ 'rokid-daily-scripture.language': 'ja' });
  const recent = createRecentBook({ preferenceStore: store });
  recent.order(catalog());
  assert.equal(store.values.has(RECENT_BOOK_KEY), false, 'browsing or sorting alone cannot record a read');
  assert.equal(recent.remember(19), true);
  assert.equal(store.values.get(RECENT_BOOK_KEY), '19');
  assert.equal(store.values.get('rokid-daily-scripture.language'), 'ja');
  assert.equal(createRecentBook({ preferenceStore: store }).get(), 19);
});

test('recent book moves once to the front without mutating objects or the cached catalog', () => {
  const books = catalog(); books.forEach(Object.freeze); Object.freeze(books);
  const recent = createRecentBook({ preferenceStore: null }); recent.remember(19);
  const result = recent.order(books);
  assert.deepEqual(result.map((book) => book.book_id), [19, 1, 2, 3, 66]);
  assert.deepEqual(books.map((book) => book.book_id), [1, 2, 3, 19, 66]);
  assert.equal(result[0], books[3]);
  assert.equal(result.length, books.length);
  assert.deepEqual(recent.order(books), result);
  recent.remember(3);
  assert.deepEqual(recent.order(books).map((book) => book.book_id), [3, 1, 2, 19, 66]);
});

test('book identity remains stable across Chinese and Japanese catalogs', () => {
  const recent = createRecentBook({ preferenceStore: null }); recent.remember(19);
  const chinese = catalog(), japanese = catalog().map((book) => ({ ...book, name: `自作の巻 ${book.book_id}` }));
  assert.equal(recent.order(chinese)[0], chinese[3]);
  assert.equal(recent.order(japanese)[0], japanese[3]);
  assert.equal(recent.get(), 19);
});

test('invalid remembered IDs cannot replace a valid preference or cause writes', () => {
  const store = memoryStore(); const recent = createRecentBook({ preferenceStore: store }); recent.remember(1);
  for (const value of [0, 67, -1, 1.5, NaN, Infinity, '19', null, undefined, {}, []]) {
    assert.equal(recent.remember(value), false);
    assert.equal(recent.get(), 1);
    assert.equal(store.values.get(RECENT_BOOK_KEY), '1');
  }
});

test('corrupted stored values are ignored instead of being converted to book IDs', () => {
  for (const value of ['', '0', '67', '-1', '1.5', '019', ' 19 ', 'null', '{"book_id":19}', 19, {}]) {
    const recent = createRecentBook({ preferenceStore: { getItem() { return value; }, setItem() { throw new Error('no write expected'); } } });
    assert.equal(recent.get(), null);
    assert.deepEqual(recent.order(catalog()).map((book) => book.book_id), [1, 2, 3, 19, 66]);
  }
});

test('storage read, write and capability failures fall back safely to session memory', () => {
  const readFailure = createRecentBook({ preferenceStore: { getItem() { throw new Error('unavailable'); }, setItem() { throw new Error('must not retry'); } } });
  assert.equal(readFailure.get(), null);
  assert.equal(readFailure.remember(66), true); assert.equal(readFailure.get(), 66);
  let writes = 0;
  const writeFailure = createRecentBook({ preferenceStore: { getItem() { return '1'; }, setItem() { writes++; throw new Error('quota'); } } });
  writeFailure.remember(19); writeFailure.remember(3);
  assert.equal(writeFailure.get(), 3); assert.equal(writes, 1);
  const inaccessible = Object.defineProperty({}, 'getItem', { get() { throw new Error('denied getter'); } });
  const capabilityFailure = createRecentBook({ preferenceStore: inaccessible });
  assert.equal(capabilityFailure.remember(19), true); assert.equal(capabilityFailure.get(), 19);
});

test('sorting does not invent absent books, repeat an existing entry or reuse a different object', () => {
  const books = catalog(); const recent = createRecentBook({ preferenceStore: null }); recent.remember(19);
  const duplicate = [...books, { book_id: 19, name: '自作重复项' }];
  const result = recent.order(duplicate);
  assert.equal(result.filter((book) => book.book_id === 19).length, 1);
  assert.equal(result[0], books[3]);
  recent.remember(50);
  assert.deepEqual(recent.order(books), books);
  assert.deepEqual(recent.order([]), []);
});

test('lexical runtime localStorage is optional and restored preferences use the independent key', () => {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  try {
    const store = memoryStore({ [RECENT_BOOK_KEY]: '66' });
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: store });
    assert.equal(createRecentBook().get(), 66);
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, get() { throw new Error('host storage unavailable'); } });
    const session = createRecentBook(); session.remember(19); assert.equal(session.get(), 19);
  } finally {
    if (descriptor) Object.defineProperty(globalThis, 'localStorage', descriptor);
    else delete globalThis.localStorage;
  }
});
