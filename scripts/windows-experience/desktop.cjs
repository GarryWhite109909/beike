const fs = require('node:fs');
const path = require('node:path');
const net = require('node:net');
const crypto = require('node:crypto');
const { spawn, spawnSync } = require('node:child_process');
const root = __dirname;
const app = path.join(root, 'app');
const home = path.join(process.env.LOCALAPPDATA, 'BeikeExperience');
const db = path.join(home, 'postgres');
const data = path.join(home, 'data');
const log = path.join(home, 'startup.log');
const pgRuntime = path.join(root, 'postgres');
const mode = process.argv[2];
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const env = Object.fromEntries(
  Object.entries(process.env).filter(([key]) =>
    /^(SystemRoot|WINDIR|LOCALAPPDATA|APPDATA|TEMP|TMP|ProgramFiles|ProgramFiles\(x86\)|ProgramData|USERPROFILE|USERNAME|ComSpec|SystemDrive|HOMEDRIVE|HOMEPATH|OS|PROCESSOR_ARCHITECTURE|NUMBER_OF_PROCESSORS)$/i.test(
      key,
    ),
  ),
);
env.PATH =
  path.join(pgRuntime, 'bin') + ';' + path.join(env.SystemRoot, 'System32') + ';' + env.SystemRoot;
const opts = { env, windowsHide: true, cwd: root };
const pipe =
  '\\\\.\\pipe\\BeikeExperience-' +
  crypto.createHash('sha256').update(home).digest('hex').slice(0, 22);
const pg = (name, args, allowFail = false) => {
  // postgres can inherit pg_ctl's handles. Waiting for EOF on captured
  // pipes then takes the full timeout even after pg_ctl has exited.
  const fd = fs.openSync(log, 'a');
  let result;
  try {
    result = spawnSync(path.join(pgRuntime, 'bin', name + '.exe'), args, {
      ...opts,
      stdio: ['ignore', fd, fd],
      timeout: name === 'initdb' ? 240000 : 90000,
    });
  } finally {
    fs.closeSync(fd);
  }
  if (!allowFail && result.status !== 0)
    throw Error(name + ' failed ' + (result.error || 'exit code ' + result.status));
  return result.status;
};
const pgCtl = (args, allowFail) => pg('pg_ctl', ['-D', db, ...args], allowFail);
function links(remove = false) {
  const entries = JSON.parse(fs.readFileSync(path.join(root, 'links.json'), 'utf8'));
  for (const [rel, target] of entries) {
    const file = path.resolve(app, rel),
      dest = path.resolve(app, target);
    if (!file.startsWith(app + path.sep) || !dest.startsWith(app + path.sep))
      throw Error('Invalid package layout');
    const old = fs.lstatSync(file, { throwIfNoEntry: false });
    if (old?.isSymbolicLink()) fs.unlinkSync(file);
    if (!remove) {
      if (!fs.statSync(dest).isDirectory()) throw Error('Missing package ' + target);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.symlinkSync(dest, file, 'junction');
    }
  }
  const local = path.join(app, 'data');
  if (fs.lstatSync(local, { throwIfNoEntry: false })?.isSymbolicLink()) fs.unlinkSync(local);
  if (!remove) {
    fs.mkdirSync(data, { recursive: true });
    fs.symlinkSync(data, local, 'junction');
  }
}
// initdb writes the Windows code-page path to its share directory into UTF-8
// bootstrap SQL. Only that path needs an ASCII alias, only on first use.
function initialize(keyFile) {
  const share = path.join(pgRuntime, 'share');
  const init = (source) =>
    pg('initdb', [
      '-D',
      db,
      '-L',
      source,
      '-U',
      'postgres',
      '--auth=scram-sha-256',
      '--pwfile=' + keyFile,
      '--encoding=UTF8',
      '--locale=C',
    ]);
  const ascii = (s) => !/[^\x00-\x7f]/.test(s);
  if (ascii(share)) return init(share);
  const temp = [home, env.TEMP, env.TMP].find(
    (dir) => dir && path.isAbsolute(dir) && ascii(dir) && fs.existsSync(dir),
  );
  if (temp) {
    const alias = path.join(temp, 'beike-init-' + crypto.randomUUID());
    fs.symlinkSync(share, alias, 'junction');
    try {
      return init(alias);
    } finally {
      fs.unlinkSync(alias);
    }
  }
  // A localized profile can put every writable path under a non-ASCII name.
  // subst refuses occupied drive letters. Remove only a mapping we created.
  const subst = (drive, target) =>
    spawnSync(path.join(env.SystemRoot, 'System32', 'subst.exe'), [drive, target], opts).status ===
    0;
  for (const letter of 'ZYXWVUTSRQPONMLKJIHGFED') {
    const drive = letter + ':';
    if (!subst(drive, pgRuntime)) continue;
    try {
      return init(drive + '/share');
    } finally {
      if (!subst(drive, '/D')) fs.appendFileSync(log, 'Failed to release ' + drive + '\n');
    }
  }
  throw Error('Cannot create a temporary path for initialization');
}
function command(message) {
  return new Promise((resolve, reject) => {
    // Windows named pipes do not support TCP half-close. Keep the reader
    // connected until the supervisor replies and closes the connection.
    const client = net.connect(pipe, () => client.write(message + '\n'));
    client.setEncoding('utf8');
    let value = '';
    client.on('data', (s) => (value += s));
    client.on('end', () => {
      client.end();
      resolve(value);
    });
    client.on('error', (e) =>
      e.code === 'ENOENT' || e.code === 'ECONNREFUSED' ? resolve(null) : reject(e),
    );
    client.setTimeout(420000, () => client.destroy(Error('Startup timed out')));
  });
}
async function freePort(port = 0) {
  const sock = net.createServer();
  try {
    await new Promise((ok, fail) => sock.once('error', fail).listen(port, '127.0.0.1', ok));
    const chosen = sock.address().port;
    await new Promise((resolve) => sock.close(resolve));
    return chosen;
  } catch (err) {
    if (port && err.code === 'EADDRINUSE') return freePort();
    throw err;
  }
}
async function serve() {
  let web,
    started = false,
    stopping = false;
  const stop = async () => {
    if (stopping) return;
    stopping = true;
    if (web && web.exitCode === null && web.signalCode === null) {
      const exited = new Promise((resolve) => web.once('exit', resolve));
      web.kill();
      await exited;
    }
    if (started) pgCtl(['stop', '-m', 'fast', '-w']);
  };
  let ready;
  const control = net.createServer((sock) => {
    let msg = '';
    sock.on('error', () => {});
    sock.setTimeout(420000, () => sock.destroy());
    sock.on('data', async (s) => {
      msg += s;
      if (msg.length > 16) return sock.destroy();
      if (!msg.includes('\n')) return;
      sock.pause();
      msg = msg.trim();
      if (msg !== 'open' && msg !== 'stop') return sock.destroy();
      try {
        const url = await ready;
        if (msg === 'stop') {
          await stop();
          sock.end('stopped');
          control.close();
        } else sock.end(url);
      } catch {
        sock.end('failed');
      }
    });
  });
  await new Promise((resolve, reject) => control.once('error', reject).listen(pipe, resolve));
  ready = (async () => {
    const keyFile = path.join(home, 'database.password');
    if (!fs.existsSync(keyFile))
      fs.writeFileSync(keyFile, crypto.randomBytes(32).toString('hex'), { flag: 'wx' });
    if (!fs.existsSync(path.join(db, 'PG_VERSION'))) {
      initialize(keyFile);
    }
    if (pgCtl(['status'], true) === 0) pgCtl(['stop', '-m', 'fast', '-w']);
    const databasePort = await freePort();
    pgCtl([
      '-o',
      '-p ' + databasePort + ' -h 127.0.0.1',
      '-l',
      path.join(home, 'postgres.log'),
      'start',
      '-w',
    ]);
    started = true;
    // Keep WebView2 storage on the same origin when the default port is busy.
    const portFile = path.join(home, 'port.txt');
    const last = fs.existsSync(portFile) ? Number(fs.readFileSync(portFile, 'utf8')) : 3210;
    const port = await freePort(
      Number.isInteger(last) && last >= 1024 && last <= 65535 ? last : 3210,
    );
    fs.writeFileSync(portFile, String(port));
    const url = 'http://127.0.0.1:' + port;
    // Chrome first: some Edge installs fail to start headless under automation.
    // Every installed candidate is handed to the worker as a fallback.
    const browsers = [
      path.join(env.ProgramFiles, 'Google/Chrome/Application/chrome.exe'),
      path.join(env['ProgramFiles(x86)'], 'Google/Chrome/Application/chrome.exe'),
      path.join(
        env['ProgramFiles(x86)'] || env.ProgramFiles,
        'Microsoft/Edge/Application/msedge.exe',
      ),
      path.join(env.ProgramFiles, 'Microsoft/Edge/Application/msedge.exe'),
    ].filter((file, index, all) => fs.existsSync(file) && all.indexOf(file) === index);
    const browser = browsers[0];
    const serverEnv = {
      ...(browser
        ? {
            BEIKE_BROWSER: browser,
            BEIKE_BROWSER_CANDIDATES: JSON.stringify(browsers),
            BEIKE_VERIFY_WORKER: path.join(root, 'verify.mjs'),
            BEIKE_BROWSER_WORKER: path.join(root, 'browser-tool.mjs'),
          }
        : {}),
      ...env,
      PORT: String(port),
      HOSTNAME: '127.0.0.1',
      OWNER_SINGLE_USER: 'true',
      BEIKE_DESKTOP_TOOLS: app,
      BEIKE_WORKSPACES: path.join(home, 'workspaces'),
      OPENMAIC_AGENT_RUNTIME_ENABLED: 'true',
      NEXT_PUBLIC_WORKBENCH_ENABLED: 'true',
      NEXT_TELEMETRY_DISABLED: '1',
      OPENMAIC_CONFIG: path.join(app, 'openmaic.yml'),
      DATABASE_URL:
        'postgresql://postgres:' +
        fs.readFileSync(keyFile, 'utf8').trim() +
        '@127.0.0.1:' +
        databasePort +
        '/postgres',
    };
    const fd = fs.openSync(log, 'a');
    web = spawn(process.execPath, ['--require', './chunks.cjs', 'server.js'], {
      ...opts,
      cwd: app,
      env: serverEnv,
      stdio: ['ignore', fd, fd],
    });
    fs.closeSync(fd);
    web.once('exit', () => {
      if (!stopping) stop().finally(() => control.close());
    });
    // Let cold connection and schema setup finish before retrying.
    const until = Date.now() + 120000;
    while (Date.now() < until && web.exitCode === null) {
      const r = await fetch(url + '/api/model-config', {
        signal: AbortSignal.timeout(20000),
      }).catch(() => null);
      if (r?.ok && (await r.json()).providers) {
        const skills = await fetch(url + '/api/agent/skills', {
          signal: AbortSignal.timeout(10000),
        });
        if (!skills.ok || !(await skills.json()).some((s) => s.id === 'interactive-lab'))
          throw Error('Agent skills unavailable');
        return url;
      }
      await wait(400);
    }
    throw Error('Application failed its readiness check');
  })();
  try {
    await ready;
  } catch (err) {
    await stop();
    control.close();
    throw err;
  }
}
async function main() {
  fs.mkdirSync(home, { recursive: true });
  if (mode === 'install') return links();
  if (mode === 'serve') return serve();
  if (mode === 'stop' || mode === 'uninstall') {
    const response = await command('stop');
    if (response !== null && response !== 'stopped') throw Error('Unable to stop app');
    if (fs.existsSync(path.join(db, 'PG_VERSION')) && pgCtl(['status'], true) === 0)
      pgCtl(['stop', '-m', 'fast', '-w']);
    if (mode === 'uninstall') links(true);
    return;
  }
  let url = await command('open');
  if (!url) {
    const fd = fs.openSync(log, 'a');
    const worker = spawn(process.execPath, [__filename, 'serve'], {
      ...opts,
      detached: true,
      stdio: ['ignore', fd, fd],
    });
    fs.closeSync(fd);
    worker.unref();
    for (let i = 0; i < 100 && !url; i++) {
      await wait(150);
      url = await command('open');
      if (worker.exitCode !== null && !url) break;
    }
  }
  if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(url)) throw Error('Server not ready');
  // An existing supervisor can outlive its database. Probe an owner-scoped read
  // before handing the origin to the desktop host, including on a warm start.
  const stages = await fetch(url + '/api/stages', {
    signal: AbortSignal.timeout(20000),
    redirect: 'error',
  });
  if (!stages.ok || !Array.isArray((await stages.json()).stages))
    throw Error('Local course database unavailable');
  console.log(url);
}
main().catch((e) => {
  fs.appendFileSync(log, new Date().toISOString() + ' ' + e.stack + '\n');
  process.exitCode = 1;
});
