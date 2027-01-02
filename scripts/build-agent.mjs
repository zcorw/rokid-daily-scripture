import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { prepareAgent } from './prepare-agent.mjs';
import { checkAgentData } from './check-agent-data.mjs';
import { checkAgentEntry } from './check-agent-entry.mjs';
import { checkAgentPackage } from './check-agent-package.mjs';

const preparation = await prepareAgent();
const dataCheck = await checkAgentData();
const cli = resolve('node_modules/@yodaos-pkg/aix-cli/dist/cli.js');
function run(args, capture = false) {
  const result = spawnSync(process.execPath, [cli, ...args], { encoding: 'utf8', stdio: capture ? 'pipe' : 'inherit' });
  if (result.error || result.status !== 0) throw result.error || new Error(`AIX ${args[0]} failed: ${result.stderr || result.status}`);
  return result.stdout || '';
}
await mkdir('dist', { recursive: true });
run(['check', 'agent']);
const artifact = 'dist/rokid-daily-scripture-agent.aix';
run(['pack', 'agent', '-o', artifact]);
const entryCheck = await checkAgentEntry(artifact);
const packageCheck = await checkAgentPackage(artifact, { expectedMode: preparation.mode });
const definition = JSON.parse(run(['show', artifact, '--compact'], true));
const contents = run(['list', artifact], true);
for (const member of ['components/scripture-card/index.ink', 'generated/scriptures.js', 'pages/index/index.ink',
  'lib/ink-pager.js', 'lib/library-experience.js', 'lib/bible-data-source.js', 'lib/bible-reader-model.js', 'lib/bible-citation.js', 'lib/book-search.js', 'lib/viewport-settings.js', 'lib/reading-history.js', 'lib/temple-control.js', 'lib/head-control.js', 'lib/citation-head-trigger.js', 'lib/head-pointer.js', 'lib/bible-grid-pointer.js', 'lib/dochub-sdk.js', 'lib/dochub-client.js']) {
  if (!contents.includes(member)) throw new Error(`Required Agent member missing: ${member}`);
}
if (/\.epub\b|\.sqlite3?\b|\.jsonl\b|kv-bulk\.json|wrangler\.local|\.env\b/i.test(contents)) throw new Error('Unrelated private file in Agent archive');
await writeFile('dist/agent-definition.json', JSON.stringify(definition, null, 2) + '\n');
await writeFile('dist/package-contents.txt', contents);
const bytes = await readFile(artifact);
const report = { ...preparation, dataCheck, entryCheck, packageCheck, artifact, bytes: bytes.length,
  sha256: createHash('sha256').update(bytes).digest('hex'),
  checks: { officialStaticCheck: 'passed', officialPack: 'passed', immersiveEntry: 'passed', requiredMembers: 'passed', packageModeAndData: 'passed',
    browserRendering: 'not recorded by build', realHardware: 'pending user testing', agentCloudUpload: 'not performed by build; Worker deployment tracked separately' } };
await writeFile('dist/agent-build-report.json', JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify(report));
