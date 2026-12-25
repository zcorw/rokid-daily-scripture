/** Pure reader model shared by the Agent Page and a future Widget host. */
import { paginateSections, wrapLines } from './ink-pager.js';

function leap(year) {
  return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
}

function monthDays(year, month) {
  return [31, leap(year) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1];
}

export function isIsoDate(value) {
  if (typeof value !== 'string' || !/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(value)) return false;
  const [year, month, day] = value.split('-').map(Number);
  return year >= 1 && month >= 1 && month <= 12 && day >= 1 && day <= monthDays(year, month);
}

function daysBeforeYear(year) {
  const previous = year - 1;
  return 365 * previous + Math.floor(previous / 4) - Math.floor(previous / 100) + Math.floor(previous / 400);
}

function iso(year, month, day) {
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/** Calendar arithmetic without UTC/local time conversion; invalid navigation returns null. */
export function shiftDate(value, deltaDays) {
  if (!isIsoDate(value) || !Number.isSafeInteger(deltaDays)) return null;
  const [year, month, day] = value.split('-').map(Number);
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
    if (typeof value !== 'number' && !(value instanceof Date)) return null;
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

export function wrap(value, capacity) {
  return wrapLines(value, capacity);
}

function nonempty(value) {
  return typeof value === 'string' && value.trim().length > 0;
}

function validate(record) {
  if (!record || typeof record !== 'object' || Array.isArray(record)
    || record.schema_version !== 1 || !isIsoDate(record.date) || !nonempty(record.language)
    || !record.scripture || !nonempty(record.scripture.text) || !nonempty(record.scripture.reference)
    || (record.scripture.reference_note !== undefined && typeof record.scripture.reference_note !== 'string')
    || !record.commentary || !Array.isArray(record.commentary.paragraphs) || !record.commentary.paragraphs.length
    || !record.commentary.paragraphs.every((paragraph) => paragraph && nonempty(paragraph.text))) {
    throw new TypeError('Invalid daily scripture record');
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
    throw new RangeError('Reader columns and lines must be integers from 1 to 1000');
  }
  const sections = [
    { key: 'scripture', label: '经文', paragraphIndex: 0, text: record.scripture.text },
    {
      key: 'reference',
      label: '出处',
      paragraphIndex: 0,
      text: record.scripture.reference + (record.scripture.reference_note || ''),
    },
    ...record.commentary.paragraphs.map((paragraph, paragraphIndex) => ({
      key: 'commentary',
      label: '解说',
      paragraphIndex,
      text: paragraph.text,
    })),
  ];
  return paginateSections(sections, { columns, lines }).map((page) => ({
    section: page.sectionLabel,
    sectionKey: page.sectionKey,
    paragraphIndex: page.paragraphIndex,
    text: page.text,
    lines: page.lines,
    start_utf16: page.start_utf16,
    end_utf16: page.end_utf16,
  }));
}
