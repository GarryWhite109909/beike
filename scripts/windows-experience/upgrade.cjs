// Run with the freshly unpacked Node runtime. Never execute an uninstall
// command taken from the registry or recursively delete an installation root.
const fs = require('node:fs');
const path = require('node:path');
const { execFile, execFileSync } = require('node:child_process');
const run = require('node:util').promisify(execFile);
const stage = path.dirname(process.execPath);
const target = path.dirname(stage);
const previous = process.argv[3];
const profile = path.join(process.env.LOCALAPPDATA, 'BeikeExperience');
const owned = [
  'app',
  'licenses',
  'postgres',
  'node.exe',
  'desktop.cjs',
  'links.json',
  'Beike.exe',
  'Uninstall.exe',
  'verify.mjs',
  'WebView2Loader.dll',
  'Microsoft.Web.WebView2.Core.dll',
  'Microsoft.Web.WebView2.WinForms.dll',
];
const stat = (p) => fs.lstatSync(p, { throwIfNoEntry: false });
const canonical = (p) => fs.realpathSync.native(p).toLowerCase();
const overlaps = (a, b) => a === b || a.startsWith(b + path.sep) || b.startsWith(a + path.sep);
const requireValid = (ok) => {
  if (!ok) throw Error('Unexpected installation layout');
};
// File indexing and recently stopped processes can briefly hold handles.
function move(source, dest) {
  for (let attempt = 0; ; attempt++) {
    try {
      return fs.renameSync(source, dest);
    } catch (error) {
      if (attempt >= 12 || !['EBUSY', 'EACCES', 'EPERM'].includes(error.code)) throw error;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 250);
    }
  }
}
function checkRoot(root) {
  requireValid(stat(root)?.isDirectory() && path.dirname(root) !== root);
  const actual = canonical(root);
  const data = fs.existsSync(profile) ? canonical(profile) : path.resolve(profile).toLowerCase();
  requireValid(!overlaps(actual, data));
}
function checkApp(root) {
  for (const name of ['app', 'licenses', 'postgres'])
    requireValid(stat(path.join(root, name))?.isDirectory());
  for (const name of [
    'Beike.exe',
    'Uninstall.exe',
    'node.exe',
    'desktop.cjs',
    'links.json',
    'app/server.js',
    'postgres/bin/pg_ctl.exe',
  ])
    requireValid(stat(path.join(root, name))?.isFile());
  requireValid(
    JSON.parse(fs.readFileSync(path.join(root, 'app/package.json'), 'utf8')).name === 'openmaic',
  );
  const data = stat(path.join(root, 'app/data'));
  requireValid(!data || data.isSymbolicLink());
  requireValid(!stat(path.join(root, 'postgres/PG_VERSION')));
}
function desktop(root, action) {
  execFileSync(process.execPath, [path.join(root, 'desktop.cjs'), action], {
    cwd: root,
    windowsHide: true,
    timeout: 90000,
    stdio: 'ignore',
  });
}
async function extract() {
  const tar = path.join(process.env.SystemRoot, 'System32', 'tar.exe');
  fs.mkdirSync(path.join(stage, 'app'));
  // Wait for every writer to exit, even on failure, before NSIS cleans the stage.
  const results = await Promise.allSettled(
    ['workspace', 'modules', 'resources'].map((name) =>
      run(tar, ['-xzf', name + '.tgz'], { cwd: stage, windowsHide: true }),
    ),
  );
  for (const result of results) if (result.status === 'rejected') throw result.reason;
}
function upgrade() {
  checkRoot(target);
  checkApp(stage);
  const inPlace = previous && canonical(previous) === canonical(target);
  if (!inPlace) {
    requireValid(fs.readdirSync(target).every((entry) => entry === path.basename(stage)));
  }
  if (previous) {
    checkRoot(previous);
    checkApp(previous);
    requireValid(inPlace || !overlaps(canonical(previous), canonical(target)));
    // Stop shared services before moving their binaries. Keep all old junctions
    // intact until commit, so rollback needs only same-volume renames.
    desktop(stage, 'stop');
  }
  const backup = previous && fs.mkdtempSync(path.join(previous, '.beike-old-'));
  const saved = [];
  const installed = [];
  try {
    if (previous) {
      for (const name of owned) {
        const source = path.join(previous, name);
        if (!stat(source)) continue;
        requireValid(stat(source).isFile() || ['app', 'licenses', 'postgres'].includes(name));
        move(source, path.join(backup, name));
        saved.push(name);
      }
    }
    for (const name of owned) {
      const source = path.join(stage, name);
      const dest = path.join(target, name);
      requireValid(!stat(dest));
      // The staged runtime is running. NSIS unlinks its staging name on exit.
      if (name === 'node.exe') {
        try {
          fs.linkSync(source, dest);
        } catch {
          fs.copyFileSync(source, dest, fs.constants.COPYFILE_EXCL);
        }
      } else move(source, dest);
      installed.push(name);
    }
    desktop(target, 'install');
  } catch (error) {
    for (const name of installed.reverse()) {
      const file = path.join(target, name);
      if (name === 'node.exe') fs.unlinkSync(file);
      else move(file, path.join(stage, name));
    }
    for (const name of saved.reverse()) move(path.join(backup, name), path.join(previous, name));
    if (backup) fs.rmdirSync(backup);
    throw error;
  }
  if (backup) {
    // Node removes junctions themselves, never their targets (notably app/data).
    try {
      fs.rmSync(backup, { recursive: true, maxRetries: 3 });
      if (!inPlace && !fs.readdirSync(previous).length) fs.rmdirSync(previous);
    } catch {
      process.exitCode = 2;
    }
  }
}
async function main() {
  requireValid(process.argv[2] === stage && path.extname(stage).toLowerCase() === '.tmp');
  if (previous === '--extract') return extract();
  if (previous === '--cleanup') {
    for (const name of owned) {
      if (name !== 'node.exe')
        fs.rmSync(path.join(stage, name), { recursive: true, force: true, maxRetries: 3 });
    }
  } else upgrade();
}
main().catch((error) => {
  fs.appendFileSync(path.join(__dirname, 'upgrade.log'), String(error.stack) + '\n');
  process.exitCode = 1;
});

