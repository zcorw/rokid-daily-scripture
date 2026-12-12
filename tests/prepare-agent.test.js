import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { spawnSync } from 'node:child_process';

const script = resolve('scripts/prepare-agent.mjs');
async function fixture(config, operation) {
  const directory = await mkdtemp(join(tmpdir(), 'scripture-online-'));
  try {
    if (config) await writeFile(join(directory, 'settings.json'), JSON.stringify(config));
    const run = () => spawnSync(process.execPath, [script, '--config', join(directory, 'settings.json')], { cwd: directory, encoding: 'utf8' });
    await operation({ directory, run });
  } finally {
    assert.equal(dirname(directory), tmpdir()); assert(directory.startsWith(join(tmpdir(), 'scripture-online-')));
    await rm(directory, { recursive: true, force: true });
  }
}

test('online preparation never requires bulk source and replaces stale bundled records with an empty export', async () => {
  await fixture({ mode: 'api', apiUrl: 'https://scripture.example.test' }, async ({ directory, run }) => {
    assert.equal(run().status, 0);
    await writeFile(join(directory, 'agent/generated/scriptures.js'), 'export default {"2026-01-01":"invented stale data"};');
    const result = run(); assert.equal(result.status, 0, result.stderr);
    assert.match(await readFile(join(directory, 'agent/generated/scriptures.js'), 'utf8'), /export default \{\};/);
    const report = JSON.parse(await readFile(join(directory, 'agent/generated/preparation-report.json'), 'utf8'));
    assert.equal(report.mode, 'api'); assert.equal(report.recordCount, 0); assert.equal(report.localizedRecordCount, 0);
    assert.equal(report.bulkSha256, null);
  });
});

test('missing configuration fails closed instead of silently shipping all publication text', async () => {
  await fixture(undefined, async ({ run }) => { const result = run(); assert.notEqual(result.status, 0); assert.match(result.stderr, /deployed HTTPS apiUrl/); });
});

test('example placeholders, credentials, non-HTTPS and date/lang endpoint parameters fail before generation', async () => {
  for (const apiUrl of ['https://YOUR-WORKER.YOUR-SUBDOMAIN.workers.dev', 'http://scripture.example.test',
    'https://user:password@scripture.example.test', 'https://scripture.example.test?date=2026-01-01',
    'https://scripture.example.test?lang=ja', 'https://scripture.example.test#fragment']) {
    await fixture({ mode: 'api', apiUrl }, async ({ run }) => { assert.notEqual(run().status, 0, apiUrl); });
  }
});
