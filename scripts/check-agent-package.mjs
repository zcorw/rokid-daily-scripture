import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

const require = createRequire(import.meta.url);
const object = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

/**
 * Read only the static export-default literal emitted by JSON.stringify and the
 * pinned official AIX minifier. Never import/eval/execute archive JavaScript.
 * The minifier uses unquoted keys, backtick strings and exponent-form numbers,
 * so JSON.parse alone cannot inspect its output. Expressions are rejected.
 */
export function parseStaticDefault(source, member = 'generated module') {
  let offset = 0;
  function fail(message) { throw new Error(`${member}: ${message} at offset ${offset}`); }
  function space() {
    while (offset < source.length) {
      if (/\s/.test(source[offset])) { offset++; continue; }
      if (source.startsWith('//', offset)) {
        const end = source.indexOf('\n', offset + 2);
        offset = end < 0 ? source.length : end + 1;
        continue;
      }
      if (source.startsWith('/*', offset)) {
        const end = source.indexOf('*/', offset + 2);
        if (end < 0) fail('Unclosed comment');
        offset = end + 2;
        continue;
      }
      break;
    }
  }
  function word(expected) {
    space();
    if (!source.startsWith(expected, offset) || /[\w$]/.test(source[offset + expected.length] || '')) fail(`Expected ${expected}`);
    offset += expected.length;
  }
  function string() {
    const quote = source[offset++];
    let value = '';
    while (offset < source.length) {
      let character = source[offset++];
      if (character === quote) return value;
      if (quote === '`' && character === '$' && source[offset] === '{') fail('Template interpolation is forbidden');
      if (quote !== '`' && (character === '\n' || character === '\r')) fail('Unescaped string line break');
      if (character !== '\\') { value += character; continue; }
      if (offset >= source.length) fail('Unclosed escape');
      character = source[offset++];
      const escapes = { n: '\n', r: '\r', t: '\t', b: '\b', f: '\f', v: '\v', '0': '\0' };
      if (Object.hasOwn(escapes, character)) {
        if (character === '0' && /\d/.test(source[offset] || '')) fail('Octal escape is forbidden');
        value += escapes[character];
      } else if (character === 'x' || character === 'u') {
        let digits;
        if (character === 'u' && source[offset] === '{') {
          const end = source.indexOf('}', ++offset);
          if (end < 0) fail('Unclosed Unicode escape');
          digits = source.slice(offset, end); offset = end + 1;
          if (!/^[0-9a-fA-F]{1,6}$/.test(digits) || Number.parseInt(digits, 16) > 0x10ffff) fail('Invalid Unicode escape');
        } else {
          const count = character === 'x' ? 2 : 4;
          digits = source.slice(offset, offset + count); offset += count;
          if (!new RegExp(`^[0-9a-fA-F]{${count}}$`).test(digits)) fail('Invalid character escape');
        }
        value += String.fromCodePoint(Number.parseInt(digits, 16));
      } else if (character === '\n' || character === '\r') {
        if (character === '\r' && source[offset] === '\n') offset++;
      } else {
        if (/\d/.test(character)) fail('Numeric escape is forbidden');
        value += character;
      }
    }
    fail('Unclosed string');
  }
  function value(depth = 0) {
    if (depth > 100) fail('Literal nesting is too deep');
    space();
    const character = source[offset];
    if (character === '"' || character === "'" || character === '`') return string();
    if (character === '{') {
      offset++;
      const result = Object.create(null);
      space();
      while (source[offset] !== '}') {
        space();
        let key;
        if (source[offset] === '"' || source[offset] === "'") key = string();
        else {
          const identifier = /^[A-Za-z_$][A-Za-z0-9_$]*/.exec(source.slice(offset));
          if (!identifier) fail('Expected static property name');
          key = identifier[0]; offset += key.length;
        }
        if (Object.hasOwn(result, key)) fail('Duplicate property');
        space();
        if (source[offset++] !== ':') fail('Expected property colon');
        result[key] = value(depth + 1);
        space();
        if (source[offset] === '}') break;
        if (source[offset++] !== ',') fail('Expected property comma');
        space();
      }
      offset++;
      return result;
    }
    if (character === '[') {
      offset++;
      const result = [];
      space();
      while (source[offset] !== ']') {
        result.push(value(depth + 1));
        space();
        if (source[offset] === ']') break;
        if (source[offset++] !== ',') fail('Expected array comma');
        space();
      }
      offset++;
      return result;
    }
    for (const [literal, result] of [['true', true], ['false', false], ['null', null], ['!0', true], ['!1', false]]) {
      if (source.startsWith(literal, offset)) { offset += literal.length; return result; }
    }
    const number = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/.exec(source.slice(offset));
    if (number) {
      offset += number[0].length;
      const result = Number(number[0]);
      if (!Number.isFinite(result)) fail('Nonfinite number is forbidden');
      return result;
    }
    fail('Only static data literals are supported');
  }
  word('export'); word('default');
  const result = value();
  space();
  if (source[offset] === ';') { offset++; space(); }
  if (offset !== source.length) fail('Unexpected code after default data');
  return result;
}

async function officialArchive(path) {
  const bytes = await readFile(resolve(path));
  const directory = dirname(require.resolve('@yodaos-pkg/aix-cli/package.json'));
  const { AixReaderWasm } = require(join(directory, 'dist', 'pkg', 'aix_web.js'));
  const reader = new AixReaderWasm(new Uint8Array(bytes));
  return { bytes: bytes.length, parser: '@yodaos-pkg/aix-cli bundled AixReaderWasm',
    read_file: (name) => reader.read_file(name), free: () => reader.free() };
}

function apiEndpoint(value) {
  if (typeof value !== 'string' || !value) throw new Error('API mode requires a configured HTTPS endpoint');
  let url;
  try { url = new URL(value); } catch { throw new Error('API endpoint must be a valid HTTPS URL'); }
  if (url.protocol !== 'https:' || !url.hostname || url.username || url.password || url.hash
    || url.searchParams.has('date') || url.searchParams.has('lang')) {
    throw new Error('API endpoint must use credential-free HTTPS without date/lang/hash');
  }
  const host = url.hostname.toLowerCase();
  if (host === 'localhost' || host.endsWith('.localhost') || host === 'example.com' || host.endsWith('.example.com')
    || host === 'example.net' || host.endsWith('.example.net') || host === 'example.org' || host.endsWith('.example.org')
    || /(?:^|\.)(?:invalid|example|test)$/.test(host)) {
    throw new Error('API endpoint must not be a reserved placeholder host');
  }
  return url.href;
}

/** Inspect actual archive members; injected readers keep tests independent of copyrighted data. */
export async function checkAgentPackage(artifactPath, { expectedMode, readArchive = officialArchive } = {}) {
  if (expectedMode !== undefined && !['api', 'bundled'].includes(expectedMode)) throw new Error('Invalid expectedMode');
  const archive = await readArchive(artifactPath);
  try {
    const decoder = new TextDecoder('utf-8', { fatal: true });
    const configBytes = await archive.read_file('generated/config.js');
    const recordsBytes = await archive.read_file('generated/scriptures.js');
    const config = parseStaticDefault(decoder.decode(configBytes), 'generated/config.js');
    const records = parseStaticDefault(decoder.decode(recordsBytes), 'generated/scriptures.js');
    if (!object(config) || !['api', 'bundled'].includes(config.mode)) throw new Error('Packaged config.mode must be api or bundled');
    if (expectedMode !== undefined && config.mode !== expectedMode) throw new Error(`Packaged mode ${config.mode} disagrees with expected ${expectedMode}`);
    if (!object(records)) throw new Error('Packaged scripture records must be an object');
    const keys = Object.keys(records);
    if (config.mode === 'api' && keys.length !== 0) throw new Error('API package must contain records={} and no bundled daily text');
    const endpoint = config.mode === 'api' ? apiEndpoint(config.apiUrl) : null;
    let localizedRecordCount = 0;
    for (const key of keys) {
      const record = records[key];
      if (!/^\d{4}-\d{2}-\d{2}$/.test(key) || !object(record) || record.date !== key
        || ![1, 2].includes(record.schema_version)) throw new Error('Invalid bundled daily record');
      if (record.schema_version === 2) {
        if (!object(record.locales)) throw new Error('Invalid bundled locale envelope');
        localizedRecordCount += Object.keys(record.locales).length;
      } else localizedRecordCount++;
    }
    return { status: 'passed', artifact: artifactPath, bytes: archive.bytes, mode: config.mode,
      dataRecordCount: keys.length, localizedRecordCount, apiEndpoint: endpoint,
      configModuleBytes: configBytes.byteLength, scriptureModuleBytes: recordsBytes.byteLength,
      parser: archive.parser || 'injected archive reader',
      checks: { actualArchiveMembers: 'passed', expectedMode: expectedMode || 'not specified',
        bundledText: config.mode === 'api' ? 'absent from generated scripture records' : 'allowed',
        endpoint: config.mode === 'api' ? 'HTTPS syntax checked; reachability not checked' : 'not applicable' } };
  } finally {
    if (typeof archive.free === 'function') archive.free();
  }
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: { 'expected-mode': { type: 'string' } } });
  if (positionals.length !== 1) { console.error('Usage: node scripts/check-agent-package.mjs <archive.aix> [--expected-mode api|bundled]'); process.exitCode = 1; }
  else checkAgentPackage(positionals[0], { expectedMode: values['expected-mode'] })
    .then((summary) => console.log(JSON.stringify(summary, null, 2)))
    .catch((error) => { console.error(error.message); process.exitCode = 1; });
}
