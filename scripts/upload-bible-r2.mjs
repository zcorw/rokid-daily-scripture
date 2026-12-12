import { readFile, stat, writeFile, rename, mkdir } from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import { dirname, resolve, relative, isAbsolute, sep } from 'node:path';
import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';

async function checksum(path) {
  const hash = createHash('sha256');
  for await (const part of createReadStream(path)) hash.update(part);
  return hash.digest('hex');
}

function runWrangler(args) {
  return new Promise((resolveRun, reject) => {
    const child = spawn(process.execPath, [resolve('node_modules/wrangler/bin/wrangler.js'), ...args],
      { env: { ...process.env, WRANGLER_SEND_METRICS: 'false' }, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let output = '';
    const collect = (bytes) => { output = (output + bytes.toString()).slice(-12000); };
    child.stdout.on('data', collect); child.stderr.on('data', collect);
    child.on('error', reject);
    child.on('close', (code) => code === 0 ? resolveRun() : reject(new Error(`Wrangler upload exited ${code}: ${output}`)));
  });
}

/** Upload only the prepared, hash-verified object set into an explicitly named bucket. */
export async function uploadBible({ manifest = 'data/bible/upload-manifest.json', bucket,
  config = 'wrangler.local.production.jsonc', report = 'data/bible-r2-upload-report.json', concurrency = 4 } = {}) {
  if (typeof bucket !== 'string' || !/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(bucket)) throw new Error('Provide an explicit R2 bucket name');
  if (!Number.isInteger(concurrency) || concurrency < 1 || concurrency > 4) throw new Error('concurrency must be 1–4');
  const manifestPath = resolve(manifest), root = dirname(manifestPath);
  const input = JSON.parse(await readFile(manifestPath, 'utf8'));
  if (!Array.isArray(input.objects) || !input.objects.length) throw new Error('Upload manifest has no objects');
  const seen = new Set();
  const objects = input.objects.map((item) => {
    if (typeof item.key !== 'string' || !item.key.startsWith('bible/v1/') || /[\\?#\r\n]/.test(item.key) || seen.has(item.key)) throw new Error('Unsafe or duplicate R2 object key');
    seen.add(item.key);
    const localPath = item.local_path ?? item.path;
    if (typeof localPath !== 'string' || isAbsolute(localPath)) throw new Error('Manifest object path must be relative');
    const path = resolve(root, localPath), within = relative(root, path);
    if (!within || within === '..' || within.startsWith('..' + sep) || isAbsolute(within)) throw new Error('Object path escapes manifest directory');
    if (!/^[a-f0-9]{64}$/.test(item.sha256) || !Number.isSafeInteger(item.bytes) || item.bytes < 1) throw new Error('Object checksum/size missing');
    return { ...item, resolvedPath: path };
  });
  const result = { status: 'uploading', bucket, started: new Date().toISOString(), expectedObjects: objects.length, uploaded: [], errors: [] };
  await mkdir(dirname(resolve(report)), { recursive: true });
  let checkpoint = Promise.resolve();
  function save() {
    checkpoint = checkpoint.then(async () => { await writeFile(report + '.tmp', JSON.stringify(result, null, 2) + '\n'); await rename(report + '.tmp', report); });
    return checkpoint;
  }
  await save();
  let next = 0, failed = false;
  async function worker() {
    while (!failed && next < objects.length) {
      const object = objects[next++];
      try {
        if ((await stat(object.resolvedPath)).size !== object.bytes || await checksum(object.resolvedPath) !== object.sha256) throw new Error('Prepared object changed before upload');
        await runWrangler(['r2', 'object', 'put', `${bucket}/${object.key}`, '--file', object.resolvedPath,
          '--content-type', object.content_type || (object.key.endsWith('.jsonl') ? 'application/x-ndjson' : 'application/octet-stream'), '--remote', '--config', config]);
        result.uploaded.push({ key: object.key, sha256: object.sha256, bytes: object.bytes });
        await save();
        if (result.uploaded.length % 10 === 0 || result.uploaded.length === objects.length) console.log(`R2 uploaded ${result.uploaded.length}/${objects.length} objects`);
      } catch (error) {
        failed = true; result.errors.push({ key: object.key, message: error.message }); await save();
      }
    }
  }
  await Promise.all(Array.from({ length: concurrency }, worker));
  result.finished = new Date().toISOString(); result.status = result.errors.length ? 'failed' : 'passed';
  result.totalBytesUploaded = result.uploaded.reduce((sum, item) => sum + item.bytes, 0);
  await save();
  if (result.errors.length) throw new Error(`R2 upload failed; see ${report}. No object was silently skipped.`);
  return result;
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const { values } = parseArgs({ options: { manifest: { type: 'string' }, bucket: { type: 'string' }, config: { type: 'string' }, report: { type: 'string' } } });
  uploadBible(values).then((result) => console.log(JSON.stringify({ status: result.status, objects: result.uploaded.length, bytes: result.totalBytesUploaded })))
    .catch((error) => { console.error(error.message); process.exitCode = 1; });
}
