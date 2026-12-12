// Local book-name lookup only. No passage text, network access, or automatic navigation.
const TRADITIONAL = {
  創: '创', 記: '记', 羅: '罗', 馬: '马', 書: '书', 歷: '历', 歴: '历', 誌: '志', 約: '约',
  詩: '诗', 編: '编', 傳: '传', 伝: '传', 賽: '赛', 亞: '亚', 結: '结', 彌: '弥', 鴻: '鸿',
  該: '该', 啟: '启', 錄: '录', 猶: '犹', 後: '后', 門: '门', 來: '来', 聖: '圣', 經: '经',
  幫: '帮', 開: '开', 請: '请', 給: '给', 閱: '阅', 讀: '读', 這: '这', 個: '个', 讓: '让', 說: '说',
  聽: '听', 動: '动', 啓: '启', 黙: '默',
};
let punctuation;
try { punctuation = new RegExp('[\\p{P}\\p{Z}\\p{S}\\s]', 'gu'); }
catch { punctuation = /[\s\u0085\u2000-\u206f\u3000-\u303f!-/:-@\[-`{-~]/g; }

function basic(value) {
  return Array.from(value.normalize('NFKC').toLowerCase(), (char) => TRADITIONAL[char] || char).join('')
    .replace(punctuation, '');
}

function nameKey(value) {
  return basic(value)
    .replace(/のクリスチャンへの|による|への|の/g, '')
    .replace(/[\u3041-\u3096]/g, (char) => String.fromCharCode(char.charCodeAt(0) + 0x60));
}

const PREFIXES = ['圣经里面的', '圣经中的', '圣经的', '我想要看', '我想要读', '我想看一下', '我想读一下',
  '我想阅读', '帮我打开', '给我打开', '帮我找一下', '请你', '麻烦你', '我想看', '我想读', '我想要',
  '我想', '我要看', '我要读', '我要', '请', '麻烦', '帮我', '给我', '替我', '让我', '想看', '想读',
  '打开', '开启', '阅读', '查看', '看看', '看一下', '读一下', '找一下', '查找', '搜索', '查询', '寻找',
  '翻到', '跳到', '圣经', '这本', '那本', '一本', '书卷', '经卷', 'お願い'];
const SUFFIXES = ['这本书', '这卷书', '这本', '这卷', '的经文', '的内容', '的书卷', '里面的内容',
  'を開いて', 'を开いて', 'を読んで', 'が読みたい', 'を見せて', 'をお願いします', 'お願いします',
  '谢谢', '好吗', '一下', '吧'];

function speechKey(value) {
  let query = basic(value);
  for (let i = 0; i < 20; i++) {
    const prefix = PREFIXES.find((part) => query.startsWith(part));
    if (!prefix) break;
    query = query.slice(prefix.length);
  }
  for (let i = 0; i < 10; i++) {
    const suffix = SUFFIXES.find((part) => query.endsWith(part));
    if (!suffix) break;
    query = query.slice(0, -suffix.length);
  }
  // A spoken chapter suffix is not a volume marker: “约翰福音第一章” stays the Gospel.
  query = query.replace(/第?[0-9一二三四五六七八九十百]+章(?:第?[0-9一二三四五六七八九十百]+节)?$/, '');
  query = query.replace(/约汗|约汉/g, '约翰').replace(/提磨太|提摸太|提摩大/g, '提摩太');
  return nameKey(query.replace(/的/g, ''));
}

const ALIASES = {
  1: ['创世', '创世纪'], 2: ['出埃及', '出谷记', 'エジプト'], 3: ['利未', 'レビ'], 4: ['民数'], 5: ['申命'],
  6: ['约书亚', 'ヨシュア'], 7: ['士师', '裁き人'], 8: ['路得', '路德', 'ルツ'],
  9: ['撒上', '撒母耳上'], 10: ['撒下', '撒母耳下'], 11: ['王上', '列王上'], 12: ['王下', '列王下'],
  13: ['代上', '历代上'], 14: ['代下', '历代下'], 15: ['以斯拉', 'エズラ'], 16: ['尼希米', 'ネヘミヤ'],
  17: ['以斯帖', 'エステル'], 18: ['约伯', 'ヨブ'], 19: ['诗篇', '诗编', '詩編', 'しへん'],
  20: ['箴言', '真言', '格言'], 21: ['传道'], 22: ['雅歌', 'ソロモン'], 23: ['以赛亚', 'イザヤ'],
  24: ['耶利米', 'エレミヤ'], 25: ['哀歌'], 26: ['以西结', 'エゼキエル'], 27: ['但以理', 'ダニエル'],
  28: ['何西阿', 'ホセア'], 29: ['约珥', 'ヨエル'], 30: ['阿摩司', 'アモス'], 31: ['俄巴底亚', 'オバデヤ'],
  32: ['约拿', 'ヨナ'], 33: ['弥迦', 'ミカ'], 34: ['那鸿', 'ナホム'], 35: ['哈巴谷', 'ハバクク'],
  36: ['西番雅', 'ゼパニヤ'], 37: ['哈该', 'ハガイ'], 38: ['撒迦利亚', 'ゼカリヤ'], 39: ['玛拉基', 'マラキ'],
  40: ['马太', 'マタイ', 'マタイ福音', 'マタイ福音書'], 41: ['马可', 'マルコ', 'マルコ福音', 'マルコ福音書'],
  42: ['路加', 'ルカ', 'ルカ福音', 'ルカ福音書'], 43: ['约福', 'ヨハネ福音', 'ヨハネ福音書'],
  44: ['使徒', '使徒行传'], 45: ['罗马', 'ローマ'], 46: ['林前'], 47: ['林后'],
  48: ['加拉太', 'ガラテア'], 49: ['以弗所', '以佛所', 'エフェソス'],
  50: ['腓立比', '腓利比', '菲利比', 'フィリピ'], 51: ['歌罗西', '哥罗西', 'コロサイ'],
  52: ['帖前'], 53: ['帖后'], 54: ['提前'], 55: ['提后'], 56: ['提多', 'テトス'],
  57: ['腓利门', 'フィレモン'], 58: ['希伯来', 'ヘブライ'], 59: ['雅各', 'ヤコブ'],
  60: ['彼前'], 61: ['彼后'], 62: ['约一'], 63: ['约二'], 64: ['约三'],
  65: ['犹大', 'ユダ'], 66: ['启示录', '启示', '黙示録', '黙示', '约翰启示录'],
};

const FAMILIES = [
  { ids: [9, 10], bases: ['撒母耳', '撒母耳记', 'サムエル', 'サムエル記'] },
  { ids: [11, 12], bases: ['列王', '列王纪', '列王記'] },
  { ids: [13, 14], bases: ['历代', '历代志', '歴代誌'] },
  { ids: [46, 47], bases: ['哥林多', 'コリント'] },
  { ids: [52, 53], bases: ['帖撒罗尼迦', 'テサロニケ'] },
  { ids: [54, 55], bases: ['提摩太', 'テモテ', 'ティモテ'] },
  { ids: [60, 61], bases: ['彼得', 'ペテロ'] },
  { ids: [62, 63, 64], ambiguous: [43, 62, 63, 64], bases: ['约翰', 'ヨハネ'] },
];

function volume(query) {
  const values = new Set();
  const number = { '1': 1, '2': 2, '3': 3, 一: 1, 二: 2, 三: 3 };
  for (const match of query.matchAll(/第([123一二三])/g)) values.add(number[match[1]]);
  for (const match of query.matchAll(/^([123一二三])|([123一二三])(?:书|手紙|记)?$/g)) values.add(number[match[1] || match[2]]);
  const suffix = query.match(/(前|后|上|下)(?:书|记)?$/);
  if (suffix) values.add(suffix[1] === '前' || suffix[1] === '上' ? 1 : 2);
  return values.size > 1 ? -1 : values.size ? [...values][0] : null;
}

function distanceAtMostOne(left, right) {
  const a = Array.from(left), b = Array.from(right);
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0, j = 0, edits = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { i++; j++; continue; }
    if (++edits > 1) return false;
    if (a.length >= b.length) i++;
    if (b.length >= a.length) j++;
  }
  return edits + (i < a.length || j < b.length ? 1 : 0) <= 1;
}

function fuzzyScore(query, alias) {
  const length = Math.min(Array.from(query).length, Array.from(alias).length);
  const maximum = Math.max(Array.from(query).length, Array.from(alias).length);
  if (length < 3) return 0;
  if (alias.includes(query) && query.length / alias.length >= 0.65) return 78;
  if (query.includes(alias) && alias.length >= 4 && alias.length / query.length >= 0.8) return 75;
  if (!distanceAtMostOne(query, alias)) return 0;
  if (maximum >= 4 || query.slice(0, 2) === alias.slice(0, 2) || query.slice(-2) === alias.slice(-2)) return 70;
  return 0;
}

/** Return candidates for explicit user choice; only IDs present in real supplied catalogs exist. */
export function searchBooks(transcript, catalogs) {
  if (typeof transcript !== 'string' || transcript.length > 256 || !catalogs || typeof catalogs !== 'object') return [];
  const query = speechKey(transcript);
  if (Array.from(query).length < 2 || /^[0-9一二三四五六七八九十]+$/.test(query)) return [];
  if (/[4-9四五六七八九十]|[0-9]{2,}|[123一二三]{2,}/.test(query)) return [];
  const wantedVolume = volume(query);
  if (wantedVolume === -1) return [];
  const entries = new Map(), numbered = new Map();
  for (const language of ['ja', 'zh-CN']) {
    if (!Array.isArray(catalogs[language])) continue;
    for (const book of catalogs[language]) {
      if (!book || !Number.isSafeInteger(book.book_id) || book.book_id < 1 || book.book_id > 66 || typeof book.name !== 'string') continue;
      if (!entries.has(book.book_id)) entries.set(book.book_id, new Set());
      const name = nameKey(book.name);
      if (name) entries.get(book.book_id).add(name);
    }
  }
  for (const [id, aliases] of entries) for (const alias of ALIASES[id] || []) aliases.add(nameKey(alias));
  for (const family of FAMILIES) {
    for (const id of family.ambiguous || family.ids) {
      if (!entries.has(id)) continue;
      for (const base of family.bases) entries.get(id).add(nameKey(base));
    }
    family.ids.forEach((id, index) => {
      numbered.set(id, index + 1);
      if (!entries.has(id)) return;
      const digit = String(index + 1), chinese = ['一', '二', '三'][index];
      for (const base of family.bases) for (const alias of [base + '书', base + '手紙',
        digit + base, digit + base + '书', chinese + base, chinese + base + '书',
        base + digit, base + digit + '书', base + chinese, base + chinese + '书',
        base + '第' + chinese, base + '第' + chinese + '书', base + '第' + chinese + '手紙',
        '第' + chinese + base]) entries.get(id).add(nameKey(alias));
    });
  }
  const scores = [];
  for (const [id, aliases] of entries) {
    if (wantedVolume !== null && numbered.get(id) !== wantedVolume) continue;
    let score = 0;
    for (const alias of aliases) score = Math.max(score, query === alias ? 100 : fuzzyScore(query, alias));
    if (score) scores.push({ book_id: id, score });
  }
  const exact = scores.some((candidate) => candidate.score === 100);
  return scores.filter((candidate) => !exact || candidate.score === 100)
    .sort((a, b) => b.score - a.score || a.book_id - b.book_id).slice(0, 8);
}
