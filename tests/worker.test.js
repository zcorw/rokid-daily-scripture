import test from "node:test";
import assert from "node:assert/strict";
import worker, { isIsoDate } from "../src/index.js";

// All content in this fixture is invented for testing, not copied from a publication.
function fixture(date = "2026-01-01") {
  return {
    schema_version: 1,
    date,
    language: "ja",
    date_label: "1月1日，木曜日",
    scripture: { text: "これは自作のテスト文です。", reference: "架空の書 1:1" },
    commentary: { paragraphs: [
      { text: "第一段落。", xhtml: "<p>第一段落。</p>" },
      { text: "第二段落。", xhtml: "<p>第二段落。</p>" },
    ] },
    source: { title: "自作テスト資料" },
  };
}

const request = (query, init) => new Request(`https://example.test/${query}`, init);
const valueEnv = (value) => ({ SCRIPTURE_KV: { async get() { return value; } } });

test("strict Gregorian dates include leap centuries and years below 100", () => {
  for (const date of ["2026-01-01", "2026-12-31", "2024-02-29", "2000-02-29", "0001-01-01", "0096-02-29", "9999-12-31"]) {
    assert.equal(isIsoDate(date), true, date);
  }
  for (const date of ["2026-02-29", "1900-02-29", "0000-01-01", "2026-04-31", "2026-13-01", "2026-00-01", "2026-01-00", "26-01-01", "2026-1-01", "2026-01-1", "2026-01-01T00:00:00Z", " 2026-01-01", "2026-01-01\n", "２０２６-01-01", null]) {
    assert.equal(isIsoDate(date), false, String(date));
  }
});

test("returns original structured content and looks up the exact ISO key as text", async () => {
  const original = fixture();
  const calls = [];
  const response = await worker.fetch(request("?date=2026-01-01"), {
    SCRIPTURE_KV: { async get(...args) { calls.push(args); return JSON.stringify(original); } },
  });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), original);
  assert.deepEqual(calls, [["2026-01-01", { type: "text" }]]);
  assert.equal(response.headers.get("Content-Type"), "application/json; charset=utf-8");
  assert.equal(response.headers.get("Cache-Control"), "no-store");
  assert.equal(response.headers.get('Access-Control-Allow-Origin'), '*');
});

test("month end and next month return their own records", async () => {
  const records = new Map(["2026-01-31", "2026-02-01", "2026-12-31"].map((date) => [date, fixture(date)]));
  const env = { SCRIPTURE_KV: { async get(key) { return records.has(key) ? JSON.stringify(records.get(key)) : null; } } };
  for (const date of records.keys()) {
    const response = await worker.fetch(request(`?date=${date}`), env);
    assert.equal(response.status, 200);
    assert.equal((await response.json()).date, date);
  }
});

test("missing, duplicate, empty, impossible or malformed dates fail before any KV read", async () => {
  let reads = 0;
  const env = { SCRIPTURE_KV: { async get() { reads++; throw new Error("must not read"); } } };
  for (const query of ["", "?date=", "?date=2026-01-01&date=2026-01-02", "?date=2026-02-29", "?date=2026-04-31", "?date=2026-1-01", "?date=2026-01-01%0A"]) {
    const response = await worker.fetch(request(query), env);
    assert.equal(response.status, 400, query);
    assert.equal((await response.json()).error.code, "INVALID_DATE");
  }
  assert.equal(reads, 0);
});

test("valid absent date differs from invalid date", async () => {
  const response = await worker.fetch(request("?date=2027-01-01"), valueEnv(null));
  assert.equal(response.status, 404);
  assert.deepEqual(await response.json(), {
    error: { code: "NO_DATA", message: "No daily scripture is available for this date." },
    date: "2027-01-01",
  });
});

test("missing KV binding is an explicit unavailable response", async () => {
  for (const env of [undefined, {}, { SCRIPTURE_KV: {} }]) {
    const response = await worker.fetch(request("?date=2026-01-01"), env);
    assert.equal(response.status, 503);
    assert.equal((await response.json()).error.code, "KV_UNAVAILABLE");
  }
});

test("KV read failure returns 503 without leaking the underlying error", async () => {
  const response = await worker.fetch(request("?date=2026-01-01"), {
    SCRIPTURE_KV: { async get() { throw new Error("secret-token-and-internal-path"); } },
  });
  assert.equal(response.status, 503);
  const body = await response.text();
  assert.equal(JSON.parse(body).error.code, "KV_READ_FAILED");
  assert.doesNotMatch(body, /secret-token|internal-path/);
});

test("corrupt, mismatched or incomplete stored content returns 502", async () => {
  const incomplete = fixture();
  incomplete.commentary.paragraphs = [];
  const wrongVersion = { ...fixture(), schema_version: 2 };
  for (const value of ["{broken", "null", "[]", "{}", "", JSON.stringify(fixture("2026-01-02")), JSON.stringify(incomplete), JSON.stringify(wrongVersion), undefined, fixture()]) {
    const response = await worker.fetch(request("?date=2026-01-01"), valueEnv(value));
    assert.equal(response.status, 502, String(value));
    assert.equal((await response.json()).error.code, "INVALID_DATA");
  }
});

test("unsupported methods return 405 and an Allow header", async () => {
  const response = await worker.fetch(request("?date=2026-01-01", { method: "POST" }), {});
  assert.equal(response.status, 405);
  assert.equal(response.headers.get("Allow"), "GET");
  assert.equal((await response.json()).error.code, "METHOD_NOT_ALLOWED");
});

test("unknown paths return JSON 404", async () => {
  const response = await worker.fetch(new Request("https://example.test/unknown?date=2026-01-01"), {});
  assert.equal(response.status, 404);
  assert.equal((await response.json()).error.code, "NOT_FOUND");
});

function bilingual(date = '2026-01-01') {
  const chinese = { ...fixture(date), language: 'zh-CN', date_label: '1月1日星期四',
    scripture: { text: '这是一句自创的测试文字。', reference: '虚构书 1:1' } };
  return { schema_version: 2, date, locales: { ja: fixture(date), 'zh-CN': chinese } };
}

test('one ISO KV key selects source Chinese or Japanese; omitted language stays Japanese', async () => {
  const record = bilingual(); const reads = [];
  const env = { SCRIPTURE_KV: { async get(key) { reads.push(key); return JSON.stringify(record); } } };
  for (const lang of [undefined, 'ja', 'zh-CN']) {
    const response = await worker.fetch(request(`?date=${record.date}` + (lang ? `&lang=${lang}` : '')), env);
    assert.equal(response.status, 200); assert.deepEqual(await response.json(), record.locales[lang || 'ja']);
  }
  assert.deepEqual(reads, [record.date, record.date, record.date]);
});

test('invalid, empty, duplicate or aliased languages are rejected before reading KV', async () => {
  let reads = 0;
  for (const suffix of ['lang=', 'lang=en', 'lang=zh-cn', 'lang=zh-Hans', 'lang=ja&lang=ja', 'lang=ja&lang=zh-CN', 'lang=ja%0A']) {
    const response = await worker.fetch(request(`?date=2026-01-01&${suffix}`), { SCRIPTURE_KV: { get() { reads++; } } });
    assert.equal(response.status, 400, suffix); assert.equal((await response.json()).error.code, 'INVALID_LANGUAGE');
  }
  assert.equal(reads, 0);
});

test('missing requested language returns NO_LANGUAGE and never substitutes another text', async () => {
  const envelope = bilingual(); delete envelope.locales['zh-CN'];
  for (const record of [envelope, fixture()]) {
    const response = await worker.fetch(request('?date=2026-01-01&lang=zh-CN'), valueEnv(JSON.stringify(record)));
    assert.equal(response.status, 404); assert.equal((await response.json()).error.code, 'NO_LANGUAGE');
  }
});

test('language/date mismatches, invalid sibling locales and unknown language keys are corrupt data', async () => {
  const wrongLanguage = bilingual(); wrongLanguage.locales['zh-CN'].language = 'ja';
  const wrongDate = bilingual(); wrongDate.locales['zh-CN'].date = '2026-01-02';
  const unknown = bilingual(); unknown.locales.en = fixture();
  const badNote = bilingual(); badNote.locales['zh-CN'].scripture.reference_note = { invalid: 'note' };
  for (const record of [wrongLanguage, wrongDate, unknown, badNote, { schema_version: 2, date: '2026-01-01', locales: {} }]) {
    const response = await worker.fetch(request('?date=2026-01-01&lang=ja'), valueEnv(JSON.stringify(record)));
    assert.equal(response.status, 502); assert.equal((await response.json()).error.code, 'INVALID_DATA');
  }
});
