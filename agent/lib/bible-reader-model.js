import {
  buildAnnotatedPages,
  isValidUtf16Range,
  pageIndexForRange as pagerPageIndexForRange,
  pageIndexForSpan,
  paginateText,
  spanForPage,
} from './ink-pager.js';

export class BibleModelError extends Error {
  constructor(code, message) { super(message); this.name = 'BibleModelError'; this.code = code; }
}

const integer = (value, minimum = 0) => Number.isSafeInteger(value) && value >= minimum;
const object = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const invalid = () => { throw new BibleModelError('INVALID_DATA', '圣经章节数据无法读取'); };
const whiteSpace = /[\u0009-\u000d\u0020\u0085\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000]/gu;
const projected = (text) => text.replace(whiteSpace, '');

/** Validate coordinates against source text, without evaluating or altering source HTML. */
export function validateBibleChapter(chapter) {
  if (!object(chapter) || chapter.schema_version !== 1 || !['ja', 'zh-CN'].includes(chapter.lang)
    || !integer(chapter.book_id, 1) || chapter.book_id > 66 || !integer(chapter.chapter, 1)
    || typeof chapter.text !== 'string' || !chapter.text.length
    || !Array.isArray(chapter.verses) || !chapter.verses.length) invalid();
  const ranges = chapter.acrostic_ranges === undefined ? [] : chapter.acrostic_ranges;
  if (!Array.isArray(ranges)) invalid();
  let lastRangeEnd = 0;
  for (const range of ranges) {
    if (!isValidUtf16Range(chapter.text, range) || range.start_utf16 < lastRangeEnd
      || typeof range.text !== 'string' || chapter.text.slice(range.start_utf16, range.end_utf16) !== range.text) invalid();
    lastRangeEnd = range.end_utf16;
  }
  let previousVerse = -1;
  let previousEnd = 0;
  for (let i = 0; i < chapter.verses.length; i++) {
    const verse = chapter.verses[i];
    if (!object(verse) || !integer(verse.verse) || verse.verse <= previousVerse
      || !integer(verse.verse_id) || verse.index !== i || typeof verse.label !== 'string'
      || !['verse', 'superscription', 'omitted'].includes(verse.kind)
      || ((verse.verse === 0) !== (verse.kind === 'superscription'))
      || typeof verse.text !== 'string' || !verse.text.length
      || verse.anchor_id !== `b${chapter.book_id}-c${chapter.chapter}-v${verse.verse}`
      || !isValidUtf16Range(chapter.text, verse) || verse.start_utf16 < previousEnd
      || !['exact', 'whitespace', 'acrostic'].includes(verse.offset_match)) invalid();
    const span = chapter.text.slice(verse.start_utf16, verse.end_utf16);
    if (verse.offset_match === 'exact' && span !== verse.text) invalid();
    if (verse.offset_match === 'whitespace' && (!projected(verse.text) || projected(span) !== projected(verse.text))) invalid();
    if (verse.offset_match === 'acrostic') {
      let cursor = verse.start_utf16;
      let value = '';
      let removed = 0;
      for (const range of ranges) {
        if (range.end_utf16 <= cursor || range.start_utf16 >= verse.end_utf16) continue;
        const left = Math.max(cursor, range.start_utf16);
        const right = Math.min(verse.end_utf16, range.end_utf16);
        value += chapter.text.slice(cursor, left);
        cursor = right;
        removed += right - left;
      }
      value += chapter.text.slice(cursor, verse.end_utf16);
      if (!removed || !projected(verse.text) || projected(value) !== projected(verse.text)) invalid();
    }
    previousVerse = verse.verse;
    previousEnd = verse.end_utf16;
  }
  return chapter;
}

function decorateBiblePages(pages) {
  return pages.map((page) => ({ ...page, section: '圣经', sectionKey: 'bible' }));
}

/** Every page text/line keeps the original characters, including newline terminators. */
export function buildBiblePages(chapter, { columns = 20, lines = 4 } = {}) {
  validateBibleChapter(chapter);
  if (!integer(columns, 1) || columns > 1000 || !integer(lines, 1) || lines > 1000) {
    throw new BibleModelError('INVALID_LAYOUT', '阅读行宽和行数必须为 1–1000 的整数');
  }
  try {
    return decorateBiblePages(paginateText(chapter.text, { columns, lines }));
  } catch {
    invalid();
  }
}

function pageText(pages) {
  if (!Array.isArray(pages) || !pages.length) invalid();
  let end = 0;
  let text = '';
  for (const page of pages) {
    if (!object(page) || page.start_utf16 !== end || typeof page.text !== 'string'
      || !page.text.length || page.end_utf16 !== end + page.text.length) invalid();
    end = page.end_utf16;
    text += page.text;
  }
  return text;
}

/** Locate the first page overlapping a verified UTF-16 source range. */
export function pageIndexForRange(pages, range) {
  pageText(pages);
  try {
    return pagerPageIndexForRange(pages, range);
  } catch (error) {
    if (error?.code === 'INVALID_TARGET') throw new BibleModelError('INVALID_TARGET', '目标经节的原文位置无效');
    invalid();
  }
}

function sourceVerse(chapter, value) {
  if (!integer(value)) throw new BibleModelError('INVALID_VERSE', '经节编号必须为非负整数');
  const verse = chapter.verses.find((item) => item.verse === value);
  if (!verse) throw new BibleModelError('NO_VERSE', '原始章节中没有这个经节编号');
  return verse;
}

/** A backend target object is checked against its source verse, never trusted as a free offset. */
export function pageIndexForVerse(pages, chapter, verseOrTarget) {
  validateBibleChapter(chapter);
  if (pageText(pages) !== chapter.text) invalid();
  const target = object(verseOrTarget) ? verseOrTarget : { verse: verseOrTarget };
  const verse = sourceVerse(chapter, target.verse);
  for (const field of ['verse_id', 'index', 'anchor_id', 'start_utf16', 'end_utf16', 'kind', 'label', 'offset_match']) {
    if (target[field] !== undefined && target[field] !== verse[field]) {
      throw new BibleModelError('INVALID_TARGET', '目标经节与原始章节不一致');
    }
  }
  return pageIndexForRange(pages, verse);
}

export function pageIndexForVerseRange(pages, chapter, from, to) {
  validateBibleChapter(chapter);
  if (pageText(pages) !== chapter.text) invalid();
  const first = sourceVerse(chapter, from);
  const last = sourceVerse(chapter, to);
  if (from > to) throw new BibleModelError('INVALID_TARGET', '经节范围起点不能晚于终点');
  return pageIndexForRange(pages, { start_utf16: first.start_utf16, end_utf16: last.end_utf16 });
}

/** Keep the current/next source verse; headings use the first verse, chapter notes the last. */
export function verseForPage(pages, chapter, pageIndex) {
  validateBibleChapter(chapter);
  if (pageText(pages) !== chapter.text || !integer(pageIndex) || pageIndex >= pages.length) {
    throw new BibleModelError('INVALID_PAGE', '阅读页编号无效');
  }
  return spanForPage(pages, chapter.verses, pageIndex);
}

/**
 * Build display pages with inline verse-number markers (`[1]`, `[2]`, ...) prepended
 * to each numbered verse while leaving superscriptions (`verse === 0`) unnumbered
 * and preserving every original character verbatim.
 */
export function buildDisplayBiblePages(chapter, { columns = 20, lines = 4, showVerseNumbers = true } = {}) {
  validateBibleChapter(chapter);
  if (!integer(columns, 1) || columns > 1000 || !integer(lines, 1) || lines > 1000) {
    throw new BibleModelError('INVALID_LAYOUT', '阅读行宽和行数必须为 1–1000 的整数');
  }
  if (!showVerseNumbers) {
    return { text: chapter.text, verses: chapter.verses, pages: buildBiblePages(chapter, { columns, lines }) };
  }
  try {
    const annotated = buildAnnotatedPages(chapter.text, chapter.verses, {
      columns,
      lines,
      formatPrefix: (verse) => (verse.verse > 0 ? `[${verse.verse}]` : ''),
    });
    return {
      text: annotated.text,
      verses: annotated.spans,
      pages: decorateBiblePages(annotated.pages),
    };
  } catch {
    invalid();
  }
}

export function displayPageIndexForVerse(display, verseNumber) {
  if (!display || !Array.isArray(display.pages) || !Array.isArray(display.verses)) invalid();
  if (!integer(verseNumber)) throw new BibleModelError('INVALID_VERSE', '经节编号必须为非负整数');
  try {
    return pageIndexForSpan(display.pages, display.verses, (item) => item.verse === verseNumber);
  } catch (error) {
    if (error?.code === 'NO_SPAN') throw new BibleModelError('NO_VERSE', '原始章节中没有这个经节编号');
    if (error?.code === 'INVALID_TARGET') throw new BibleModelError('INVALID_TARGET', '目标经节没有对应的阅读页');
    invalid();
  }
}

export function displayVerseForPage(display, pageIndex) {
  if (!display || !Array.isArray(display.pages) || !Array.isArray(display.verses)
    || !integer(pageIndex) || pageIndex >= display.pages.length) {
    throw new BibleModelError('INVALID_PAGE', '阅读页编号无效');
  }
  return spanForPage(display.pages, display.verses, pageIndex);
}
