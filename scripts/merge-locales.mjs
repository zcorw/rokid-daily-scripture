import { readFile, writeFile, mkdir, access } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { createHash } from 'node:crypto';
import { isIsoDate, validRecord } from '../src/index.js';

function indexed(entries, language) {
  if (!Array.isArray(entries) || !entries.length) throw new Error(`Empty ${language} bulk`);
  const records = new Map();
  for (const entry of entries) {
    if (!isIsoDate(entry.key) || entry.base64 !== false || typeof entry.value !== 'string' || records.has(entry.key)) {
      throw new Error(`Invalid or duplicate ${language} key: ${entry.key}`);
    }
    const record = JSON.parse(entry.value);
    if (!validRecord(record, entry.key, language)) throw new Error(`Invalid ${language} record: ${entry.key}`);
    if (record.source.publication?.edition_year !== Number(entry.key.slice(0, 4))) throw new Error(`Publication year mismatch: ${language} ${entry.key}`);
    records.set(entry.key, record);
  }
  return records;
}

/** Keep each complete source-language record unmodified; never translate or fill gaps. */
export function mergeLocales(japanese, chinese) {
  const ja = indexed(japanese, 'ja'), zh = indexed(chinese, 'zh-CN');
  const dates = [...new Set([...ja.keys(), ...zh.keys()])].sort();
  const missing = { ja: dates.filter((day) => !ja.has(day)), 'zh-CN': dates.filter((day) => !zh.has(day)) };
  if (missing.ja.length || missing['zh-CN'].length) throw new Error(`Language date coverage differs: ${JSON.stringify(missing)}`);
  if (new Set(dates.map((day) => day.slice(0, 4))).size !== 1) throw new Error('Expected one common content year');
  return dates.map((day) => ({ key: day, value: JSON.stringify({ schema_version: 2, date: day,
    locales: { ja: ja.get(day), 'zh-CN': zh.get(day) } }), base64: false }));
}

async function exists(path) { try { await access(path); return true; } catch (error) { if (error.code === 'ENOENT') return false; throw error; } }

export async function mergeFiles({ ja = 'data/kv-bulk.json', zh = 'data/zh-CN/kv-bulk.json',
  output = 'data/kv-bulk.bilingual.json', report = 'data/bilingual-report.json', force = false } = {}) {
  const paths = [ja, zh, output, report].map((path) => resolve(path));
  if (new Set(paths).size !== paths.length) throw new Error('Inputs and outputs must use different paths');
  if (!force && (await exists(output) || await exists(report))) throw new Error('Output exists; use new paths or explicitly --force');
  const inputs = await Promise.all([readFile(ja), readFile(zh)]);
  const merged = mergeLocales(...inputs.map((bytes) => JSON.parse(bytes.toString('utf8'))));
  const year = Number(merged[0].key.slice(0, 4));
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const expected = leap ? 366 : 365;
  if (merged.length !== expected || merged[0].key !== `${year}-01-01` || merged.at(-1).key !== `${year}-12-31`) {
    throw new Error(`Incomplete content year: expected ${expected} dates; found ${merged.length}`);
  }
  const bytes = JSON.stringify(merged, null, 2) + '\n';
  const summary = { status: 'passed', schema_version: 2, dateCount: merged.length, localizedRecordCount: merged.length * 2,
    languages: ['ja', 'zh-CN'], firstDate: merged[0].key, lastDate: merged.at(-1).key,
    missingLanguages: { ja: [], 'zh-CN': [] },
    inputs: [ja, zh].map((path, index) => ({ path, sha256: createHash('sha256').update(inputs[index]).digest('hex') })),
    output, bytes: Buffer.byteLength(bytes), sha256: createHash('sha256').update(bytes).digest('hex'),
    preservation: 'Each original localized JSON object is embedded unchanged beneath its ISO date key' };
  await mkdir(dirname(resolve(output)), { recursive: true });
  await mkdir(dirname(resolve(report)), { recursive: true });
  await writeFile(output, bytes);
  await writeFile(report, JSON.stringify(summary, null, 2) + '\n');
  return summary;
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const { values } = parseArgs({ options: { ja: { type: 'string' }, zh: { type: 'string' },
    output: { type: 'string' }, report: { type: 'string' }, force: { type: 'boolean', default: false } } });
  mergeFiles(values).then((report) => console.log(JSON.stringify(report))).catch((error) => { console.error(error.message); process.exitCode = 1; });
}
