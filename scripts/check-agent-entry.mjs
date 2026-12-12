import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const require = createRequire(import.meta.url);

/**
 * Inspect the actual packaged dispatch metadata with the WASM reader bundled in
 * our pinned official @yodaos-pkg/aix-cli 0.13.0. These are inspected local
 * exports (AixReaderWasm/read_file/get_pages/get_tools), not a recreated parser.
 * This checks the immersive Page entry contract; it cannot prove device activation.
 */
export async function checkAgentEntry(artifactPath = 'dist/rokid-daily-scripture-agent.aix') {
  const absolutePath = resolve(artifactPath);
  const cliDirectory = dirname(require.resolve('@yodaos-pkg/aix-cli/package.json'));
  const { AixReaderWasm } = require(join(cliDirectory, 'dist', 'pkg', 'aix_web.js'));
  const reader = new AixReaderWasm(new Uint8Array(await readFile(absolutePath)));
  try {
    const app = JSON.parse(new TextDecoder().decode(reader.read_file('app.json')));
    const tools = reader.get_tools();
    const pages = reader.get_pages();
    const entry = app.entryPagePath;
    const first = Array.isArray(tools) ? tools[0] : undefined;
    const actual = `entryPagePath=${JSON.stringify(entry)}, firstTool=${JSON.stringify(first?.function?.name)}, target=${JSON.stringify(first?.target)}`;
    if (typeof entry !== 'string' || !entry || !Array.isArray(app.pages) || !app.pages.includes(entry)) {
      throw new Error(`Packaged Agent must explicitly declare a valid immersive entry page; ${actual}`);
    }
    if (!Array.isArray(pages) || !pages.some((page) => page.name === entry)) {
      throw new Error(`Packaged entry page could not be resolved by the official AIX reader; ${actual}`);
    }
    if (!first || first.function?.name !== entry || first.target !== '_blank') {
      throw new Error(`Packaged default tool must open the declared entry with target _blank; ${actual}`);
    }
    return {
      status: 'passed', artifact: artifactPath, parser: '@yodaos-pkg/aix-cli bundled AixReaderWasm',
      entryPagePath: entry, defaultTool: first.function.name, target: first.target,
      pageCount: pages.length, toolCount: tools.length,
      agentId: reader.get_agent_id() ?? null, buildVersion: reader.get_version() ?? null,
      scope: 'Packaged entry/tool metadata only; device activation remains separately verified',
    };
  } finally {
    reader.free();
  }
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  checkAgentEntry(process.argv[2]).then((report) => {
    console.log(JSON.stringify(report, null, 2));
  }).catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
