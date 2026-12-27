import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const SDK_PKG_PATH = resolve('node_modules/@zcorw/dochub-sdk/package.json');
const SDK_ESM_PATH = resolve('node_modules/@zcorw/dochub-sdk/dist/index.mjs');
const TARGET_PATH = resolve('agent/lib/dochub-sdk.js');

export async function buildSyncedDocHubSdk() {
  const pkg = JSON.parse(await readFile(SDK_PKG_PATH, 'utf8'));
  const raw = await readFile(SDK_ESM_PATH, 'utf8');
  const stripped = raw.replace(/\r?\n\/\/# sourceMappingURL=.*$/m, '').trimEnd();
  const header = `// Synced from ${pkg.name}@${pkg.version} (node_modules/@zcorw/dochub-sdk/dist/index.mjs).\n// Run "npm run dochub:sync" to update. Do not edit manually.\n`;
  return `${header}${stripped}\n`;
}

export async function syncDocHubSdk({ check = false } = {}) {
  const expected = await buildSyncedDocHubSdk();
  if (check) {
    let actual = '';
    try {
      actual = await readFile(TARGET_PATH, 'utf8');
    } catch (error) {
      if (error.code === 'ENOENT') {
        throw new Error('agent/lib/dochub-sdk.js is missing. Run "npm run dochub:sync".');
      }
      throw error;
    }
    if (actual.replace(/\r\n/g, '\n') !== expected.replace(/\r\n/g, '\n')) {
      throw new Error('agent/lib/dochub-sdk.js is out of sync with @zcorw/dochub-sdk. Run "npm run dochub:sync".');
    }
    return { status: 'ok', path: 'agent/lib/dochub-sdk.js' };
  }
  await writeFile(TARGET_PATH, expected, 'utf8');
  return { status: 'synced', path: 'agent/lib/dochub-sdk.js', bytes: Buffer.byteLength(expected, 'utf8') };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const check = process.argv.includes('--check');
  const result = await syncDocHubSdk({ check });
  console.log(JSON.stringify(result));
}
