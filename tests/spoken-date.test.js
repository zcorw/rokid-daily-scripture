import test from 'node:test';
import assert from 'node:assert/strict';
import { parseSpokenDate } from '../agent/lib/spoken-date.js';

const today = '2026-12-08';
const success = (text, date, anchor = today) => assert.deepEqual(parseSpokenDate(text, anchor), { ok: true, date }, text);
function rejected(text, anchor) {
  if (arguments.length === 1) anchor = today;
  const result = parseSpokenDate(text, anchor);
  assert.equal(result.ok, false, String(text));
  assert.equal(typeof result.message, 'string');
  assert(result.message.length > 0);
}

test('relative date vocabulary is anchored to supplied today', () => {
  for (const word of ['今天', '今日', '请查看今天的经文']) success(word, today);
  for (const word of ['昨天', '昨日']) success(word, '2026-12-07');
  success('前天的经文', '2026-12-06');
  for (const word of ['明天', '明日']) success(word, '2026-12-09');
  success('后天', '2026-12-10');
});

test('relative dates cross year boundaries and leap days', () => {
  success('昨天', '2025-12-31', '2026-01-01');
  success('明天', '2027-01-01', '2026-12-31');
  success('明日', '2024-02-29', '2024-02-28');
  success('前天', '2024-02-28', '2024-03-01');
  rejected('昨天', '0001-01-01');
  rejected('后天', '9999-12-31');
});

test('ISO and slash dates accept request text, spacing and Chinese punctuation', () => {
  success('2026-12-05', '2026-12-05');
  success('查看 2026 / 12 / 5 的经文。', '2026-12-05');
  success('请查看，2026-12-05，的经文！', '2026-12-05');
  success('２０２６／１２／０５', '2026-12-05');
  success('0001-01-01', '0001-01-01');
  rejected('2026/12-05');
  rejected('12026-12-05');
  rejected('2026-00012-0005');
});

test('Chinese and Japanese year-month-day syntax with Arabic digits', () => {
  success('查看2026年12月5日的经文', '2026-12-05');
  success('2026 年，12 月，5 号', '2026-12-05');
  success('2026年12月5日を見たい', '2026-12-05');
  success('12月5号', '2026-12-05');
  success('1月1日', '2027-01-01', '2027-12-31');
});

test('common Chinese numerals retain a clear calendar interpretation', () => {
  success('二〇二六年十二月五日', '2026-12-05');
  success('二零二六年十二月五号', '2026-12-05');
  success('二千零二十六年十二月二十五日', '2026-12-25');
  success('十二月三十一日', '2026-12-31');
  success('二月二十九日', '2024-02-29', '2024-01-01');
  success('两月五号', '2026-02-05');
  rejected('二六年十二月五日');
  rejected('二零2六年十二月五日');
  rejected('十十月五日');
});

test('impossible dates and out-of-range years never become replacement dates', () => {
  for (const text of ['2026年2月29日', '2026年4月31日', '2026年13月1日', '2026年0月1日',
    '2026年12月0号', '0000-01-01', '10000年1月1日', '一万年一月一日', '1900年2月29日',
    '-0001-01-01', '公元前2026年12月5日']) rejected(text);
  success('2000年2月29日', '2000-02-29');
});

test('multiple conflicting dates and unfinished date ranges are rejected', () => {
  for (const text of ['今天和昨天', '今天2026年12月5日', '12月5日或12月6日',
    '12月5日到7日', '今天十二月', '2026年12月', '12月', '5日', '2026-12',
    '查看2026年12月5日和明年1月1日', '去年十二月五日']) rejected(text);
});

test('repeated references to the same date are unambiguous', () => {
  success('今天，今日', today);
  success('2026年12月5日，也就是2026-12-05', '2026-12-05');
  success('今天2026年12月8日', today);
});

test('unavailable today only blocks relative or yearless inputs', () => {
  for (const anchor of [undefined, null, '2026-02-29', 'bad-clock']) {
    rejected('今天', anchor);
    rejected('十二月五日', anchor);
    success('2026年12月5日', '2026-12-05', anchor);
  }
});

test('arbitrary digits, missing speech and excessive requests do not invent dates', () => {
  for (const text of [undefined, null, 20261205, '', '  ', '查看经文', '编号20261205',
    '1234567890', '文字'.repeat(600)]) rejected(text);
  success('查看12月5日的经文第2段，共有23页', '2026-12-05');
});
