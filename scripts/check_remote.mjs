#!/usr/bin/env node
// Read-only verification of the deployed HTTPS service against local source data.
import { readFile, writeFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import assert from "node:assert/strict";

const { values } = parseArgs({ options: {
  bulk: { type: "string" },
  url: { type: "string" },
  report: { type: "string" },
} });
assert(values.bulk, "--bulk is required");
assert(values.url, '--url is required');
const base = new URL(values.url);
assert(!base.username && !base.password && !base.search && !base.hash && base.pathname === '/', 'Use a credential-free root service URL');
assert.equal(base.protocol, 'https:', 'Remote verification requires HTTPS');
const bulk = JSON.parse(await readFile(values.bulk, "utf8"));
assert(Array.isArray(bulk) && bulk.length > 0, "Bulk file must contain records");
const keys = bulk.map((item) => item.key);
assert.equal(new Set(keys).size, keys.length, "Duplicate keys in bulk file");
const started = new Date().toISOString();
let compared = 0;
const languages = new Set();
for (const item of bulk) {
  assert.equal(typeof item.value, "string");
  const expected = JSON.parse(item.value);
  assert.equal(expected.date, item.key);
  const localized = expected.schema_version === 2 ? expected.locales : { [expected.language]: expected };
  for (const [language, record] of Object.entries(localized)) {
  const url = new URL("/", base);
  url.searchParams.set("date", item.key); url.searchParams.set('lang', language);
  const response = await fetch(url, { signal: AbortSignal.timeout(10000) });
  assert.equal(response.status, 200, item.key);
  assert.match(response.headers.get("content-type"), /application\/json.*utf-8/i);
  assert.deepEqual(await response.json(), record, `HTTP content differs from bulk: ${item.key} ${language}`);
  compared++; languages.add(language);
  }
}
const first = JSON.parse(bulk[0].value);
const defaultResponse = await fetch(new URL(`/?date=${bulk[0].key}`, base), { signal: AbortSignal.timeout(10000) });
assert.equal(defaultResponse.status, 200);
assert.deepEqual(await defaultResponse.json(), first.schema_version === 2 ? first.locales.ja : first);
const cases = [
  ["/", 400, "INVALID_DATE"],
  ["/?date=2026-02-29", 400, "INVALID_DATE"],
  ["/?date=2026-04-31", 400, "INVALID_DATE"],
  ["/?date=2026-1-01", 400, "INVALID_DATE"],
  ["/?date=2026-01-01&date=2026-01-02", 400, "INVALID_DATE"],
  ["/?date=2026-01-01%0A", 400, "INVALID_DATE"],
  ["/?date=2026-01-01&lang=en", 400, "INVALID_LANGUAGE"],
  ["/?date=2026-01-01&lang=", 400, "INVALID_LANGUAGE"],
  ["/?date=2026-01-01&lang=ja&lang=zh-CN", 400, "INVALID_LANGUAGE"],
  ["/?date=2025-12-31", 404, "NO_DATA"],
  ["/?date=2027-01-01", 404, "NO_DATA"],
  ["/?date=2024-02-29", 404, "NO_DATA"],
  ["/unknown?date=2026-01-01", 404, "NOT_FOUND"],
];
const errorChecks = [];
for (const [path, status, code] of cases) {
  const response = await fetch(new URL(path, base), { signal: AbortSignal.timeout(10000) });
  assert.equal(response.status, status, path);
  assert.equal((await response.json()).error.code, code, path);
  errorChecks.push({ path, status, code });
}
const post = await fetch(new URL("/?date=2026-01-01", base), { method: "POST", signal: AbortSignal.timeout(10000) });
assert.equal(post.status, 405);
assert.equal(post.headers.get("allow"), "GET");
assert.equal((await post.json()).error.code, "METHOD_NOT_ALLOWED");
errorChecks.push({ method: "POST", status: 405, code: "METHOD_NOT_ALLOWED" });
const report = {
  status: "passed", runtime: "Deployed Cloudflare Worker with remote KV",
  started, finished: new Date().toISOString(),
  origin: base.origin, real_records_compared: compared, date_count: bulk.length, languages: [...languages],
  first_date: keys.toSorted()[0], last_date: keys.toSorted().at(-1),
  comparison: "Every localized JSON field deep-equals its source KV locale; omitted lang also returns Japanese",
  error_checks: errorChecks,
  mock_only_checks: ["KV read exception -> 503", "Missing binding -> 503", "Corrupt/mismatched stored record -> 502"],
};
if (values.report) await writeFile(values.report, `${JSON.stringify(report, null, 2)}\n`, "utf8");
console.log(JSON.stringify({ status: report.status, real_records_compared: compared, error_checks: errorChecks.length }));
