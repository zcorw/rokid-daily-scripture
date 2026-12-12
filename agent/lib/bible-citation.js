// Local parser for parenthesized Bible citations in daily scripture & commentary.
// No passage text, network access, or automatic navigation.

const SINGLE_CHAPTER_BOOKS = new Set([31, 57, 63, 64, 65]);

const BOOK_TOKENS = [
  // 1-10
  [1, ['创世记', '創世記', '创', '創']],
  [2, ['出埃及记', '出エジプト記', '出']],
  [3, ['利未记', 'レビ記', '利', 'レビ']],
  [4, ['民数记', '民数記', '民数', '民']],
  [5, ['申命记', '申命記', '申']],
  [6, ['约书亚记', 'ヨシュア記', 'ヨシュア', 'ヨシュ', '书']],
  [7, ['士师记', '裁き人の書', '士', '裁']],
  [8, ['路得记', 'ルツ記', 'ルツ', '得']],
  [9, ['撒母耳记上', 'サムエル記第一', 'サムエル第一', '撒上', 'サム一']],
  [10, ['撒母耳记下', 'サムエル記第二', 'サムエル第二', '撒下', 'サム二']],
  // 11-20
  [11, ['列王纪上', '列王記第一', '列王第一', '王上', '王一']],
  [12, ['列王纪下', '列王記第二', '列王第二', '王下', '王二']],
  [13, ['历代志上', '歴代誌第一', '歴代第一', '代上', '代一']],
  [14, ['历代志下', '歴代誌第二', '歴代第二', '代下', '代二']],
  [15, ['以斯拉记', 'エズラ記', 'エズラ', 'エズ', '拉']],
  [16, ['尼希米记', 'ネヘミヤ記', 'ネヘミヤ', 'ネヘ', '尼']],
  [17, ['以斯帖记', 'エステル記', 'エステル', 'エス', '斯']],
  [18, ['约伯记', 'ヨブ記', 'ヨブ', '伯']],
  [19, ['诗篇', '詩編', '诗', '詩']],
  [20, ['箴言', '格言の書', '格言', '箴', '格']],
  // 21-30
  [21, ['传道书', '伝道の書', '传', '伝']],
  [22, ['雅歌', 'ソロモンの歌', 'ソロモン', 'ソロ', '歌']],
  [23, ['以赛亚书', 'イザヤ書', 'イザヤ', 'イザ', '赛']],
  [24, ['耶利米书', 'エレミヤ書', 'エレミヤ', 'エレ', '耶']],
  [25, ['耶利米哀歌', '哀歌', '哀']],
  [26, ['以西结书', 'エゼキエル書', 'エゼキエル', 'エゼ', '结']],
  [27, ['但以理书', 'ダニエル書', 'ダニエル', 'ダニ', '但']],
  [28, ['何西阿书', 'ホセア書', 'ホセア', 'ホセ', '何']],
  [29, ['约珥书', 'ヨエル書', 'ヨエル', 'ヨエ', '珥']],
  [30, ['阿摩司书', 'アモス書', 'アモス', 'アモ', '摩']],
  // 31-39
  [31, ['俄巴底亚书', 'オバデヤ書', 'オバデヤ', 'オバ', '俄']],
  [32, ['约拿书', 'ヨナ書', 'ヨナ', '拿']],
  [33, ['弥迦书', 'ミカ書', 'ミカ', '弥']],
  [34, ['那鸿书', 'ナホム書', 'ナホム', 'ナホ', '鸿']],
  [35, ['哈巴谷书', 'ハバクク書', 'ハバクク', 'ハバ', '哈']],
  [36, ['西番雅书', 'ゼパニヤ書', 'ゼパニヤ', 'ゼパ', '番']],
  [37, ['哈该书', 'ハガイ書', 'ハガイ', 'ハガ', '该']],
  [38, ['撒迦利亚书', 'ゼカリヤ書', 'ゼカリヤ', 'ゼカ', '亚']],
  [39, ['玛拉基书', 'マラキ書', 'マラキ', 'マラ', '玛']],
  // 40-50
  [40, ['马太福音', 'マタイによる福音書', 'マタイ', 'マタ', '太']],
  [41, ['马可福音', 'マルコによる福音書', 'マルコ', 'マル', '可']],
  [42, ['路加福音', 'ルカによる福音書', 'ルカ', '路']],
  [43, ['约翰福音', 'ヨハネによる福音書', 'ヨハネ', 'ヨハ', '约']],
  [44, ['使徒行传', '使徒の活動', '使徒', '徒']],
  [45, ['罗马书', 'ローマのクリスチャンへの手紙', 'ローマ', 'ロマ', '罗']],
  [46, ['哥林多前书', 'コリントのクリスチャンへの第一の手紙', 'コリント第一', '林前', 'コリ一']],
  [47, ['哥林多后书', 'コリントのクリスチャンへの第二の手紙', 'コリント第二', '林后', 'コリ二']],
  [48, ['加拉太书', 'ガラテアのクリスチャンへの手紙', 'ガラテア', 'ガラ', '加']],
  [49, ['以弗所书', 'エフェソスのクリスチャンへの手紙', 'エフェソス', 'エフェ', '弗']],
  [50, ['腓立比书', 'フィリピのクリスチャンへの手紙', 'フィリピ', 'フィリ', '腓']],
  // 51-66
  [51, ['歌罗西书', 'コロサイのクリスチャンへの手紙', 'コロサイ', 'コロ', '西']],
  [52, ['帖撒罗尼迦前书', 'テサロニケのクリスチャンへの第一の手紙', 'テサロニケ第一', '帖前', 'テサ一']],
  [53, ['帖撒罗尼迦后书', 'テサロニケのクリスチャンへの第二の手紙', 'テサロニケ第二', '帖后', 'テサ二']],
  [54, ['提摩太前书', 'テモテへの第一の手紙', 'テモテ第一', '提前', 'テモ一']],
  [55, ['提摩太后书', 'テモテへの第二の手紙', 'テモテ第二', '提后', 'テモ二']],
  [56, ['提多书', 'テトスへの手紙', 'テトス', 'テト', '多']],
  [57, ['腓利门书', 'フィレモンへの手紙', 'フィレモン', 'フィレ', '门']],
  [58, ['希伯来书', 'ヘブライ人のクリスチャンへの手紙', 'ヘブライ', 'ヘブ', '来']],
  [59, ['雅各书', 'ヤコブの手紙', 'ヤコブ', 'ヤコ', '雅']],
  [60, ['彼得前书', 'ペテロの第一の手紙', 'ペテロ第一', '彼前', 'ペテ一']],
  [61, ['彼得后书', 'ペテロの第二の手紙', 'ペテロ第二', '彼后', 'ペテ二']],
  [62, ['约翰一书', 'ヨハネの第一の手紙', 'ヨハネ第一', '约一', 'ヨハ一']],
  [63, ['约翰二书', 'ヨハネの第二の手紙', 'ヨハネ第二', '约二', 'ヨハ二']],
  [64, ['约翰三书', 'ヨハネの第三の手紙', 'ヨハネ第三', '约三', 'ヨハ三']],
  [65, ['犹大书', 'ユダの手紙', 'ユダ', '犹']],
  [66, ['启示录', 'ヨハネへの啓示', '啓示', '启', '啓']],
];

const TOKEN_TO_ID = new Map();
const SORTED_TOKENS = [];
for (const [id, names] of BOOK_TOKENS) {
  for (const name of names) {
    if (!TOKEN_TO_ID.has(name)) {
      TOKEN_TO_ID.set(name, id);
      SORTED_TOKENS.push(name);
    }
  }
}
SORTED_TOKENS.sort((a, b) => b.length - a.length);

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const BOOK_PATTERN = SORTED_TOKENS.map(escapeRegex).join('|');
const VERSE_LIST = '[0-9]+(?:\\s*[-–—‑]\\s*[0-9]+)?(?:\\s*[,，]\\s*[0-9]+(?:\\s*[-–—‑]\\s*[0-9]+)?)*';

function parseVerses(spec) {
  const verses = [];
  const seen = new Set();
  for (const part of spec.split(/[,，]/)) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const range = trimmed.match(/^([0-9]+)\s*[-–—‑]\s*([0-9]+)$/);
    if (range) {
      const from = Number(range[1]), to = Number(range[2]);
      if (from >= 1 && to >= from && to - from <= 200) {
        for (let v = from; v <= to; v++) {
          if (!seen.has(v)) { seen.add(v); verses.push(v); }
        }
      }
      continue;
    }
    const single = Number(trimmed);
    if (Number.isSafeInteger(single) && single >= 1 && !seen.has(single)) {
      seen.add(single); verses.push(single);
    }
  }
  return verses;
}

function parseSingleChapterSpec(spec) {
  return parseVerses(spec);
}

function parseInside(content, baseOffset) {
  const results = [];
  let lastBookId = null;
  let lastBookToken = '';
  let lastBookHasSpace = false;

  // Split by major delimiters while keeping exact UTF-16 offsets.
  const delimiter = /[;；。]/g;
  let cursor = 0;
  const parts = [];
  for (const match of content.matchAll(delimiter)) {
    parts.push({ text: content.slice(cursor, match.index), offset: baseOffset + cursor });
    cursor = match.index + match[0].length;
  }
  parts.push({ text: content.slice(cursor), offset: baseOffset + cursor });

  const bookRegex = new RegExp(
    `(${BOOK_PATTERN})(\\s*)(${VERSE_LIST})(?:\\s*[:：]\\s*(${VERSE_LIST}))?`,
    'g',
  );
  const contRegex = new RegExp(`^\\s*([0-9]+)\\s*[:：]\\s*(${VERSE_LIST})`);

  for (const part of parts) {
    let matchedAny = false;
    for (const match of part.text.matchAll(bookRegex)) {
      const bookToken = match[1];
      const gap = match[2] || '';
      const firstNum = match[3];
      const secondSpec = match[4];
      const bookId = TOKEN_TO_ID.get(bookToken);
      if (!bookId) continue;

      let chapter, verses, spanEnd = match.index + match[0].length;
      if (secondSpec !== undefined) {
        if (!/^[0-9]+$/.test(firstNum)) continue;
        chapter = Number(firstNum);
        verses = parseVerses(secondSpec);
      } else if (SINGLE_CHAPTER_BOOKS.has(bookId)) {
        chapter = 1;
        verses = parseSingleChapterSpec(firstNum);
      } else {
        // Multi-chapter book without colon (e.g., whole chapter citation).
        if (!/^[0-9]+$/.test(firstNum)) continue;
        chapter = Number(firstNum);
        verses = [];
      }
      if (!Number.isSafeInteger(chapter) || chapter < 1) continue;
      const start = part.offset + match.index;
      const end = part.offset + spanEnd;
      const raw = part.text.slice(match.index, spanEnd).trim();
      lastBookId = bookId;
      lastBookToken = bookToken;
      lastBookHasSpace = gap.length > 0;
      matchedAny = true;
      results.push({
        book_id: bookId,
        chapter,
        verses,
        primaryVerse: verses.length ? verses[0] : 1,
        label: raw,
        start,
        end,
      });
    }

    if (!matchedAny && lastBookId !== null) {
      const cont = part.text.match(contRegex);
      if (cont) {
        const chapter = Number(cont[1]);
        const verses = parseVerses(cont[2]);
        if (Number.isSafeInteger(chapter) && chapter >= 1 && verses.length) {
          const leadSpaces = cont[0].length - cont[0].trimStart().length;
          const start = part.offset + leadSpaces;
          const end = part.offset + cont[0].length;
          const shortRef = part.text.slice(leadSpaces, cont[0].length).trim();
          results.push({
            book_id: lastBookId,
            chapter,
            verses,
            primaryVerse: verses[0],
            label: lastBookToken + (lastBookHasSpace ? ' ' : '') + shortRef,
            start,
            end,
          });
        }
      }
    }
  }
  return results;
}

/** Extract Bible citations with exact UTF-16 ranges in text. */
export function extractCitations(text, { bare = false } = {}) {
  if (typeof text !== 'string' || !text.length) return [];
  if (bare) return parseInside(text, 0);
  const results = [];
  for (const match of text.matchAll(/[（(]([^）)\r\n]+)[）)]/g)) {
    const inner = match[1];
    if (!/[0-9]/.test(inner)) continue;
    results.push(...parseInside(inner, match.index + 1));
  }
  return results;
}

/** Map citations from the current daily page's full group text onto page-relative UTF-16 ranges. */
export function citationsForDailyPage(pages, pageIndex, record) {
  if (!Array.isArray(pages) || !record || pageIndex < 0 || pageIndex >= pages.length) return [];
  const page = pages[pageIndex];
  let groupText = '';
  if (page.sectionKey === 'scripture') groupText = record.scripture?.text || '';
  else if (page.sectionKey === 'reference') groupText = (record.scripture?.reference || '') + (record.scripture?.reference_note || '');
  else if (page.sectionKey === 'commentary') groupText = record.commentary?.paragraphs?.[page.paragraphIndex]?.text || '';
  if (!groupText) return [];

  let pageStart = 0;
  for (let i = 0; i < pageIndex; i++) {
    if (pages[i].sectionKey === page.sectionKey && pages[i].paragraphIndex === page.paragraphIndex) {
      pageStart += pages[i].text.length;
    }
  }
  const pageEnd = pageStart + page.text.length;
  const all = extractCitations(groupText, { bare: page.sectionKey === 'reference' });
  const visible = [];
  for (const item of all) {
    if (item.end <= pageStart || item.start >= pageEnd) continue;
    visible.push({
      ...item,
      start: Math.max(0, item.start - pageStart),
      end: Math.min(page.text.length, item.end - pageStart),
    });
  }
  return visible;
}
