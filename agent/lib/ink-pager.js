// rokid-ink-pager 0.1.0 | Portable ESM for AIUI Pages.

// --- src/text-wrap.js ---
// Grapheme segmentation, East Asian wide-punctuation measurement, and zero-drop line wrapping.

export const DEFAULT_OPENING = new Set(Array.from('（〔［｛〈《「『【〘〖〝‘“«([{'));
export const DEFAULT_CLOSING = new Set(Array.from(
  '、。，．・：；？！‼⁇⁈⁉゛゜ヽヾゝゞ々ー〜～…‥’”）〕］｝〉》」』】〙〗〟»'
  + 'ァィゥェォッャュョヮヵヶぁぃぅぇぉっゃゅょゎ%‰℃°)]},.!?:;'
));

let _markPattern;
try { _markPattern = new RegExp('\\p{Mark}', 'u'); } catch { _markPattern = null; }

function _inRange(point, first, last) {
  return point >= first && point <= last;
}

// Explicit ranges keep fallback grapheme segmentation usable on hosts without Intl.Segmenter or \p{Mark}.
function _isCombining(point) {
  return (_markPattern !== null && _markPattern.test(String.fromCodePoint(point)))
    || _inRange(point, 0x0300, 0x036f) || _inRange(point, 0x0483, 0x0489)
    || _inRange(point, 0x0591, 0x05bd) || point === 0x05bf || _inRange(point, 0x05c1, 0x05c2)
    || _inRange(point, 0x0610, 0x061a) || _inRange(point, 0x064b, 0x065f)
    || point === 0x0670 || _inRange(point, 0x06d6, 0x06ed)
    || _inRange(point, 0x1ab0, 0x1aff) || _inRange(point, 0x1dc0, 0x1dff)
    || _inRange(point, 0x20d0, 0x20ff) || _inRange(point, 0xfe20, 0xfe2f)
    || _inRange(point, 0x3099, 0x309a);
}

function _isExtension(point) {
  return _isCombining(point) || _inRange(point, 0xfe00, 0xfe0f)
    || _inRange(point, 0xe0100, 0xe01ef) || _inRange(point, 0x1f3fb, 0x1f3ff)
    || _inRange(point, 0xe0020, 0xe007f) || point === 0x20e3;
}

function _isRegional(point) {
  return _inRange(point, 0x1f1e6, 0x1f1ff);
}

function _fallbackSegments(value) {
  const result = [];
  let regionalCount = 0;
  for (const character of Array.from(value)) {
    const point = character.codePointAt(0);
    const previous = result[result.length - 1];
    const previousPoints = previous ? Array.from(previous) : [];
    const lastPoint = previousPoints.length ? previousPoints[previousPoints.length - 1].codePointAt(0) : -1;
    const attach = previous && (
      (lastPoint === 0x0d && point === 0x0a)
      || (point !== 0x0d && point !== 0x0a && lastPoint !== 0x0d && lastPoint !== 0x0a
        && (_isExtension(point) || point === 0x200d || lastPoint === 0x200d
          || (_isRegional(point) && regionalCount % 2 === 1)))
    );
    if (attach) result[result.length - 1] += character;
    else result.push(character);
    regionalCount = _isRegional(point) ? regionalCount + 1 : 0;
  }
  return result;
}

function _isWide(point) {
  return _inRange(point, 0x1100, 0x115f)
    || point === 0x00b0 || point === 0x00b7 || point === 0x00d7 || point === 0x00f7
    || _inRange(point, 0x2013, 0x2015) || _inRange(point, 0x2018, 0x201f)
    || point === 0x2025 || point === 0x2026 || point === 0x203b
    || _inRange(point, 0x2190, 0x2199)
    || point === 0x2329 || point === 0x232a
    || _inRange(point, 0x2e80, 0xa4cf) || _inRange(point, 0xac00, 0xd7a3)
    || _inRange(point, 0xf900, 0xfaff) || _inRange(point, 0xfe10, 0xfe19)
    || _inRange(point, 0xfe30, 0xfe6f) || _inRange(point, 0xff01, 0xff60)
    || _inRange(point, 0xffe0, 0xffe6) || _inRange(point, 0x20000, 0x3fffd);
}

function _isEmoji(point) {
  return _inRange(point, 0x1f000, 0x1faff) || _inRange(point, 0x2600, 0x27bf);
}

function _isLineBreak(value) {
  return value === '\n' || value === '\r' || value === '\r\n';
}

function _toCharSet(value, fallback) {
  if (value === undefined) return fallback;
  if (value instanceof Set) return value;
  return new Set(Array.from(value));
}

export function stripLineEnding(line) {
  if (typeof line !== 'string') return '';
  return line.replace(/(?:\r\n|\r|\n)$/, '');
}

export function segmentGraphemes(text, { locale } = {}) {
  if (typeof text !== 'string') throw new TypeError('Text must be a string');
  if (!text.length) return [];
  try {
    if (typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function') {
      return Array.from(new Intl.Segmenter(locale, { granularity: 'grapheme' }).segment(text), (part) => part.segment);
    }
  } catch {
    // Older or partially implemented hosts still preserve CJK/emoji clusters below.
  }
  return _fallbackSegments(text);
}

export function measureGraphemeWidth(cluster, { tabWidth = 4 } = {}) {
  if (typeof cluster !== 'string' || !cluster.length) return 0;
  const safeTab = Number.isSafeInteger(tabWidth) && tabWidth >= 1 ? tabWidth : 4;
  const points = Array.from(cluster, (character) => character.codePointAt(0));
  if (points.some(_isEmoji) || points.includes(0x20e3)) return 2;
  let result = 0;
  for (const point of points) {
    if (_isExtension(point) || point === 0x200d || point === 0x200b || point === 0x2060 || point === 0xfeff) continue;
    result += point === 0x09 ? safeTab : _isWide(point) ? 2 : 1;
  }
  return result;
}

export function measureTextWidth(text, options = {}) {
  let total = 0;
  for (const cluster of segmentGraphemes(text, options)) {
    if (_isLineBreak(cluster)) continue;
    total += measureGraphemeWidth(cluster, options);
  }
  return total;
}

/**
 * Wrap text into visual lines without losing any character or line terminator.
 * capacity is measured in halfwidth cells (1 CJK fullwidth column = 2 halfwidth cells).
 */
export function wrapLines(text, capacity, options = {}) {
  if (typeof text !== 'string') throw new TypeError('Text must be a string');
  if (!Number.isSafeInteger(capacity) || capacity < 1) {
    throw new RangeError('Line capacity must be a positive integer');
  }
  const {
    locale,
    tabWidth = 4,
    opening,
    closing,
    keepDigitsTogether = true,
    overflow = 'throw',
  } = options;
  if (overflow !== 'throw' && overflow !== 'force') {
    throw new RangeError('overflow must be "throw" or "force"');
  }
  const openingSet = _toCharSet(opening, DEFAULT_OPENING);
  const closingSet = _toCharSet(closing, DEFAULT_CLOSING);
  const tokens = segmentGraphemes(text, { locale });
  const result = [];
  let start = 0;
  while (start < tokens.length) {
    let end = start;
    let used = 0;
    let explicitBreak = false;
    while (end < tokens.length) {
      if (_isLineBreak(tokens[end])) {
        end++;
        explicitBreak = true;
        break;
      }
      const size = measureGraphemeWidth(tokens[end], { tabWidth });
      if (size > capacity) {
        if (overflow === 'force') {
          if (end === start) end++;
          break;
        }
        throw new RangeError('A grapheme exceeds the configured line width');
      }
      if (used + size > capacity) break;
      used += size;
      end++;
    }
    if (!explicitBreak && end < tokens.length) {
      // Prefer a legal kinsoku boundary and keep multi-digit numbers/markers like [50] intact.
      let candidate = end;
      while (candidate > start && (
        openingSet.has(tokens[candidate - 1])
        || closingSet.has(tokens[candidate])
        || (keepDigitsTogether && /^[0-9]$/.test(tokens[candidate - 1]) && /^[0-9]$/.test(tokens[candidate]))
      )) {
        candidate--;
      }
      if (candidate > start) end = candidate;
    }
    if (end === start) throw new RangeError('Unable to advance the reader line');
    result.push(tokens.slice(start, end).join(''));
    start = end;
  }
  return result;
}

// --- src/pagination.js ---
export class PagerError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'PagerError';
    this.code = code;
  }
}

function _isInt(value, minimum = 0) {
  return Number.isSafeInteger(value) && value >= minimum;
}

function _isObj(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function _validateGrid(columns, lines) {
  if (!_isInt(columns, 1) || columns > 1000 || !_isInt(lines, 1) || lines > 1000) {
    throw new PagerError('INVALID_LAYOUT', 'Reader columns and lines must be integers from 1 to 1000');
  }
}

function _readRange(range) {
  if (!_isObj(range)) return null;
  const start = range.start_utf16 !== undefined ? range.start_utf16 : range.start;
  const end = range.end_utf16 !== undefined ? range.end_utf16 : range.end;
  if (!_isInt(start) || !_isInt(end)) return null;
  return { start, end };
}

export function isSafeUtf16Boundary(text, offset) {
  if (typeof text !== 'string' || !_isInt(offset) || offset > text.length) return false;
  if (offset <= 0 || offset >= text.length) return true;
  const previous = text.charCodeAt(offset - 1);
  const next = text.charCodeAt(offset);
  return !(previous >= 0xd800 && previous <= 0xdbff && next >= 0xdc00 && next <= 0xdfff);
}

export function isValidUtf16Range(text, range) {
  if (typeof text !== 'string') return false;
  const parsed = _readRange(range);
  if (!parsed) return false;
  return parsed.end > parsed.start && parsed.end <= text.length
    && isSafeUtf16Boundary(text, parsed.start) && isSafeUtf16Boundary(text, parsed.end);
}

/**
 * Validate UTF-16 annotated spans against source text without altering source characters.
 */
export function validateTextSpans(text, spans, { allowOverlap = false, requireMatch = false } = {}) {
  if (typeof text !== 'string' || !Array.isArray(spans)) {
    throw new PagerError('INVALID_DATA', 'Expected text string and spans array');
  }
  let previousEnd = 0;
  for (const span of spans) {
    const parsed = _readRange(span);
    if (!parsed || !isValidUtf16Range(text, parsed)) {
      throw new PagerError('INVALID_DATA', 'Span has an invalid or split-surrogate UTF-16 range');
    }
    if (!allowOverlap && parsed.start < previousEnd) {
      throw new PagerError('INVALID_DATA', 'Spans must be ordered and non-overlapping');
    }
    if (requireMatch && typeof span.text === 'string' && text.slice(parsed.start, parsed.end) !== span.text) {
      throw new PagerError('INVALID_DATA', 'Span text does not match source slice');
    }
    previousEnd = Math.max(previousEnd, parsed.end);
  }
  return spans;
}

/**
 * Paginate a single text string into strict fixed-line pages with exact UTF-16 offsets.
 * Every page keeps original characters verbatim, including line terminators.
 */
export function paginateText(text, options = {}) {
  if (typeof text !== 'string') throw new PagerError('INVALID_DATA', 'Text must be a string');
  const { columns = 20, lines = 4, ...wrapOptions } = options;
  _validateGrid(columns, lines);
  if (!text.length) return [];
  const wrapped = wrapLines(text, columns * 2, wrapOptions);
  const pages = [];
  let offset = 0;
  for (let i = 0; i < wrapped.length; i += lines) {
    const pageLines = wrapped.slice(i, i + lines);
    const chunk = pageLines.join('');
    pages.push({
      index: pages.length,
      text: chunk,
      lines: pageLines,
      start_utf16: offset,
      end_utf16: offset + chunk.length,
    });
    offset += chunk.length;
  }
  if (offset !== text.length) {
    throw new PagerError('INVALID_DATA', 'Paginated text length does not match source length');
  }
  return pages;
}

/**
 * Paginate ordered logical sections/paragraphs into strict fixed-line pages.
 * Each page records its sectionKey, sectionLabel, paragraphIndex, and section-relative UTF-16 range.
 */
export function paginateSections(sections, options = {}) {
  if (!Array.isArray(sections)) throw new PagerError('INVALID_DATA', 'Sections must be an array');
  const { columns = 20, lines = 4, ...wrapOptions } = options;
  _validateGrid(columns, lines);
  const pages = [];
  for (let s = 0; s < sections.length; s++) {
    const section = sections[s];
    if (!_isObj(section) || typeof section.text !== 'string') {
      throw new PagerError('INVALID_DATA', 'Each section must be an object with a text string');
    }
    if (!section.text.length) continue;
    const sectionKey = section.key !== undefined ? String(section.key) : String(s);
    const sectionLabel = section.label !== undefined ? String(section.label) : '';
    const paragraphIndex = _isInt(section.paragraphIndex) ? section.paragraphIndex : 0;
    const wrapped = wrapLines(section.text, columns * 2, wrapOptions);
    let offset = 0;
    for (let i = 0; i < wrapped.length; i += lines) {
      const pageLines = wrapped.slice(i, i + lines);
      const chunk = pageLines.join('');
      const page = {
        index: pages.length,
        sectionKey,
        sectionLabel,
        paragraphIndex,
        text: chunk,
        lines: pageLines,
        start_utf16: offset,
        end_utf16: offset + chunk.length,
      };
      if (section.meta !== undefined) page.meta = section.meta;
      pages.push(page);
      offset += chunk.length;
    }
    if (offset !== section.text.length) {
      throw new PagerError('INVALID_DATA', 'Section paginated length does not match source length');
    }
  }
  return pages;
}

/**
 * Build display pages with optional inline prefix markers injected before annotated spans
 * (e.g., verse numbers `[1]`, section tags) while preserving every source character verbatim
 * and remapping all span UTF-16 coordinates to the display text.
 */
export function buildAnnotatedPages(text, spans = [], options = {}) {
  if (typeof text !== 'string') throw new PagerError('INVALID_DATA', 'Text must be a string');
  const { columns = 20, lines = 4, formatPrefix = null, ...wrapOptions } = options;
  _validateGrid(columns, lines);
  validateTextSpans(text, spans, { allowOverlap: false });

  if (typeof formatPrefix !== 'function') {
    const normalizedSpans = spans.map((span) => {
      const parsed = _readRange(span);
      return {
        ...span,
        start_utf16: parsed.start,
        end_utf16: parsed.end,
        source_start_utf16: parsed.start,
        source_end_utf16: parsed.end,
      };
    });
    return {
      text,
      spans: normalizedSpans,
      pages: paginateText(text, { columns, lines, ...wrapOptions }),
    };
  }

  let displayText = '';
  let cursor = 0;
  const mappedSpans = [];
  for (let i = 0; i < spans.length; i++) {
    const span = spans[i];
    const parsed = _readRange(span);
    if (parsed.start > cursor) displayText += text.slice(cursor, parsed.start);
    const displayStart = displayText.length;
    const prefix = formatPrefix(span, i);
    if (prefix !== null && prefix !== undefined && prefix !== '') {
      if (typeof prefix !== 'string') {
        throw new PagerError('INVALID_DATA', 'formatPrefix must return a string, null, or undefined');
      }
      displayText += prefix;
    }
    displayText += text.slice(parsed.start, parsed.end);
    const displayEnd = displayText.length;
    cursor = parsed.end;
    mappedSpans.push({
      ...span,
      start_utf16: displayStart,
      end_utf16: displayEnd,
      source_start_utf16: parsed.start,
      source_end_utf16: parsed.end,
    });
  }
  if (cursor < text.length) displayText += text.slice(cursor);

  return {
    text: displayText,
    spans: mappedSpans,
    pages: paginateText(displayText, { columns, lines, ...wrapOptions }),
  };
}

function _reconstructPages(pages) {
  if (!Array.isArray(pages) || !pages.length) {
    throw new PagerError('INVALID_DATA', 'Pages must be a non-empty array');
  }
  let end = 0;
  let text = '';
  for (const page of pages) {
    if (!_isObj(page) || page.start_utf16 !== end || typeof page.text !== 'string'
      || !page.text.length || page.end_utf16 !== end + page.text.length) {
      throw new PagerError('INVALID_DATA', 'Pages must form a contiguous UTF-16 sequence');
    }
    end = page.end_utf16;
    text += page.text;
  }
  return text;
}

/** Locate the page containing a UTF-16 offset, clamping out-of-end offsets to the last page. */
export function pageIndexForOffset(pages, offset) {
  const text = _reconstructPages(pages);
  if (!_isInt(offset)) throw new PagerError('INVALID_TARGET', 'Offset must be a non-negative integer');
  if (offset >= text.length) return pages.length - 1;
  const idx = pages.findIndex((page) => page.end_utf16 > offset);
  return idx >= 0 ? idx : pages.length - 1;
}

/** Locate the first page overlapping a verified UTF-16 range. */
export function pageIndexForRange(pages, range) {
  const text = _reconstructPages(pages);
  if (!isValidUtf16Range(text, range)) {
    throw new PagerError('INVALID_TARGET', 'Target UTF-16 range is invalid or splits a surrogate pair');
  }
  const parsed = _readRange(range);
  const result = pages.findIndex((page) => page.end_utf16 > parsed.start && page.start_utf16 < parsed.end);
  if (result < 0) throw new PagerError('INVALID_TARGET', 'Target range does not overlap any page');
  return result;
}

/** Locate the first page overlapping a span identified by id/key or predicate function. */
export function pageIndexForSpan(pages, spans, idOrPredicate) {
  if (!Array.isArray(spans)) throw new PagerError('INVALID_DATA', 'Spans must be an array');
  const matcher = typeof idOrPredicate === 'function'
    ? idOrPredicate
    : (item) => item && (item.id === idOrPredicate || item.key === idOrPredicate);
  const span = spans.find(matcher);
  if (!span) throw new PagerError('NO_SPAN', 'Matching span not found');
  return pageIndexForRange(pages, span);
}

/**
 * Find the active span for a page: keeps the current/next span;
 * header-only pages map to the first span and trailing notes map to the last span.
 */
export function spanForPage(pages, spans, pageIndex) {
  if (!Array.isArray(pages) || !_isInt(pageIndex) || pageIndex >= pages.length) {
    throw new PagerError('INVALID_PAGE', 'Page index is out of range');
  }
  if (!Array.isArray(spans) || !spans.length) return null;
  const start = pages[pageIndex].start_utf16;
  return spans.find((span) => {
    const parsed = _readRange(span);
    return parsed && parsed.end > start;
  }) || spans[spans.length - 1];
}

/** Capture a layout-independent reading anchor for lossless reflow across viewport changes. */
export function createReflowAnchor(pages, pageIndex) {
  if (!Array.isArray(pages) || !pages.length) return null;
  const clamped = Math.max(0, Math.min(pages.length - 1, _isInt(pageIndex) ? pageIndex : 0));
  const page = pages[clamped];
  return {
    sectionKey: page.sectionKey !== undefined ? page.sectionKey : null,
    paragraphIndex: _isInt(page.paragraphIndex) ? page.paragraphIndex : 0,
    offset_utf16: _isInt(page.start_utf16) ? page.start_utf16 : 0,
  };
}

/** Resolve a reflow anchor to the page index in a newly paginated page list. */
export function resolveReflowAnchor(pages, anchor) {
  if (!Array.isArray(pages) || !pages.length || !anchor) return 0;
  const offset = _isInt(anchor.offset_utf16) ? anchor.offset_utf16 : 0;
  const hasSection = anchor.sectionKey !== null && anchor.sectionKey !== undefined;
  let lastMatch = -1;
  for (let i = 0; i < pages.length; i++) {
    const page = pages[i];
    if (hasSection) {
      if (page.sectionKey !== anchor.sectionKey) continue;
      if ((_isInt(page.paragraphIndex) ? page.paragraphIndex : 0) !== (anchor.paragraphIndex || 0)) continue;
    }
    lastMatch = i;
    if (page.end_utf16 > offset) return i;
  }
  return lastMatch >= 0 ? lastMatch : 0;
}

// --- src/layout.js ---
export const MAX_READER_LINES = 16;

export const DEFAULT_GEOMETRY = Object.freeze({
  fallbackWidth: 480,
  fallbackHeight: 352,
  paddingX: 20,
  paddingY: 16,
  headerHeight: 24,
  headerGap: 8,
  reservedHeight: 64,
  fontSize: 20,
  lineHeight: 28,
  safetyColumns: 1,
  minColumns: 1,
  maxColumns: 60,
  maxLines: MAX_READER_LINES,
  menuItemHeight: 34,
  menuGap: 6,
});

function _posNum(value, fallback) {
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

function _nonNegNum(value, fallback) {
  return Number.isFinite(value) && value >= 0 ? value : fallback;
}

export function resolveGeometry(overrides = {}) {
  const input = overrides && typeof overrides === 'object' ? overrides : {};
  const paddingX = _nonNegNum(input.paddingX, DEFAULT_GEOMETRY.paddingX);
  const paddingY = _nonNegNum(input.paddingY, DEFAULT_GEOMETRY.paddingY);
  const headerHeight = _nonNegNum(input.headerHeight, DEFAULT_GEOMETRY.headerHeight);
  const headerGap = _nonNegNum(input.headerGap, DEFAULT_GEOMETRY.headerGap);
  const hasExplicitReserved = Number.isFinite(input.reservedHeight) && input.reservedHeight >= 0;
  const reservedHeight = hasExplicitReserved
    ? input.reservedHeight
    : (paddingY * 2 + headerHeight + headerGap);
  const minColumns = Math.max(1, Math.floor(_posNum(input.minColumns, DEFAULT_GEOMETRY.minColumns)));
  const maxColumns = Math.max(minColumns, Math.floor(_posNum(input.maxColumns, DEFAULT_GEOMETRY.maxColumns)));
  const maxLines = Math.max(1, Math.floor(_posNum(input.maxLines, DEFAULT_GEOMETRY.maxLines)));
  return {
    fallbackWidth: Math.floor(_posNum(input.fallbackWidth, DEFAULT_GEOMETRY.fallbackWidth)),
    fallbackHeight: Math.floor(_posNum(input.fallbackHeight, DEFAULT_GEOMETRY.fallbackHeight)),
    paddingX,
    paddingY,
    headerHeight,
    headerGap,
    reservedHeight,
    fontSize: _posNum(input.fontSize, DEFAULT_GEOMETRY.fontSize),
    lineHeight: _posNum(input.lineHeight, DEFAULT_GEOMETRY.lineHeight),
    safetyColumns: Math.floor(_nonNegNum(input.safetyColumns, DEFAULT_GEOMETRY.safetyColumns)),
    minColumns,
    maxColumns,
    maxLines,
    menuItemHeight: _posNum(input.menuItemHeight, DEFAULT_GEOMETRY.menuItemHeight),
    menuGap: _nonNegNum(input.menuGap, DEFAULT_GEOMETRY.menuGap),
  };
}

export function getHostViewport(
  viewport = typeof window !== 'undefined' ? window : undefined,
  geometry = DEFAULT_GEOMETRY,
) {
  const g = resolveGeometry(geometry);
  let width = g.fallbackWidth;
  let height = g.fallbackHeight;
  try {
    if (Number.isFinite(viewport?.innerWidth) && viewport.innerWidth > 0) width = Math.floor(viewport.innerWidth);
    if (Number.isFinite(viewport?.innerHeight) && viewport.innerHeight > 0) height = Math.floor(viewport.innerHeight);
  } catch {
    // Hosts without accessible window dimensions retain the configured fallback baseline.
  }
  return { width, height };
}

export function layoutForViewport(width, height, geometry = DEFAULT_GEOMETRY) {
  const g = resolveGeometry(geometry);
  const safeWidth = Number.isFinite(width) && width > 0 ? width : g.fallbackWidth;
  const safeHeight = Number.isFinite(height) && height > 0 ? height : g.fallbackHeight;
  const rawColumns = Math.floor((safeWidth - g.paddingX * 2) / g.fontSize) - g.safetyColumns;
  const rawLines = Math.floor((safeHeight - g.reservedHeight) / g.lineHeight);
  return {
    columns: Math.max(g.minColumns, Math.min(g.maxColumns, rawColumns)),
    lines: Math.max(1, Math.min(g.maxLines, rawLines)),
  };
}

export function getAgentLayout(
  viewport = typeof window !== 'undefined' ? window : undefined,
  geometry = DEFAULT_GEOMETRY,
) {
  const { width, height } = getHostViewport(viewport, geometry);
  return layoutForViewport(width, height, geometry);
}

/** Sliding window [menuStart, menuEnd) keeping choiceIndex visible inside any viewport height. */
export function menuWindow(total, choiceIndex, effectiveHeight = DEFAULT_GEOMETRY.fallbackHeight, geometry = DEFAULT_GEOMETRY) {
  const g = resolveGeometry(geometry);
  const safeTotal = Math.max(0, Math.floor(total || 0));
  const safeHeight = Number.isFinite(effectiveHeight) ? effectiveHeight : g.fallbackHeight;
  const bodyHeight = Math.max(g.menuItemHeight, safeHeight - g.reservedHeight);
  const stride = g.menuItemHeight + g.menuGap;
  const capacity = Math.max(1, Math.floor((bodyHeight + g.menuGap) / stride));
  if (safeTotal <= capacity) return { menuStart: 0, menuEnd: safeTotal, capacity };
  const clamped = Math.max(0, Math.min(safeTotal - 1, choiceIndex || 0));
  const start = Math.max(0, Math.min(safeTotal - capacity, clamped - capacity + 1));
  return { menuStart: start, menuEnd: start + capacity, capacity };
}

/** Populate fixed static scalar line slots (line1..lineN), clearing all unused slots. */
export function lineFields(lines = [], { maxLines = MAX_READER_LINES, stripNewline = true, prefix = 'line' } = {}) {
  const count = Math.max(1, Math.floor(Number.isFinite(maxLines) ? maxLines : MAX_READER_LINES));
  const fields = {};
  for (let i = 0; i < count; i++) {
    const raw = lines[i] || '';
    fields[`${prefix}${i + 1}`] = stripNewline ? stripLineEnding(raw) : raw;
  }
  return fields;
}

function _normalizeHighlightRange(range) {
  if (!range || typeof range !== 'object') return null;
  const start = range.start !== undefined ? range.start : range.start_utf16;
  const end = range.end !== undefined ? range.end : range.end_utf16;
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || end <= start) return null;
  return { start, end };
}

/**
 * Project UTF-16 highlight ranges onto fixed scalar Pre/Hl/Post slots.
 * Each line holds at most one contiguous highlight triplet (adjacent whitespace-separated ranges merge;
 * multiple disjoint ranges on the same line retain the first range).
 * rawLines should preserve original trailing line terminators so UTF-16 cursor math stays exact.
 */
export function highlightLineFields(
  rawLines = [],
  baseOffset = 0,
  ranges = [],
  { maxLines = MAX_READER_LINES, prefix = 'line' } = {},
) {
  const count = Math.max(1, Math.floor(Number.isFinite(maxLines) ? maxLines : MAX_READER_LINES));
  const fields = {};
  const valid = Array.isArray(ranges)
    ? ranges.map(_normalizeHighlightRange).filter(Boolean).sort((a, b) => a.start - b.start)
    : [];
  let cursor = Number.isSafeInteger(baseOffset) ? baseOffset : 0;
  for (let i = 0; i < count; i++) {
    const key = `${prefix}${i + 1}`;
    const raw = rawLines[i] || '';
    const display = stripLineEnding(raw);
    const lineStart = cursor;
    const lineEnd = cursor + display.length;
    cursor += raw.length;
    let hlStart = -1;
    let hlEnd = -1;
    if (display.length && valid.length) {
      for (const range of valid) {
        if (range.end <= lineStart) continue;
        if (range.start >= lineEnd) break;
        const s = Math.max(0, range.start - lineStart);
        const e = Math.min(display.length, range.end - lineStart);
        if (e <= s) continue;
        if (hlStart < 0) {
          hlStart = s;
          hlEnd = e;
        } else if (/^\s*$/.test(display.slice(hlEnd, s))) {
          hlEnd = Math.max(hlEnd, e);
        }
      }
    }
    if (hlStart >= 0 && hlEnd > hlStart) {
      fields[`${key}Pre`] = display.slice(0, hlStart);
      fields[`${key}Hl`] = display.slice(hlStart, hlEnd);
      fields[`${key}Post`] = display.slice(hlEnd);
    } else {
      fields[`${key}Pre`] = '';
      fields[`${key}Hl`] = '';
      fields[`${key}Post`] = '';
    }
  }
  return fields;
}

// --- src/viewport.js ---
export const DEFAULT_VIEWPORT_STORAGE_KEY = 'rokid-ink-pager.viewport';
export const HEADER_AND_PADDING = DEFAULT_GEOMETRY.reservedHeight;
export const LINE_HEIGHT = DEFAULT_GEOMETRY.lineHeight;
export const MIN_VIEWPORT_LINES = 3;
export const MIN_VIEWPORT_HEIGHT = HEADER_AND_PADDING + MIN_VIEWPORT_LINES * LINE_HEIGHT; // 148px
export const HEIGHT_STEP = LINE_HEIGHT; // 28px (1 reading line per step)
export const TOP_STEP = 20;

function _runtimeStore() {
  try { return typeof localStorage !== 'undefined' ? localStorage : null; }
  catch { return null; }
}

function _resolveViewportOptions(options = {}) {
  const g = resolveGeometry(options.geometry || options);
  const minLines = Number.isSafeInteger(options.minLines) && options.minLines >= 1
    ? options.minLines
    : MIN_VIEWPORT_LINES;
  const minHeight = Number.isSafeInteger(options.minHeight) && options.minHeight >= 1
    ? options.minHeight
    : (g.reservedHeight + minLines * g.lineHeight);
  const maxHeight = Number.isSafeInteger(options.maxHeight) && options.maxHeight >= minHeight
    ? options.maxHeight
    : 4096;
  const fallbackHeight = Number.isFinite(options.fallbackHeight) && options.fallbackHeight > 0
    ? Math.floor(options.fallbackHeight)
    : g.fallbackHeight;
  return { geometry: g, minLines, minHeight, maxHeight, fallbackHeight };
}

/** Resolve safe effective viewport box { height, top, maxTop, minHeight, hostHeight }. */
export function resolveViewportBox(hostHeight, pref = { height: null, top: 0 }, options = {}) {
  const cfg = _resolveViewportOptions(options);
  const safeHost = Number.isFinite(hostHeight) && hostHeight > 0 ? Math.floor(hostHeight) : cfg.fallbackHeight;
  const minHeight = Math.min(safeHost, cfg.minHeight);
  const rawHeight = pref && pref.height !== null && pref.height !== undefined ? Math.floor(pref.height) : safeHost;
  const height = Math.max(minHeight, Math.min(safeHost, Number.isFinite(rawHeight) ? rawHeight : safeHost));
  const maxTop = Math.max(0, safeHost - height);
  const rawTop = pref && Number.isFinite(pref.top) ? Math.floor(pref.top) : 0;
  const top = Math.max(0, Math.min(maxTop, rawTop));
  return { height, top, maxTop, minHeight, hostHeight: safeHost };
}

/**
 * Persisted user viewport height and vertical offset settings.
 * Gracefully degrades to session memory if storage is unavailable or throws.
 */
export function createViewportSettings(options = {}) {
  const {
    storageKey = DEFAULT_VIEWPORT_STORAGE_KEY,
    preferenceStore,
  } = options;
  const cfg = _resolveViewportOptions(options);
  const key = typeof storageKey === 'string' && storageKey.length ? storageKey : DEFAULT_VIEWPORT_STORAGE_KEY;
  const validHeight = (value) => value === null
    || (Number.isSafeInteger(value) && value >= cfg.minHeight && value <= cfg.maxHeight);
  const validTop = (value) => Number.isSafeInteger(value) && value >= 0 && value <= cfg.maxHeight;

  let state = { height: null, top: 0 };
  let store = preferenceStore === undefined ? _runtimeStore() : preferenceStore;
  let persistence = 'session';
  try {
    if (!store || typeof store.getItem !== 'function' || typeof store.setItem !== 'function') store = null;
    if (store) {
      const raw = store.getItem(key);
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

  function persist() {
    if (!store) return;
    try { store.setItem(key, JSON.stringify(state)); }
    catch { store = null; persistence = 'session'; }
  }

  function save(next, hostHeight) {
    if (!next || typeof next !== 'object') return false;
    const box = resolveViewportBox(hostHeight, next, cfg);
    const storedHeight = box.height >= box.hostHeight ? null : box.height;
    const storedTop = storedHeight === null ? 0 : box.top;
    state = { height: storedHeight, top: storedTop };
    persist();
    return true;
  }

  function reset(hostHeight) {
    return save({ height: null, top: 0 }, hostHeight);
  }

  return {
    get() { return { ...state }; },
    persistence() { return persistence; },
    resolve(hostHeight) { return resolveViewportBox(hostHeight, state, cfg); },
    save,
    reset,
  };
}

/**
 * Headless two-step viewport editor state machine ('height' -> 'position').
 * ArrowUp/ArrowDown adjusts height or vertical offset; Enter advances/saves; Backspace goes back/cancels.
 */
export function createViewportEditor(options = {}) {
  const {
    settings = createViewportSettings(options),
    hostViewport,
    geometry = DEFAULT_GEOMETRY,
    minLines = MIN_VIEWPORT_LINES,
    heightStep,
    topStep = TOP_STEP,
    onChange = null,
    onDone = null,
  } = options;
  const g = resolveGeometry(geometry);
  const hStep = Number.isSafeInteger(heightStep) && heightStep >= 1 ? heightStep : g.lineHeight;
  const tStep = Number.isSafeInteger(topStep) && topStep >= 1 ? topStep : TOP_STEP;
  const boxOpts = { geometry: g, minLines };

  let host = hostViewport && Number.isFinite(hostViewport.width) && Number.isFinite(hostViewport.height)
    ? { width: Math.floor(hostViewport.width), height: Math.floor(hostViewport.height) }
    : getHostViewport(undefined, g);
  let mode = null; // null | 'height' | 'position'
  let saved = null;
  let draft = null;

  function buildSnapshot() {
    const active = mode !== null;
    const box = active
      ? resolveViewportBox(host.height, draft, boxOpts)
      : settings.resolve(host.height);
    const layout = layoutForViewport(host.width, box.height, g);
    const isHeight = mode === 'height';
    const title = !active ? '' : (isHeight ? '视窗高度' : '视窗位置');
    const sectionLabel = !active
      ? ''
      : isHeight
        ? `${box.height}px · ${layout.lines}行`
        : (box.maxTop > 0 ? `距顶 ${box.top}/${box.maxTop}px` : '已满屏');
    const guideLines = !active
      ? []
      : isHeight
        ? ['上/下滑：增减高度（每步1行）', '单击：下一步调位置', '双击：取消并恢复']
        : [box.maxTop > 0 ? '上/下滑：上下移动视窗' : '当前已满屏，无需移动位置', '单击：保存并生效', '双击：返回调高度'];
    return {
      active,
      mode,
      viewportEditing: active,
      viewportHeight: box.height,
      viewportTop: box.top,
      viewportMaxTop: box.maxTop,
      viewportMinHeight: box.minHeight,
      hostHeight: box.hostHeight,
      box,
      layout,
      title,
      sectionLabel,
      guideLines,
    };
  }

  function emit() {
    const snap = buildSnapshot();
    if (typeof onChange === 'function') onChange(snap);
    return snap;
  }

  function finish(commit) {
    if (!mode) return buildSnapshot();
    if (commit) {
      settings.save(draft, host.height);
    } else if (saved) {
      settings.save(saved, host.height);
    }
    mode = null;
    saved = null;
    draft = null;
    const snap = buildSnapshot();
    if (typeof onDone === 'function') onDone({ saved: Boolean(commit), ...snap });
    return snap;
  }

  return {
    settings,
    isActive() { return mode !== null; },
    getMode() { return mode; },
    getSnapshot: buildSnapshot,
    open(nextHost) {
      if (nextHost && Number.isFinite(nextHost.width) && Number.isFinite(nextHost.height)) {
        host = { width: Math.floor(nextHost.width), height: Math.floor(nextHost.height) };
      }
      saved = settings.get();
      const box = settings.resolve(host.height);
      draft = { height: box.height, top: box.top };
      mode = 'height';
      return emit();
    },
    setHostViewport(nextHost) {
      if (!nextHost || !Number.isFinite(nextHost.width) || !Number.isFinite(nextHost.height)) return buildSnapshot();
      host = { width: Math.floor(nextHost.width), height: Math.floor(nextHost.height) };
      if (mode) return emit();
      return buildSnapshot();
    },
    step(delta) {
      if (!mode || !Number.isFinite(delta) || delta === 0) return null;
      if (mode === 'height') {
        const change = delta < 0 ? hStep : -hStep;
        const box = resolveViewportBox(host.height, { height: draft.height + change, top: draft.top }, boxOpts);
        draft = { height: box.height, top: box.top };
      } else {
        const change = delta < 0 ? -tStep : tStep;
        const box = resolveViewportBox(host.height, { height: draft.height, top: draft.top + change }, boxOpts);
        draft = { height: box.height, top: box.top };
      }
      return emit();
    },
    confirm() {
      if (mode === 'height') {
        mode = 'position';
        return emit();
      }
      if (mode === 'position') return finish(true);
      return null;
    },
    back() {
      if (mode === 'position') {
        mode = 'height';
        return emit();
      }
      if (mode === 'height') return finish(false);
      return null;
    },
    cancel() {
      return finish(false);
    },
    handleKey(code) {
      if (!mode) return false;
      if (code === 'ArrowUp') { this.step(-1); return true; }
      if (code === 'ArrowDown') { this.step(1); return true; }
      if (code === 'Enter') { this.confirm(); return true; }
      if (code === 'Backspace') { this.back(); return true; }
      return false;
    },
  };
}
// Generated by rokid-ink-pager. SHA256 325d1b4caa468ff906dc64dd44418f632bf02e7e8bb9434e4fc4f7fcf794ae0a
