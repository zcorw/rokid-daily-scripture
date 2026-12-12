import test from 'node:test';
import assert from 'node:assert/strict';
import { checkAgentPackage, parseStaticDefault } from '../scripts/check-agent-package.mjs';

const endpoint = 'https://reader-fixture.account.workers.dev/';
function mockArchive({ mode = 'api', apiUrl = endpoint, records = {}, configSource, recordSource } = {}) {
  const encoder = new TextEncoder(); let freed = false;
  const members = {
    'generated/config.js': encoder.encode(configSource ?? `// Self-authored fixture\nexport default ${JSON.stringify({ mode, apiUrl })};`),
    'generated/scriptures.js': encoder.encode(recordSource ?? `export default ${JSON.stringify(records)};`),
  };
  return { readArchive: async () => ({ bytes: 123, read_file(name) {
    assert(Object.hasOwn(members, name)); return members[name];
  }, free() { freed = true; } }), freed: () => freed };
}

test('API package checks actual members and returns zero data with a configured HTTPS endpoint', async () => {
  const fixture = mockArchive();
  const result = await checkAgentPackage('fixture.aix', { expectedMode: 'api', ...fixture });
  assert.equal(result.mode, 'api'); assert.equal(result.bytes, 123);
  assert.equal(result.dataRecordCount, 0); assert.equal(result.localizedRecordCount, 0);
  assert.equal(result.apiEndpoint, endpoint);
  assert.match(result.checks.endpoint, /reachability not checked/);
  assert.equal(fixture.freed(), true);
});

test('API package rejects even one embedded daily record and still releases its reader', async () => {
  const fixture = mockArchive({ records: { '2026-01-01': { date: '2026-01-01', schema_version: 1,
    scripture: { text: 'This is self-authored test data.' } } } });
  await assert.rejects(checkAgentPackage('fixture.aix', fixture), /records=\{\}/);
  assert.equal(fixture.freed(), true);
});

test('packaged mode must match the build expectation', async () => {
  await assert.rejects(checkAgentPackage('fixture.aix', { expectedMode: 'api', ...mockArchive({ mode: 'bundled' }) }), /disagrees/);
  await assert.rejects(checkAgentPackage('fixture.aix', { expectedMode: 'bundled', ...mockArchive() }), /disagrees/);
  await assert.rejects(checkAgentPackage('fixture.aix', { expectedMode: 'other', ...mockArchive() }), /expectedMode/);
});

test('legacy bundled packages may retain self-authored language records', async () => {
  const records = { '2026-01-01': { schema_version: 2, date: '2026-01-01', locales: {
    ja: { scripture: { text: '自作テスト文。' } }, 'zh-CN': { scripture: { text: '自创测试文字。' } },
  } } };
  const result = await checkAgentPackage('fixture.aix', { expectedMode: 'bundled', ...mockArchive({ mode: 'bundled', records }) });
  assert.equal(result.dataRecordCount, 1); assert.equal(result.localizedRecordCount, 2); assert.equal(result.apiEndpoint, null);
});

test('API package rejects missing, insecure, credential-bearing and placeholder endpoints', async () => {
  for (const apiUrl of ['', 'not a URL', 'http://reader-fixture.account.workers.dev/', 'https://user:secret@reader-fixture.account.workers.dev/',
    'https://reader-fixture.account.workers.dev/#fragment', 'https://reader-fixture.account.workers.dev/?date=2026-01-01',
    'https://reader-fixture.account.workers.dev/?lang=ja', 'https://example.invalid/', 'https://example.com/', 'https://localhost/']) {
    await assert.rejects(checkAgentPackage('fixture.aix', mockArchive({ apiUrl })), /endpoint/i, apiUrl);
  }
});

test('official minifier literal syntax is parsed without executing code', async () => {
  const fixture = mockArchive({ configSource: 'export default{mode:`api`,apiUrl:`https://reader-fixture.account.workers.dev/`,requestTimeoutMs:1e4,enabled:!0};',
    recordSource: 'export default{};' });
  const result = await checkAgentPackage('fixture.aix', fixture);
  assert.equal(result.mode, 'api'); assert.equal(result.dataRecordCount, 0);
  const parsed = parseStaticDefault('export default {text:`自创\\n\\u{1f642}\\${literal}`,other:"\\x41", list:[true,false,null,-1.5e2],};');
  assert.equal(parsed.text, '自创\n🙂${literal}'); assert.equal(parsed.other, 'A');
  assert.deepEqual(parsed.list, [true, false, null, -150]);
});

test('archive JavaScript expressions, interpolation, getters and trailing code are rejected, never executed', () => {
  globalThis.__packageAuditExecuted = false;
  for (const source of [
    'export default (()=>{globalThis.__packageAuditExecuted=true;return {}})();',
    'export default {get mode(){globalThis.__packageAuditExecuted=true;return "api"}};',
    'export default {value:`${globalThis.__packageAuditExecuted=true}`};',
    'export default {};globalThis.__packageAuditExecuted=true;',
    'export default {...other};', 'export default {same:1,same:2};',
  ]) assert.throws(() => parseStaticDefault(source));
  assert.equal(globalThis.__packageAuditExecuted, false);
  delete globalThis.__packageAuditExecuted;
});
