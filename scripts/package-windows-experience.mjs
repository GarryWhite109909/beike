import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { buildVerifier, buildBrowserTool } from './windows-experience/build-verify.mjs';
import { bundlePython } from './windows-experience/python-runtime.mjs';
import { buildSync } from 'esbuild';
import { load } from 'js-yaml';
import { parseEnv } from 'node:util';
import { createHash } from 'node:crypto';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
process.chdir(root);
const source = path.resolve('.next/standalone');
if (!process.argv.includes('--reuse-build')) {
  execFileSync(process.execPath, ['node_modules/next/dist/bin/next', 'build'], {
    stdio: 'inherit',
    env: {
      ...process.env,
      BEIKE_DESKTOP_BUILD: '1',
      NEXT_PUBLIC_WORKBENCH_ENABLED: 'true',
      NEXT_TELEMETRY_DISABLED: '1',
    },
  });
}
if (
  !fs.readFileSync(path.join(source, 'server.js'), 'utf8').includes('"preloadEntriesOnStart":false')
)
  throw Error('Rebuild the desktop standalone server before packaging');
const tools = path.resolve('scripts/windows-experience');
const pg = process.env.BEIKE_POSTGRES || 'C:/Program Files/PostgreSQL/16';
fs.mkdirSync('output', { recursive: true });
const out = fs.mkdtempSync(path.resolve('output/setup-'));
const stage = path.join(out, 'payload');
const app = path.join(stage, 'app');
console.log(out);
const mkdir = (dir) => fs.mkdirSync(dir, { recursive: true });
const copy = (src, dst) => {
  mkdir(path.dirname(dst));
  fs.copyFileSync(src, dst);
};
const links = [];
const dirs = new Map();
function compact(rel) {
  return rel.replace(/^node_modules\\\.pnpm\\([^\\]+)/, (_, name) => {
    if (!dirs.has(name)) dirs.set(name, name === 'node_modules' ? name : 'p' + dirs.size);
    return 'node_modules\\.pnpm\\' + dirs.get(name);
  });
}
function tree(src, dst, filter = () => true) {
  if (!filter(src)) return;
  const info = fs.lstatSync(src);
  if (info.isSymbolicLink()) {
    const target = path.relative(root, fs.realpathSync(src));
    if (!target.startsWith('node_modules\\.pnpm\\') || !src.startsWith(source + path.sep))
      throw Error('Unexpected link ' + src);
    const to = compact(target);
    links.push([path.relative(app, dst), to]);
    if (!fs.existsSync(path.join(source, target)))
      tree(path.join(root, target), path.join(app, to));
    return;
  }
  if (info.isDirectory()) {
    mkdir(dst);
    for (const name of fs.readdirSync(src)) {
      const child = path.join(src, name);
      const dest =
        src === path.join(source, 'node_modules', '.pnpm')
          ? path.join(app, compact(path.relative(source, child)))
          : path.join(dst, name);
      tree(child, dest, filter);
    }
  } else copy(src, dst);
}
// Standalone tracing has already copied the files referenced by these build lists.
const chunks = path.join(source, '.next/server/chunks');
const sources = [];
const index = {};
let offset = 0;
tree(path.join(source, '.next'), path.join(app, '.next'), (file) => {
  if (file.endsWith('.nft.json')) return false;
  // Only Turbopack module tables are loaded through the archive. Keep the
  // runtime, worker entry points, route files and client assets on disk.
  if (
    file.startsWith(chunks + path.sep) &&
    file.endsWith('.js') &&
    !file.includes('[worker thread]')
  ) {
    const bytes = fs.readFileSync(file);
    if (bytes.subarray(0, 16).toString() === 'module.exports=[') {
      index[path.relative(chunks, file)] = [offset, bytes.length];
      sources.push(bytes);
      offset += bytes.length;
      return false;
    }
  }
  return true;
});
console.log('Bundled server chunks:', sources.length);
for (const name of ['node_modules', 'package.json', 'server.js'])
  tree(path.join(source, name), path.join(app, name));
// Cache dependency source reads in the same archive. Leave the original files
// intact for Node's package resolution and standalone worker processes.
const dependencies = {};
const modulesDir = path.join(app, 'node_modules');
for (const entry of fs.readdirSync(modulesDir, { recursive: true, withFileTypes: true })) {
  if (!entry.isFile() || !/\.[cm]?js$/.test(entry.name)) continue;
  const file = path.join(entry.parentPath, entry.name);
  const bytes = fs.readFileSync(file);
  dependencies[path.relative(app, file)] = [offset, bytes.length];
  sources.push(bytes);
  offset += bytes.length;
}
fs.writeFileSync(path.join(app, 'chunks.bin'), Buffer.concat(sources));
fs.writeFileSync(path.join(app, 'chunks.json'), JSON.stringify({ index, dependencies }));
copy(path.join(tools, 'chunks.cjs'), path.join(app, 'chunks.cjs'));
// Standalone tracing keeps sharp's native binding but skips its runtime DLLs.
const sharpLib = links.find(([src]) => src.endsWith('\\@img\\sharp-win32-x64'))?.[1];
if (!sharpLib) throw Error('Missing Windows sharp binding');
const sharpSource = fs.realpathSync('node_modules/sharp');
const vips = path.resolve(sharpSource, '../@img/sharp-win32-x64/lib');
const dlls = fs.readdirSync(vips).filter((file) => /^libvips.*\.dll$/i.test(file));
if (dlls.length < 2) throw Error('Missing Windows libvips');
for (const file of dlls) copy(path.join(vips, file), path.join(app, sharpLib, 'lib', file));
for (const name of [
  '.next/static',
  'public',
  'skills/agent-runtime',
  'skills/classroom',
  'skills/openmaic',
  'skills/pbl',
  'lib/prompts/templates',
  'lib/prompts/snippets',
  'packages/@openmaic/generation/templates',
  'packages/@openmaic/generation/snippets',
]) {
  if (fs.existsSync(name)) tree(name, path.join(app, name));
}
for (const file of [
  'lib/server/agent-runtime/import-pptx-worker.mjs',
  'lib/server/material-extraction/document-image-worker.mjs',
]) {
  buildSync({
    entryPoints: [file],
    outfile: path.join(app, file),
    platform: 'node',
    format: 'esm',
    target: 'node22',
    bundle: true,
    minify: true,
    banner: {
      js: "import {createRequire as nodeRequire} from 'node:module'; const require=nodeRequire(import.meta.url);",
    },
    external: ['@napi-rs/canvas', 'sharp', 'canvas'],
  });
}
for (const [src, target] of links) {
  if (!fs.existsSync(path.join(app, target))) throw Error('Missing link target ' + target);
}
fs.writeFileSync(path.join(stage, 'links.json'), JSON.stringify(links));
fs.writeFileSync(path.join(app, 'openmaic.yml'), 'allowUserKeys: true\n');
for (const name of ['bin', 'lib', 'share']) {
  tree(
    path.join(pg, name),
    path.join(stage, 'postgres', name),
    (file) =>
      name !== 'bin' ||
      !file.endsWith('.exe') ||
      /^(initdb|pg_ctl|postgres)\.exe$/i.test(path.basename(file)),
  );
}
for (const file of [
  'LICENSE',
  'output/node-license.txt',
  path.join(pg, 'server_license.txt'),
  path.join(pg, 'commandlinetools_3rd_party_licenses.txt'),
])
  copy(file, path.join(stage, 'licenses', path.basename(file)));
for (const [name, short] of dirs) {
  if (short === 'node_modules') continue;
  const modules = path.join('node_modules/.pnpm', name, 'node_modules');
  if (!fs.existsSync(modules)) continue;
  function notices(dir) {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (!e.isDirectory()) continue;
      const folder = path.join(dir, e.name);
      if (e.name.startsWith('@')) {
        notices(folder);
        continue;
      }
      for (const n of fs.readdirSync(folder))
        if (
          /^(license|licence|notice|copying)(\..*)?$/i.test(n) &&
          fs.statSync(path.join(folder, n)).isFile()
        )
          copy(path.join(folder, n), path.join(stage, 'licenses', short, e.name, n));
    }
  }
  notices(modules);
}
const verifier = buildVerifier(path.join(stage, 'verify.mjs'));
const browserTool = buildBrowserTool(path.join(stage, 'browser-tool.mjs'));
fs.copyFileSync(
  path.resolve(tools, 'browser-script-runner.cjs'),
  path.join(stage, 'browser-script-runner.cjs'),
);
const verifierPackages = new Set();
for (const input of [
  ...Object.keys(verifier.metafile.inputs),
  ...Object.keys(browserTool.metafile.inputs),
]) {
  const parts = input.split('/node_modules/');
  if (parts.length === 1) continue;
  const last = parts.pop().split('/');
  const moduleName = last.slice(0, last[0].startsWith('@') ? 2 : 1).join('/');
  const folder = path.join(parts.join('/node_modules/'), 'node_modules', moduleName);
  if (verifierPackages.has(folder) || !fs.existsSync(folder)) continue;
  verifierPackages.add(folder);
  for (const name of fs.readdirSync(folder)) {
    if (
      /^(license|licence|notice|copying)(\..*)?$/i.test(name) &&
      fs.statSync(path.join(folder, name)).isFile()
    )
      copy(
        path.join(folder, name),
        path.join(stage, 'licenses', 'verifier', String(verifierPackages.size), moduleName, name),
      );
  }
}
copy(process.execPath, path.join(stage, 'node.exe'));
// Offline Node packages for local_terminal: three, typescript and esbuild (+ its platform binary).
const nodeLibs = path.join(app, 'node-libs', 'node_modules');
fs.mkdirSync(nodeLibs, { recursive: true });
function copyNodeLib(name, destName = name, filter) {
  const from = fs.realpathSync(path.join(root, 'node_modules', name));
  fs.cpSync(from, path.join(nodeLibs, destName), {
    recursive: true,
    dereference: true,
    ...(filter ? { filter } : {}),
  });
}
copyNodeLib('three');
copyNodeLib('typescript');
copyNodeLib('esbuild', 'esbuild', (src) => !src.endsWith(path.sep + 'node_modules'));
const esbuildPlatform = path.join(
  path.dirname(fs.realpathSync(path.join(root, 'node_modules', 'esbuild'))),
  '@esbuild',
  'win32-x64',
);
fs.cpSync(fs.realpathSync(esbuildPlatform), path.join(nodeLibs, '@esbuild', 'win32-x64'), {
  recursive: true,
  dereference: true,
});
bundlePython(app);
execFileSync(
  path.join(process.env.WINDIR, 'Microsoft.NET/Framework64/v4.0.30319/csc.exe'),
  [
    '/nologo',
    '/target:winexe',
    '/platform:x64',
    '/codepage:65001',
    '/out:' + path.join(app, 'ApproveCommand.exe'),
    path.join(tools, 'ApproveCommand.cs'),
  ],
  { stdio: 'inherit' },
);
copy(path.join(tools, 'desktop.cjs'), path.join(stage, 'desktop.cjs'));
// Microsoft.Web.WebView2 1.0.3537.50 (NuGet), extracted into output/wv.
const webview = path.resolve('output/wv');
const bindings = ['Core', 'WinForms'].map((name) => 'Microsoft.Web.WebView2.' + name + '.dll');
for (const file of bindings) copy(path.join(webview, 'lib/net462', file), path.join(stage, file));
copy(
  path.join(webview, 'runtimes/win-x64/native/WebView2Loader.dll'),
  path.join(stage, 'WebView2Loader.dll'),
);
for (const name of ['LICENSE.txt', 'NOTICE.txt'])
  copy(path.join(webview, name), path.join(stage, 'licenses/WebView2', name));
copy('output/MicrosoftEdgeWebview2Setup.exe', path.join(out, 'MicrosoftEdgeWebview2Setup.exe'));
execFileSync(
  path.join(process.env.WINDIR, 'Microsoft.NET/Framework64/v4.0.30319/csc.exe'),
  [
    '/nologo',
    '/target:winexe',
    '/platform:x64',
    ...bindings.map((file) => '/reference:' + path.join(stage, file)),
    '/codepage:65001',
    '/win32icon:app/favicon.ico',
    '/out:' + path.join(stage, 'Beike.exe'),
    path.join(tools, 'Launcher.cs'),
  ],
  { stdio: 'inherit' },
);
const checks = [];
for (const file of ['openmaic.yml', 'openmaic.yaml']) {
  if (!fs.existsSync(file)) continue;
  const cfg = load(fs.readFileSync(file, 'utf8'));
  for (const provider of Object.values(cfg?.providers ?? {})) {
    if (typeof provider?.apiKey === 'string' && provider.apiKey.length >= 8)
      checks.push(provider.apiKey);
  }
}
for (const file of ['.env', '.env.local', '.env.production', '.env.production.local']) {
  if (fs.existsSync(file))
    for (const [k, v] of Object.entries(parseEnv(fs.readFileSync(file, 'utf8'))))
      if (v.length >= 12 && /KEY|SECRET|TOKEN|PASSWORD|DATABASE_URL/.test(k)) checks.push(v);
}
for (const file of ['key.txt', 'data/instance-secret.key'])
  if (fs.existsSync(file))
    checks.push(
      ...fs
        .readFileSync(file, 'utf8')
        .split(/\s+/)
        .filter((s) => s.length >= 16),
    );
const deny = checks.map((v) => Buffer.from(v));
let count = 0,
  size = 0;
function audit(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const file = path.join(dir, e.name);
    if (
      e.isSymbolicLink() ||
      /^(\.env($|\.)|instance-secret\.key$|key\.txt$|PG_VERSION$|\.git$|.*\.pem$)/i.test(e.name) ||
      file === path.join(app, 'data')
    )
      throw Error('Private file ' + file);
    if (e.isDirectory()) {
      audit(file);
      continue;
    }
    const bytes = fs.readFileSync(file);
    if (deny.some((value) => bytes.includes(value)))
      throw Error('Local value detected, excluded from release: ' + file);
    if (
      /^openmaic\.ya?ml$/i.test(e.name) &&
      (file !== path.join(app, 'openmaic.yml') || String(bytes) !== 'allowUserKeys: true\n')
    )
      throw Error('Unexpected model configuration');
    count++;
    size += bytes.length;
  }
}
audit(stage);
console.log({ count, size, links: links.length, privateMatches: 0 });
// Extract the runtime first, then expand independent trees concurrently.
function pack(name, entries) {
  const archive = path.join(out, name + '.tgz');
  if (!process.env.BEIKE_PYTHON) {
    execFileSync('tar.exe', ['-czf', archive, '-C', stage, ...entries], { stdio: 'inherit' });
    return;
  }
  execFileSync(
    process.env.BEIKE_PYTHON,
    [
      '-c',
      [
        'import sys, tarfile',
        'with tarfile.open(sys.argv[1], "w:gz", compresslevel=4) as archive:',
        '    for entry in sys.argv[2:]: archive.add(entry, arcname=entry)',
      ].join('\n'),
      archive,
      ...entries,
    ],
    { cwd: stage, stdio: 'inherit' },
  );
}
pack('runtime', ['node.exe']);
pack('modules', ['app/node_modules']);
pack('workspace', ['app/.next']);
pack('resources', [
  ...fs.readdirSync(stage).filter((name) => name !== 'app' && name !== 'node.exe'),
  ...fs
    .readdirSync(app)
    .filter((name) => !['node_modules', '.next'].includes(name))
    .map((name) => 'app/' + name),
]);
copy(path.join(tools, 'setup.nsi'), path.join(out, 'setup.nsi'));
copy(path.join(tools, 'upgrade.cjs'), path.join(out, 'upgrade.cjs'));
copy(path.join(pg, 'installer/vcredist_x64.exe'), path.join(out, 'vc_redist.x64.exe'));
execFileSync(
  path.resolve('output/nsis/Bin/makensis.exe'),
  ['/INPUTCHARSET', 'UTF8', '/V2', 'setup.nsi'],
  { cwd: out, stdio: 'inherit' },
);
const exe = path.join(out, 'Beike-Setup-x64.exe');
const sha = createHash('sha256').update(fs.readFileSync(exe)).digest('hex');
console.log({ exe, sha });
fs.writeFileSync(
  path.join(out, 'audit.json'),
  JSON.stringify({ count, size, links: links.length, privateMatches: 0, sha }, null, 2),
);
