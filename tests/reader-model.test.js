import test from "node:test";
import assert from "node:assert/strict";
import { isIsoDate, shiftDate, getLocalDate, buildReadingPages } from "../agent/lib/reader-model.js";

// All fixture text is self-authored. No publication content is embedded in tests.
function record(overrides = {}) {
  return {
    schema_version: 1, date: "2026-12-07", language: "ja", date_label: "テストの日付",
    scripture: { text: "これは自作の試験文です。", reference: "架空 1:1", reference_note: "，注記" },
    commentary: { paragraphs: [{ text: "第一の解説段落です。" }, { text: "第二の解説段落です。" }] },
    ...overrides,
  };
}

function recombine(pages, sectionKey, paragraphIndex = 0) {
  return pages.filter((page) => page.sectionKey === sectionKey && page.paragraphIndex === paragraphIndex)
    .map((page) => page.text).join("");
}

test("strict ISO validation covers Gregorian century and year limits", () => {
  for (const value of ["0001-01-01", "0096-02-29", "2000-02-29", "2024-02-29", "2026-12-31", "9999-12-31"]) {
    assert.equal(isIsoDate(value), true, value);
  }
  for (const value of [null, 20261207, "", "2026-1-01", "2026-01-01\n", "２０２６-01-01", "0000-01-01", "1900-02-29", "2026-02-29", "2026-04-31", "2026-00-01", "2026-13-01"]) {
    assert.equal(isIsoDate(value), false, String(value));
  }
});

test("calendar navigation handles leap days, centuries and extreme boundaries", () => {
  for (const [input, delta, expected] of [
    ["2026-01-31", 1, "2026-02-01"], ["2026-03-01", -1, "2026-02-28"],
    ["2024-02-28", 1, "2024-02-29"], ["2024-03-01", -1, "2024-02-29"],
    ["1900-02-28", 1, "1900-03-01"], ["2000-02-28", 1, "2000-02-29"],
    ["0099-12-31", 1, "0100-01-01"], ["2026-12-31", 1, "2027-01-01"],
    ["0001-01-01", 3652058, "9999-12-31"], ["9999-12-31", -3652058, "0001-01-01"],
    ["2026-12-07", 0, "2026-12-07"],
  ]) assert.equal(shiftDate(input, delta), expected, `${input} ${delta}`);
  for (const [input, delta] of [["0001-01-01", -1], ["9999-12-31", 1], ["2026-02-29", 1], ["2026-12-07", 0.5], ["2026-12-07", Infinity], ["2026-12-07", Number.MAX_SAFE_INTEGER]]) {
    assert.equal(shiftDate(input, delta), null);
  }
});

test("large calendar shifts round trip without timezone or year-99 conversion", () => {
  for (const date of ["0001-03-01", "0096-02-29", "1600-06-19", "2026-12-07", "9990-11-15"]) {
    for (const shift of [-2000, -366, -1, 1, 366, 2000]) {
      const moved = shiftDate(date, shift);
      if (moved) assert.equal(shiftDate(moved, -shift), date);
    }
  }
});

test("local date uses local getters and returns null for unusable input or clock", () => {
  const now = new Date(2026, 11, 7, 23, 59, 59);
  assert.equal(getLocalDate(now), "2026-12-07");
  assert.equal(getLocalDate(now.getTime()), "2026-12-07");
  for (const bad of [null, "2026-12-07", NaN, Infinity, new Date(NaN), {}]) assert.equal(getLocalDate(bad), null);
  const original = Date.now;
  try {
    Date.now = () => { throw new Error("clock unavailable"); };
    assert.equal(getLocalDate(), null);
  } finally { Date.now = original; }
});

test("explicit UTC offsets cross midnight, year boundaries and leap days correctly", () => {
  for (const [stamp, offset, expected] of [
    ["2026-12-07T12:20:18.341Z", 540, "2026-12-07"],
    ["2026-12-07T15:00:00.000Z", 540, "2026-12-08"],
    ["2026-12-31T18:00:00.000Z", 540, "2027-01-01"],
    ["2026-01-01T05:00:00.000Z", -600, "2025-12-31"],
    ["2024-02-28T20:00:00.000Z", 540, "2024-02-29"],
    ["2024-03-01T00:00:00.000Z", -60, "2024-02-29"],
    ["2026-12-07T00:00:00.000Z", 0, "2026-12-07"],
    ["2026-12-07T12:00:00.000Z", 840, "2026-12-08"],
    ["2026-12-07T12:00:00.000Z", -840, "2026-12-06"],
  ]) assert.equal(getLocalDate(Date.parse(stamp), offset), expected, `${stamp} offset ${offset}`);
  assert.equal(getLocalDate(new Date("2026-12-07T15:00:00Z"), 540), "2026-12-08");
});

test("explicit offset bypasses broken native local Date getters", () => {
  const RealDate = Date;
  class BrokenLocalDate extends RealDate {
    getFullYear() { return 2061; }
    getMonth() { return 0; }
    getDate() { return 23; }
  }
  try {
    globalThis.Date = BrokenLocalDate;
    const stamp = 1796646018341;
    assert.equal(getLocalDate(stamp, 540), "2026-12-07");
    assert.equal(getLocalDate(stamp), "2061-01-23");
  } finally { globalThis.Date = RealDate; }
});

test("unsupported UTC offsets and invalid or out-of-range dates return null", () => {
  const now = Date.parse("2026-12-07T12:00:00Z");
  for (const offset of [-841, 841, 1.5, NaN, Infinity, "540", null, {}]) {
    assert.equal(getLocalDate(now, offset), null, String(offset));
  }
  for (const invalid of [NaN, Infinity, new Date(NaN), null, "invalid"]) assert.equal(getLocalDate(invalid, 540), null);
  assert.equal(getLocalDate(Date.parse("0001-01-01T00:00:00Z"), -1), null);
  assert.equal(getLocalDate(Date.parse("9999-12-31T23:59:59Z"), 1), null);
});

test("section order and paragraph boundaries survive pagination exactly", () => {
  const source = record();
  const pages = buildReadingPages(source, { columns: 5, lines: 2 });
  assert.equal(recombine(pages, "scripture"), source.scripture.text);
  assert.equal(recombine(pages, "reference"), source.scripture.reference + source.scripture.reference_note);
  for (let i = 0; i < source.commentary.paragraphs.length; i++) {
    assert.equal(recombine(pages, "commentary", i), source.commentary.paragraphs[i].text);
  }
  const sections = pages.map((page) => `${page.sectionKey}:${page.paragraphIndex}`);
  assert.equal(sections[0], "scripture:0");
  assert(sections.indexOf("reference:0") > sections.indexOf("scripture:0"));
  assert(sections.indexOf("commentary:0") > sections.indexOf("reference:0"));
  assert(sections.indexOf("commentary:1") > sections.indexOf("commentary:0"));
  assert(pages.every((page) => page.lines.length >= 1 && page.lines.length <= 2 && page.text === page.lines.join("")));
});

test("long Japanese content never disappears and CJK line budgets are respected", () => {
  const text = "自作文章の表示試験を続けます。異なる長さの文でも順序を守ります。".repeat(50);
  const source = record({ scripture: { text, reference: "架空の本 2:3" } });
  const pages = buildReadingPages(source);
  assert.equal(recombine(pages, "scripture"), text);
  assert(pages.filter((page) => page.sectionKey === "scripture").length >= Math.ceil(Array.from(text).length / (20 * 4)));
  for (const page of pages) {
    assert(page.lines.length <= 4);
    for (const line of page.lines) assert(Array.from(line).length <= 40);
  }
});

test("mixed Latin uses approximately half a CJK column", () => {
  const source = record({ scripture: { text: "ABCD日本", reference: "Test 1:1" } });
  const pages = buildReadingPages(source, { columns: 2, lines: 1 }).filter((page) => page.sectionKey === "scripture");
  assert.deepEqual(pages.map((page) => page.text), ["ABCD", "日本"]);
});

test("explicit newlines, blank lines, spaces and CRLF reconstruct unchanged", () => {
  const text = "  自作\r\n\r\n文章\n次の行\r末尾  \n";
  const source = record({ scripture: { text, reference: "架空 1:1" } });
  const pages = buildReadingPages(source, { columns: 3, lines: 2 });
  assert.equal(recombine(pages, "scripture"), text);
  for (const page of pages) for (const line of page.lines) {
    const display = line.replace(/(?:\r\n|\r|\n)$/, "");
    assert.doesNotMatch(display, /[\r\n]/);
  }
});

test("Japanese punctuation chooses a legal boundary when room permits", () => {
  const source = record({ scripture: { text: "あいうえお。かき「くけこ」さしす。", reference: "架空 1:1" } });
  const pages = buildReadingPages(source, { columns: 5, lines: 1 }).filter((page) => page.sectionKey === "scripture");
  assert.equal(pages[0].text, "あいうえ");
  for (const page of pages) {
    assert.doesNotMatch(page.text, /^[。、」]/);
    assert.doesNotMatch(page.text, /[「（]$/);
  }
  assert.equal(pages.map((page) => page.text).join(""), source.scripture.text);
});

test("emoji, flags, combining kana and accented graphemes remain intact", () => {
  const clusters = ["👨‍👩‍👧‍👦", "🇯🇵", "👍🏽", "か\u3099", "e\u0301", "1️⃣"];
  const text = clusters.join("");
  const source = record({ scripture: { text, reference: "架空 1:1" } });
  const pages = buildReadingPages(source, { columns: 1, lines: 1 }).filter((page) => page.sectionKey === "scripture");
  assert.deepEqual(pages.map((page) => page.text), clusters);
  assert.equal(pages.map((page) => page.text).join(""), text);
});

test("fallback without Intl.Segmenter retains emoji and combining graphemes", () => {
  const original = Intl.Segmenter;
  try {
    Intl.Segmenter = undefined;
    const clusters = ["👩🏽‍💻", "🇺🇸", "か\u3099", "e\u0301", "1️⃣", "क\u093e"];
    const source = record({ scripture: { text: clusters.join(""), reference: "架空 1:1" } });
    const pages = buildReadingPages(source, { columns: 1, lines: 1 }).filter((page) => page.sectionKey === "scripture");
    assert.deepEqual(pages.map((page) => page.text), clusters);
  } finally { Intl.Segmenter = original; }
});

test("invalid records and width budgets fail explicitly", () => {
  const invalid = [null, {}, record({ date: "2026-02-29" }), record({ schema_version: 2 }),
    record({ language: "" }), record({ scripture: { text: "", reference: "架空" } }),
    record({ scripture: { text: "自作", reference: "架空", reference_note: 1 } }),
    record({ commentary: { paragraphs: [] } }), record({ commentary: { paragraphs: [{ text: "  " }] } })];
  for (const source of invalid) assert.throws(() => buildReadingPages(source), TypeError);
  for (const options of [{ columns: 0 }, { columns: 1.5 }, { columns: Infinity }, { columns: 1001 }, { lines: 0 }, { lines: -1 }]) {
    assert.throws(() => buildReadingPages(record(), options), RangeError);
  }
  const source = record({ scripture: { text: "\t自作", reference: "架空" } });
  assert.throws(() => buildReadingPages(source, { columns: 1 }), /exceeds/);
});

test("an oversized indivisible fallback cluster fails instead of looping or discarding it", () => {
  const original = Intl.Segmenter;
  try {
    Intl.Segmenter = undefined;
    const source = record({ scripture: { text: "A\u200dB\u200dC", reference: "架空" } });
    assert.throws(() => buildReadingPages(source, { columns: 1 }), /grapheme exceeds/);
  } finally { Intl.Segmenter = original; }
});

test("East Asian wide punctuation (ellipsis, dashes, curly quotes, middle dot) counts as fullwidth to prevent line overflow", () => {
  // Regression for CJK font rendering of …… / —— / “” / · exceeding container width and overlapping line 2.
  const samples = [
    "あいうえおかきくけこさしすせそたちつてと，……なにぬねの。",
    "“中文弯引号测试”——加上破折号与间隔号·看看单行会不会超出列宽。",
  ];
  for (const text of samples) {
    const source = record({ scripture: { text, reference: "架空 1:1" } });
    const pages = buildReadingPages(source, { columns: 21, lines: 10 }).filter((p) => p.sectionKey === "scripture");
    assert.equal(pages.map((p) => p.text).join(""), text, "no character lost");
    for (const page of pages) {
      for (const line of page.lines) {
        assert(Array.from(line).length <= 21, `line exceeded 21 fullwidth chars (${Array.from(line).length}): ${line}`);
      }
    }
  }
});
