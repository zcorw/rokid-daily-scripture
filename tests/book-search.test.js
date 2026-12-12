import test from 'node:test';
import assert from 'node:assert/strict';
import { searchBooks } from '../agent/lib/book-search.js';

// Catalog labels only; no Bible passage text is included in these test fixtures.
const names = [
  [1, '创世记', '創世記'], [2, '出埃及记', '出エジプト記'], [9, '撒母耳记上', 'サムエル記第一'], [10, '撒母耳记下', 'サムエル記第二'],
  [18, '约伯记', 'ヨブ記'], [19, '诗篇', '詩編'], [20, '箴言', '格言の書'], [23, '以赛亚书', 'イザヤ書'],
  [29, '约珥书', 'ヨエル書'], [32, '约拿书', 'ヨナ書'], [40, '马太福音', 'マタイによる福音書'],
  [41, '马可福音', 'マルコによる福音書'], [42, '路加福音', 'ルカによる福音書'], [43, '约翰福音', 'ヨハネによる福音書'],
  [45, '罗马书', 'ローマのクリスチャンへの手紙'], [46, '哥林多前书', 'コリントのクリスチャンへの第一の手紙'],
  [47, '哥林多后书', 'コリントのクリスチャンへの第二の手紙'], [50, '腓立比书', 'フィリピのクリスチャンへの手紙'],
  [51, '歌罗西书', 'コロサイのクリスチャンへの手紙'], [52, '帖撒罗尼迦前书', 'テサロニケのクリスチャンへの第一の手紙'],
  [53, '帖撒罗尼迦后书', 'テサロニケのクリスチャンへの第二の手紙'], [54, '提摩太前书', 'テモテへの第一の手紙'],
  [55, '提摩太后书', 'テモテへの第二の手紙'], [60, '彼得前书', 'ペテロの第一の手紙'], [61, '彼得后书', 'ペテロの第二の手紙'],
  [62, '约翰一书', 'ヨハネの第一の手紙'], [63, '约翰二书', 'ヨハネの第二の手紙'], [64, '约翰三书', 'ヨハネの第三の手紙'],
  [66, '启示录', 'ヨハネへの啓示'],
];
const catalogs = {
  'zh-CN': names.map(([book_id, name]) => ({ book_id, name })),
  ja: names.map(([book_id, _chinese, name]) => ({ book_id, name })),
};
const ids = (query, source = catalogs) => searchBooks(query, source).map((item) => item.book_id);

test('NFKC, punctuation, spaces, traditional names and spoken wrappers find real catalog books', () => {
  assert.deepEqual(ids('请帮我打开《创 世 记》！'), [1]);
  assert.deepEqual(ids('我想看【約 翰 福 音】'), [43]);
  assert.deepEqual(ids('给我打开馬太福音吧'), [40]);
  assert.deepEqual(ids('打开圣经的诗篇'), [19]);
  assert.deepEqual(ids('我想看罗马书这本书'), [45]);
  assert.deepEqual(ids('我想閱讀約翰福音'), [43]);
});

test('common Chinese and Japanese short names match across both source languages', () => {
  for (const [query, expected] of [['マタイ', 40], ['マタイを開いて', 40], ['路加福音', 42], ['林前', 46],
    ['林後', 47], ['诗编', 19], ['詩編', 19], ['真言', 20], ['菲利比', 50], ['出埃及', 2]]) assert.deepEqual(ids(query), [expected], query);
});

test('ambiguous John and Timothy names remain multiple explicit candidates', () => {
  for (const query of ['约翰', '約翰', '约汗', 'ヨハネ', 'よはね']) assert.deepEqual(ids(query), [43, 62, 63, 64], query);
  assert.deepEqual(ids('提摩太'), [54, 55]);
  assert.deepEqual(ids('提摸太'), [54, 55]);
  assert.deepEqual(ids('テモテ'), [54, 55]);
  assert.deepEqual(ids('哥林多'), [46, 47]);
  assert.deepEqual(ids('ヨハネの手紙'), [62, 63, 64]);
  assert.deepEqual(ids('テモテへの手紙'), [54, 55]);
});

test('explicit first, second and third book markers never cross volumes', () => {
  for (const [query, expected] of [['提摩太第二书', 55], ['第一提摩太', 54], ['２ 提 摩 太', 55],
    ['提摩太前书', 54], ['ヨハネ第二の手紙', 63], ['约翰三书', 64], ['彼得第一', 60],
    ['サムエル記第二', 10], ['哥林多后书', 47], ['约翰1书', 62], ['1约翰书', 62], ['二约翰书', 63]]) assert.deepEqual(ids(query), [expected], query);
  assert.deepEqual(ids('约翰第一第二'), []);
  assert.deepEqual(ids('约翰一二'), []);
  assert.deepEqual(ids('12约翰'), []);
  assert.deepEqual(ids('提摩太第四书'), []);
});

test('a spoken chapter suffix is not confused with a numbered epistle', () => {
  assert.deepEqual(ids('我想看约翰福音第一章'), [43]);
  assert.deepEqual(ids('马太福音３章'), [40]);
  assert.deepEqual(ids('提摩太第二章'), [54, 55]);
});

test('conservative typo and partial matching supports useful long names without broad one-character guesses', () => {
  for (const [query, expected] of [['创世纪', 1], ['以赛雅书', 23], ['歌罗希书', 51], ['马大福音', 40]]) {
    assert(ids(query).includes(expected), query);
  }
  assert.deepEqual(ids('帖撒罗尼'), [52, 53]);
  for (const [query, expected] of [['约伯', 18], ['约珥', 29], ['约拿', 32]]) assert.deepEqual(ids(query), [expected]);
  for (const query of ['约', '提', '罗', '福音']) assert.deepEqual(ids(query), []);
});

test('empty, garbage, unrelated and conversational mentions do not produce navigation candidates', () => {
  for (const query of ['', '　', null, undefined, false, 19, {}, [], '嗯嗯嗯', '天气', '我想吃午饭', 'abc', '数学', '🍎😀', '我昨天和约翰去公园']) {
    assert.deepEqual(ids(query), [], String(query));
  }
  assert.deepEqual(ids('a'.repeat(300)), []);
});

test('alias IDs are gated by the real catalog and results do not mutate its arrays or objects', () => {
  const source = { ja: [{ book_id: 1, name: '自作の固有書名' }], 'zh-CN': [{ book_id: 1, name: '自作书名' }] };
  Object.values(source).forEach((books) => { books.forEach(Object.freeze); Object.freeze(books); }); Object.freeze(source);
  assert.deepEqual(ids('自作书名', source), [1]);
  assert.deepEqual(ids('创世记', source), [1]);
  assert.deepEqual(ids('启示录', source), []);
  assert.deepEqual(ids('约翰', source), []);
  assert.deepEqual(ids('创世记', {}), []);
  assert.deepEqual(ids('创世记', null), []);
});

test('results have unique real IDs, bounded deterministic scores and canonical tie order', () => {
  const result = searchBooks('约翰', catalogs);
  assert.equal(new Set(result.map((item) => item.book_id)).size, result.length);
  assert(result.every((item) => names.some(([id]) => id === item.book_id) && Number.isFinite(item.score) && item.score > 0 && item.score <= 100));
  assert.deepEqual(result, searchBooks('约翰', catalogs));
  assert.deepEqual(result.map((item) => item.book_id), [43, 62, 63, 64]);
});
