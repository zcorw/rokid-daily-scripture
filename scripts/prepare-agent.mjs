import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { createHash } from 'node:crypto';
import { buildReadingPages, isIsoDate } from '../agent/lib/reader-model.js';
import { isSupportedLanguage, validLocalizedRecord } from '../src/index.js';

export async function prepareAgent({ bulk = 'data/kv-bulk.bilingual.json', configFile = 'agent.config.local.json' } = {}) {
  let userConfig = {};
  try { userConfig = JSON.parse(await readFile(configFile, 'utf8')); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  const config = { mode: 'api', apiUrl: '', dateOverride: '', defaultLanguage: 'ja', utcOffsetMinutes: 540, timeZoneLabel: 'JST', requestTimeoutMs: 10000, ...userConfig };
  if (!['bundled', 'api'].includes(config.mode)) throw new Error('Unsupported data mode');
  if (config.dateOverride && !isIsoDate(config.dateOverride)) throw new Error('Invalid dateOverride');
  if (!isSupportedLanguage(config.defaultLanguage)) throw new Error('defaultLanguage must be ja or zh-CN');
  if (!Number.isInteger(config.utcOffsetMinutes) || Math.abs(config.utcOffsetMinutes) > 840) throw new Error('utcOffsetMinutes must be an integer from -840 to 840');
  if (typeof config.timeZoneLabel !== 'string' || !/^[A-Za-z0-9+:-]{0,10}$/.test(config.timeZoneLabel)) throw new Error('Use a short timezone label');
  if (!Number.isInteger(config.requestTimeoutMs) || config.requestTimeoutMs < 1000 || config.requestTimeoutMs > 60000) throw new Error('requestTimeoutMs must be 1000–60000');
  if (config.mode === 'api') {
    if (!config.apiUrl || /YOUR[-_]/i.test(config.apiUrl)) throw new Error('Set the deployed HTTPS apiUrl in agent.config.local.json before building the online Agent');
    const url = new URL(config.apiUrl);
    if (url.protocol !== 'https:' || url.username || url.password || url.hash || url.searchParams.has('date') || url.searchParams.has('lang')) throw new Error('Use a credential-free HTTPS API URL without date/lang/hash');
  }
  config.buildDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tokyo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  const records = {};
  let bulkSha256 = null;
  let totalPages = 0;
  let localizedRecordCount = 0;
  const languages = {};
  function compactRecord(record) {
    const compact = {
      schema_version: 1, date: record.date, date_label: record.date_label, language: record.language,
      scripture: { text: record.scripture.text, reference: record.scripture.reference, reference_note: record.scripture.reference_note || '' },
      commentary: { paragraphs: record.commentary.paragraphs.map((p) => ({ text: p.text })) },
      source: { epub_sha256: record.source.epub_sha256, document_path: record.source.document_path, publication: record.source.publication },
    };
    const pages = buildReadingPages(compact).length;
    totalPages += pages; localizedRecordCount++;
    const stats = languages[record.language] ||= { records: 0, readingPages: 0 };
    stats.records++; stats.readingPages += pages;
    return compact;
  }
  if (config.mode === 'bundled') {
    const bytes = await readFile(bulk);
    bulkSha256 = createHash('sha256').update(bytes).digest('hex');
    const entries = JSON.parse(bytes.toString('utf8'));
    if (!Array.isArray(entries) || !entries.length) throw new Error('Bulk data is empty');
    for (const entry of entries) {
      if (!isIsoDate(entry.key) || typeof entry.value !== 'string' || entry.base64 === true || Object.hasOwn(records, entry.key)) throw new Error('Invalid or duplicate bulk entry');
      const record = JSON.parse(entry.value);
      if (!validLocalizedRecord(record, entry.key)) throw new Error('Invalid localized bulk record');
      records[entry.key] = record.schema_version === 2
        ? { schema_version: 2, date: record.date, locales: Object.fromEntries(Object.entries(record.locales).map(([lang, value]) => [lang, compactRecord(value)])) }
        : compactRecord(record);
    }
  }
  await mkdir('agent/generated', { recursive: true });
  await writeFile('agent/generated/config.js', `// Local generated build configuration; ignored by Git.\nexport default ${JSON.stringify(config)};\n`);
  await writeFile('agent/generated/scriptures.js', `// Local generated source text; ignored by Git.\nexport default ${JSON.stringify(records)};\n`);
  const report = { mode: config.mode, recordCount: Object.keys(records).length, firstDate: Object.keys(records).sort()[0] || null,
    lastDate: Object.keys(records).sort().at(-1) || null, bulkPath: bulk, bulkSha256, totalReadingPages: totalPages, localizedRecordCount, languages,
    previewProfile: { family: 'immersive-agent', width: 480, height: 352, fixedHardwareSize: false },
    buildDate: config.buildDate, dateOverride: config.dateOverride || null, marker: 'RDS-AGENT-20261211-J' };
  await writeFile('agent/generated/preparation-report.json', JSON.stringify(report, null, 2) + '\n');
  return report;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { values } = parseArgs({ options: { bulk: { type: 'string' }, config: { type: 'string' } } });
  console.log(JSON.stringify(await prepareAgent({ bulk: values.bulk, configFile: values.config })));
}
