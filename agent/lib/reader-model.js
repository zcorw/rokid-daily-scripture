/** Pure reader model shared by the Agent Page and a future Widget host. */

const OPENING = new Set(Array.from("（〔［｛〈《「『【〘〖〝‘“«([{“"));
const CLOSING = new Set(Array.from("、。，．・：；？！‼⁇⁈⁉゛゜ヽヾゝゞ々ー〜～…‥’”）〕］｝〉》」』】〙〗〟»ァィゥェォッャュョヮヵヶぁぃぅぇぉっゃゅょゎ%‰℃°)]},.!?:;"));
let markPattern;
try { markPattern = new RegExp("\\p{Mark}", "u"); } catch { markPattern = null; }

function leap(year) {
  return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
}

function monthDays(year, month) {
  return [31, leap(year) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1];
}

export function isIsoDate(value) {
  if (typeof value !== "string" || !/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  return year >= 1 && month >= 1 && month <= 12 && day >= 1 && day <= monthDays(year, month);
}

function daysBeforeYear(year) {
  const previous = year - 1;
  return 365 * previous + Math.floor(previous / 4) - Math.floor(previous / 100) + Math.floor(previous / 400);
}

function iso(year, month, day) {
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/** Calendar arithmetic without UTC/local time conversion; invalid navigation returns null. */
export function shiftDate(value, deltaDays) {
  if (!isIsoDate(value) || !Number.isSafeInteger(deltaDays)) return null;
  const [year, month, day] = value.split("-").map(Number);
  let ordinal = daysBeforeYear(year) + day - 1;
  for (let current = 1; current < month; current++) ordinal += monthDays(year, current);
  const maximum = daysBeforeYear(10000) - 1;
  if (deltaDays < -ordinal || deltaDays > maximum - ordinal) return null;
  ordinal += deltaDays;
  let low = 1;
  let high = 9999;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (daysBeforeYear(middle) <= ordinal) low = middle;
    else high = middle - 1;
  }
  const resultYear = low;
  let remainder = ordinal - daysBeforeYear(resultYear);
  let resultMonth = 1;
  while (remainder >= monthDays(resultYear, resultMonth)) {
    remainder -= monthDays(resultYear, resultMonth++);
  }
  return iso(resultYear, resultMonth, remainder + 1);
}

/**
 * An explicit fixed UTC offset avoids unreliable local Date getters on some Ink hosts.
 * Without an offset, retain the host-local calendar behavior for existing callers.
 */
export function getLocalDate(now, utcOffsetMinutes) {
  try {
    const value = now === undefined ? Date.now() : now;
    if (typeof value !== "number" && !(value instanceof Date)) return null;
    const stamp = value instanceof Date ? value.getTime() : value;
    if (utcOffsetMinutes !== undefined) {
      if (!Number.isInteger(utcOffsetMinutes) || utcOffsetMinutes < -840 || utcOffsetMinutes > 840) return null;
      const result = new Date(stamp + utcOffsetMinutes * 60000).toISOString().slice(0, 10);
      return isIsoDate(result) ? result : null;
    }
    const current = new Date(stamp);
    const year = current.getFullYear();
    if (!Number.isInteger(year) || year < 1 || year > 9999) return null;
    const result = iso(year, current.getMonth() + 1, current.getDate());
    return isIsoDate(result) ? result : null;
  } catch {
    return null;
  }
}

function inRange(point, first, last) {
  return point >= first && point <= last;
}

// Explicit ranges keep the fallback usable on hosts without Intl.Segmenter or Unicode properties.
function combining(point) {
  return (markPattern !== null && markPattern.test(String.fromCodePoint(point)))
    || inRange(point, 0x0300, 0x036f) || inRange(point, 0x0483, 0x0489)
    || inRange(point, 0x0591, 0x05bd) || point === 0x05bf || inRange(point, 0x05c1, 0x05c2)
    || inRange(point, 0x0610, 0x061a) || inRange(point, 0x064b, 0x065f)
    || point === 0x0670 || inRange(point, 0x06d6, 0x06ed)
    || inRange(point, 0x1ab0, 0x1aff) || inRange(point, 0x1dc0, 0x1dff)
    || inRange(point, 0x20d0, 0x20ff) || inRange(point, 0xfe20, 0xfe2f)
    || inRange(point, 0x3099, 0x309a);
}

function extension(point) {
  return combining(point) || inRange(point, 0xfe00, 0xfe0f)
    || inRange(point, 0xe0100, 0xe01ef) || inRange(point, 0x1f3fb, 0x1f3ff)
    || inRange(point, 0xe0020, 0xe007f) || point === 0x20e3;
}

function regional(point) {
  return inRange(point, 0x1f1e6, 0x1f1ff);
}

function fallbackSegments(value) {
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
        && (extension(point) || point === 0x200d || lastPoint === 0x200d
          || (regional(point) && regionalCount % 2 === 1)))
    );
    if (attach) result[result.length - 1] += character;
    else result.push(character);
    regionalCount = regional(point) ? regionalCount + 1 : 0;
  }
  return result;
}

function segments(value) {
  try {
    if (typeof Intl !== "undefined" && typeof Intl.Segmenter === "function") {
      return Array.from(new Intl.Segmenter("ja", { granularity: "grapheme" }).segment(value), (part) => part.segment);
    }
  } catch {
    // Older or partially implemented hosts still preserve supported CJK/emoji clusters below.
  }
  return fallbackSegments(value);
}

function wide(point) {
  return inRange(point, 0x1100, 0x115f)
    || point === 0x00b0 || point === 0x00b7 || point === 0x00d7 || point === 0x00f7
    || inRange(point, 0x2013, 0x2015) || inRange(point, 0x2018, 0x201f)
    || point === 0x2025 || point === 0x2026 || point === 0x203b
    || inRange(point, 0x2190, 0x2199)
    || point === 0x2329 || point === 0x232a
    || inRange(point, 0x2e80, 0xa4cf) || inRange(point, 0xac00, 0xd7a3)
    || inRange(point, 0xf900, 0xfaff) || inRange(point, 0xfe10, 0xfe19)
    || inRange(point, 0xfe30, 0xfe6f) || inRange(point, 0xff01, 0xff60)
    || inRange(point, 0xffe0, 0xffe6) || inRange(point, 0x20000, 0x3fffd);
}

function emoji(point) {
  return inRange(point, 0x1f000, 0x1faff) || inRange(point, 0x2600, 0x27bf);
}

function width(value) {
  const points = Array.from(value, (character) => character.codePointAt(0));
  if (points.some(emoji) || points.includes(0x20e3)) return 2;
  let result = 0;
  for (const point of points) {
    if (extension(point) || point === 0x200d || point === 0x200b || point === 0x2060 || point === 0xfeff) continue;
    result += point === 0x09 ? 4 : wide(point) ? 2 : 1;
  }
  return result;
}

function lineBreak(value) {
  return value === "\n" || value === "\r" || value === "\r\n";
}

export function wrap(value, capacity) {
  const tokens = segments(value);
  const result = [];
  let start = 0;
  while (start < tokens.length) {
    let end = start;
    let used = 0;
    let explicitBreak = false;
    while (end < tokens.length) {
      if (lineBreak(tokens[end])) {
        end++;
        explicitBreak = true;
        break;
      }
      const size = width(tokens[end]);
      if (size > capacity) throw new RangeError("A grapheme exceeds the configured line width");
      if (used + size > capacity) break;
      used += size;
      end++;
    }
    if (!explicitBreak && end < tokens.length) {
      // Prefer a legal boundary and keep multi-digit numbers/markers like [50] intact.
      let candidate = end;
      while (candidate > start && (OPENING.has(tokens[candidate - 1]) || CLOSING.has(tokens[candidate])
        || (/^[0-9]$/.test(tokens[candidate - 1]) && /^[0-9]$/.test(tokens[candidate])))) candidate--;
      if (candidate > start) end = candidate;
    }
    if (end === start) throw new RangeError("Unable to advance the reader line");
    result.push(tokens.slice(start, end).join(""));
    start = end;
  }
  return result;
}

function nonempty(value) {
  return typeof value === "string" && value.trim().length > 0;
}

function validate(record) {
  if (!record || typeof record !== "object" || Array.isArray(record)
    || record.schema_version !== 1 || !isIsoDate(record.date) || !nonempty(record.language)
    || !record.scripture || !nonempty(record.scripture.text) || !nonempty(record.scripture.reference)
    || (record.scripture.reference_note !== undefined && typeof record.scripture.reference_note !== "string")
    || !record.commentary || !Array.isArray(record.commentary.paragraphs) || !record.commentary.paragraphs.length
    || !record.commentary.paragraphs.every((paragraph) => paragraph && nonempty(paragraph.text))) {
    throw new TypeError("Invalid daily scripture record");
  }
}

/**
 * columns counts fullwidth CJK cells, with Latin letters approximately half a cell.
 * text and lines retain every original character, including explicit line terminators.
 * Width is a reading estimate, not a substitute for the host font's measured layout.
 */
export function buildReadingPages(record, { columns = 20, lines = 4 } = {}) {
  validate(record);
  if (!Number.isSafeInteger(columns) || columns < 1 || columns > 1000
    || !Number.isSafeInteger(lines) || lines < 1 || lines > 1000) {
    throw new RangeError("Reader columns and lines must be integers from 1 to 1000");
  }
  const groups = [
    { section: "经文", sectionKey: "scripture", paragraphIndex: 0, text: record.scripture.text },
    { section: "出处", sectionKey: "reference", paragraphIndex: 0,
      text: record.scripture.reference + (record.scripture.reference_note || "") },
    ...record.commentary.paragraphs.map((paragraph, paragraphIndex) => ({
      section: "解说", sectionKey: "commentary", paragraphIndex, text: paragraph.text,
    })),
  ];
  const pages = [];
  for (const group of groups) {
    const wrapped = wrap(group.text, columns * 2);
    for (let start = 0; start < wrapped.length; start += lines) {
      const pageLines = wrapped.slice(start, start + lines);
      pages.push({ section: group.section, sectionKey: group.sectionKey, paragraphIndex: group.paragraphIndex,
        text: pageLines.join(""), lines: pageLines });
    }
  }
  return pages;
}
