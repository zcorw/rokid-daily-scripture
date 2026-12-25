import { createServer } from 'node:http';
import { readFile, readdir } from 'node:fs/promises';
import { resolve, sep, extname } from 'node:path';
import { prepareAgent } from './prepare-agent.mjs';

await prepareAgent();
const agentRoot = resolve('agent');
const inkRoot = resolve('node_modules/@yodaos-pkg/ink');
async function bundle(directory = agentRoot, prefix = '') {
  const files = {};
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    if (entry.name.startsWith('.')) continue;
    const relative = prefix + entry.name;
    const path = resolve(directory, entry.name);
    if (entry.isDirectory()) Object.assign(files, await bundle(path, relative + '/'));
    else if (/\.(ink|js|json|md|wxss|wxml)$/.test(entry.name)) files[relative] = await readFile(path, 'utf8');
  }
  return files;
}
const mime = { '.js': 'text/javascript', '.html': 'text/html; charset=utf-8', '.wasm': 'application/wasm', '.json': 'application/json' };
createServer(async (request, response) => {
  try {
    const url = new URL(request.url, 'http://localhost');
    if (url.pathname === '/bundle') {
      const files = await bundle();
      if (url.searchParams.get('speech') === 'mock') {
        // Preview-only adapter: never part of agent/ or the packed AIX.
        files['lib/voice-date-input.js'] = (await readFile(resolve('preview/mock-voice-input.js'), 'utf8'))
          .replace('__PREVIEW_TRANSCRIPT__', JSON.stringify((url.searchParams.get('transcript') || '').slice(0, 160)));
      }
      if (url.searchParams.get('head') !== 'off') {
        // Preview-only Gyroscope simulator driving real rokid-head-control; never part of agent/ or packed AIX.
        files['lib/preview-head-gyro.js'] = await readFile(resolve('preview/mock-head-gyro.js'), 'utf8');
        files['lib/citation-head-trigger.js'] =
          `import { createPreviewGyroscope } from './preview-head-gyro.js';\n` +
          files['lib/citation-head-trigger.js'].replace('createSensor = null,', 'createSensor = createPreviewGyroscope,');
        files['pages/index/index.ink'] = files['pages/index/index.ink']
          .replace(
            "import { createCitationHeadTrigger } from '../../lib/citation-head-trigger.js';",
            "import { createCitationHeadTrigger } from '../../lib/citation-head-trigger.js';\nimport { triggerSimulatedHeadTurn } from '../../lib/preview-head-gyro.js';"
          )
          .replace(
            'onVoiceWakeup(event) {',
            "onMessage(event) {\n    const data = event?.data;\n    if (data && data.type === 'sim-head') triggerSimulatedHeadTurn(data.action);\n  },\n  onVoiceWakeup(event) {"
          );
      }
      response.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      response.end(JSON.stringify(files)); return;
    }
    let path;
    if (url.pathname === '/') path = resolve('preview/agent.html');
    else if (url.pathname.startsWith('/runtime/')) {
      path = resolve(inkRoot, decodeURIComponent(url.pathname.slice('/runtime/'.length)));
      if (!path.startsWith(inkRoot + sep)) throw new Error('Invalid path');
    } else { response.writeHead(404); response.end(); return; }
    const bytes = await readFile(path);
    response.writeHead(200, { 'Content-Type': mime[extname(path)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
    response.end(bytes);
  } catch { response.writeHead(404); response.end('Not found'); }
}).listen(4174, '127.0.0.1', () => console.log('Native Ink preview: http://127.0.0.1:4174 (loopback only; Ctrl+C to stop)'));
