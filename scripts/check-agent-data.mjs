import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';
import { buildReadingPages } from '../agent/lib/reader-model.js';

export async function checkAgentData() {
  const { default: config } = await import(pathToFileURL(resolve('agent/generated/config.js')).href);
  if (config.mode !== 'bundled') return { status: 'not applicable', mode: config.mode };
  const { default: records } = await import(pathToFileURL(resolve('agent/generated/scriptures.js')).href);
  const preparation = JSON.parse(await readFile('agent/generated/preparation-report.json', 'utf8'));
  const bulk = JSON.parse(await readFile(preparation.bulkPath || 'data/kv-bulk.json', 'utf8'));
  assert.deepEqual(Object.keys(records).sort(), bulk.map((entry) => entry.key).sort());
  let pageCount = 0;
  let paragraphCount = 0;
  let maxPagesPerDay = 0;
  let localizedRecordCount = 0;
  const languages = {};
  for (const entry of bulk) {
    const value = JSON.parse(entry.value);
    const generated = records[entry.key];
    const originals = value.schema_version === 2 ? value.locales : { [value.language]: value };
    const localized = generated.schema_version === 2 ? generated.locales : { [generated.language]: generated };
    assert.deepEqual(Object.keys(localized).sort(), Object.keys(originals).sort());
    for (const [language, source] of Object.entries(originals)) {
    const record = localized[language];
    assert.equal(record.date, entry.key);
    assert.equal(record.language, source.language);
    assert.equal(record.date_label, source.date_label);
    for (const key of ['text', 'reference', 'reference_note']) assert.equal(record.scripture[key], source.scripture[key] || '', `${entry.key} ${key}`);
    assert.deepEqual(record.commentary.paragraphs.map((p) => p.text), source.commentary.paragraphs.map((p) => p.text));
    const pages = buildReadingPages(record);
    const groups = new Map();
    for (const page of pages) {
      assert(page.lines.length >= 1 && page.lines.length <= 4);
      assert.equal(page.lines.join(''), page.text);
      const key = `${page.sectionKey}:${page.paragraphIndex}`;
      groups.set(key, (groups.get(key) || '') + page.text);
    }
    assert.equal(groups.get('scripture:0'), source.scripture.text, entry.key);
    assert.equal(groups.get('reference:0'), source.scripture.reference + (source.scripture.reference_note || ''), entry.key);
    source.commentary.paragraphs.forEach((p, index) => assert.equal(groups.get(`commentary:${index}`), p.text, `${entry.key} paragraph ${index}`));
    paragraphCount += source.commentary.paragraphs.length;
    pageCount += pages.length;
    maxPagesPerDay = Math.max(maxPagesPerDay, pages.length);
    localizedRecordCount++;
    const stats = languages[language] ||= { records: 0, readingPages: 0, commentaryParagraphs: 0 };
    stats.records++; stats.readingPages += pages.length; stats.commentaryParagraphs += source.commentary.paragraphs.length;
    }
  }
  return { status: 'passed', dateCount: bulk.length, realRecords: localizedRecordCount, languages, readingPages: pageCount, commentaryParagraphs: paragraphCount,
    maxPagesPerDay, reconstruction: 'All source scripture/reference/paragraph strings reconstruct exactly from pages' };
}

if (process.argv[1] && resolve(process.argv[1]) === resolve('scripts/check-agent-data.mjs')) {
  const report = await checkAgentData();
  await writeFile('data/agent-data-check.json', JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify(report));
}
