import { isIsoDate, shiftDate } from './reader-model.js';

const DIGITS = { 零: 0, 〇: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
const UNITS = { 十: 10, 百: 100, 千: 1000, 万: 10000 };
const NUMBER = '[0-9零〇一二两三四五六七八九十百千万]+';
const RELATIVE = { 今天: 0, 今日: 0, 昨天: -1, 昨日: -1, 前天: -2, 明天: 1, 明日: 1, 后天: 2 };

function failure(message) {
  return { ok: false, message };
}

function number(value, isYear = false) {
  if (/^[0-9]+$/.test(value)) {
    return (isYear ? value.length === 4 : value.length <= 2) ? Number(value) : null;
  }
  if (!/[十百千万]/.test(value)) {
    const characters = Array.from(value);
    if ((isYear && characters.length !== 4) || (!isYear && characters.length !== 1)) return null;
    if (!characters.every((character) => DIGITS[character] !== undefined)) return null;
    return Number(characters.map((character) => DIGITS[character]).join(''));
  }
  let total = 0;
  let pending = null;
  let lastUnit = Infinity;
  for (const character of Array.from(value)) {
    if (DIGITS[character] !== undefined) {
      const digit = DIGITS[character];
      if (digit === 0) {
        if (pending !== null || lastUnit === Infinity) return null;
        continue;
      }
      if (pending !== null) return null;
      pending = digit;
    } else if (UNITS[character] !== undefined) {
      const unit = UNITS[character];
      if (unit >= lastUnit || (pending === null && (unit !== 10 || total !== 0))) return null;
      total += (pending === null ? 1 : pending) * unit;
      pending = null;
      lastUnit = unit;
    } else return null;
  }
  const result = total + (pending === null ? 0 : pending);
  return isYear && result < 1000 ? null : result;
}

function makeDate(year, month, day) {
  if (![year, month, day].every(Number.isInteger)) return null;
  const result = `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  return isIsoDate(result) ? result : null;
}

/**
 * Parse one calendar date from a spoken date/short request. Relative dates are
 * anchored only to todayISO supplied by the configured clock, never navigation.
 * Ambiguous, partial and impossible dates produce a displayable error message.
 */
export function parseSpokenDate(text, todayISO) {
  if (typeof text !== 'string' || !text.trim()) return failure('没有听清日期，请说“今天”或“十二月五日”。');
  if (text.length > 1000) return failure('日期语句过长，请只说一个日期。');
  const input = text.replace(/[０-９]/g, (character) => String(character.charCodeAt(0) - 0xff10))
    .replace(/／/g, '/').replace(/[－–—]/g, '-')
    .replace(/[\s，,。！？!?、；;：:（）()「」『』“”‘’]/g, '');
  if (/公元前|西元前|(^|[^0-9])-[0-9]{4}[-/]/.test(input)) {
    return failure('仅支持公元0001年至9999年的有效日期。');
  }
  if (/去年|明年|前年|后年|上个月|下个月|本月|下月|上月/.test(input)) {
    return failure('请明确说出完整年份和月日，例如“二零二六年十二月五日”。');
  }
  const anchored = isIsoDate(todayISO);
  const spans = [];
  const candidates = [];
  let error = '';
  const overlaps = (start, end) => spans.some((span) => start < span.end && end > span.start);
  function add(start, end, value, message = '这个日期不存在，请检查年份、月份和日期。') {
    spans.push({ start, end });
    if (value === null) error = error || message;
    else candidates.push(value);
  }

  // Collect full years first, so their embedded month/day is not inferred twice.
  const separated = /([0-9]+)([-/])([0-9]+)([-/])([0-9]+)/g;
  for (const match of input.matchAll(separated)) {
    const value = match[2] === match[4]
      ? makeDate(number(match[1], true), number(match[3]), number(match[5])) : null;
    add(match.index, match.index + match[0].length, value);
  }
  const full = new RegExp(`(${NUMBER})年(${NUMBER})月(${NUMBER})[日号號]`, 'g');
  for (const match of input.matchAll(full)) {
    if (overlaps(match.index, match.index + match[0].length)) continue;
    add(match.index, match.index + match[0].length,
      makeDate(number(match[1], true), number(match[2]), number(match[3])));
  }
  const monthDay = new RegExp(`(${NUMBER})月(${NUMBER})[日号號]`, 'g');
  for (const match of input.matchAll(monthDay)) {
    if (overlaps(match.index, match.index + match[0].length)) continue;
    add(match.index, match.index + match[0].length,
      anchored ? makeDate(Number(todayISO.slice(0, 4)), number(match[1]), number(match[2])) : null,
      '当前日期不可用，请说出完整年份、月份和日期。');
  }
  const relative = /今天|今日|昨天|昨日|前天|明天|明日|后天/g;
  for (const match of input.matchAll(relative)) {
    add(match.index, match.index + match[0].length,
      anchored ? shiftDate(todayISO, RELATIVE[match[0]]) : null,
      anchored ? '这个相对日期超出了支持的年份范围。' : '当前日期不可用，请说出完整年份、月份和日期。');
  }
  // A recognized date cannot hide an additional unfinished date or date range.
  let remainder = '';
  for (let index = 0; index < input.length; index++) {
    remainder += spans.some((span) => index >= span.start && index < span.end) ? ' ' : input[index];
  }
  if (new RegExp(`${NUMBER}[年月日号號]`).test(remainder)
    || /[0-9]+[-/][0-9]+/.test(remainder)) {
    return failure('日期没有说完整，或包含多个日期。请只说一个完整日期。');
  }
  if (error) return failure(error);
  const unique = Array.from(new Set(candidates));
  if (unique.length > 1) return failure('听到了多个不同日期，请只说一个日期。');
  if (unique.length === 0) return failure('没有识别到完整日期，请说“今天”“十二月五日”或“2026年12月5日”。');
  return { ok: true, date: unique[0] };
}
