/**
 * Runtime discovery for the local headless-browser workers.
 *
 * The packaged Windows app passes BEIKE_BROWSER / *_WORKER through its
 * launcher. A repo checkout (pnpm dev) has no launcher, so discover an
 * installed Chrome/Edge and build the same workers on demand. Packaged
 * deployments keep their explicit environment unchanged.
 */
import { copyFileSync, existsSync, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';

export type BrowserKind = 'verify' | 'browser';

export interface BrowserRuntime {
  browser: string;
  browserCandidates: string[];
  worker: string;
  /** Repo source entrypoint: bundle it before spawning. Packaged workers are ready. */
  needsBundle: boolean;
}

const WORKER_FILES: Record<BrowserKind, { env: string; source: string; bundle: string }> = {
  verify: {
    env: 'BEIKE_VERIFY_WORKER',
    source: 'verify.mjs',
    bundle: 'verify.mjs',
  },
  browser: {
    env: 'BEIKE_BROWSER_WORKER',
    source: 'browser-tool.mjs',
    bundle: 'browser-tool.mjs',
  },
};

/** System Chrome/Edge paths, Chrome first: a broken Edge install must not hide a working Chrome. */
export function installedBrowserPaths(env: NodeJS.ProcessEnv = process.env): string[] {
  const paths: string[] = [];
  if (process.platform === 'win32') {
    for (const root of [env.ProgramFiles, env['ProgramFiles(x86)'], env.LOCALAPPDATA]) {
      if (root) paths.push(path.join(root, 'Google/Chrome/Application/chrome.exe'));
    }
    for (const root of [env['ProgramFiles(x86)'], env.ProgramFiles, env.LOCALAPPDATA]) {
      if (root) paths.push(path.join(root, 'Microsoft/Edge/Application/msedge.exe'));
    }
  } else if (process.platform === 'darwin') {
    paths.push(
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      '/Applications/Chromium.app/Contents/MacOS/Chromium',
      '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    );
  } else {
    paths.push(
      '/usr/bin/google-chrome',
      '/usr/bin/google-chrome-stable',
      '/usr/bin/chromium',
      '/usr/bin/chromium-browser',
      '/usr/bin/microsoft-edge',
    );
  }
  return paths;
}

function uniqueExisting(candidates: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of candidates) {
    const candidate = raw.trim();
    if (!candidate) continue;
    const key = process.platform === 'win32' ? candidate.toLowerCase() : candidate;
    if (seen.has(key)) continue;
    seen.add(key);
    if (existsSync(candidate)) out.push(candidate);
  }
  return out;
}

/** Installed browsers in preference order, including explicitly configured ones. */
export function discoverBrowsers(env: NodeJS.ProcessEnv = process.env): string[] {
  const configured: string[] = [];
  for (const value of [
    env.BEIKE_BROWSER,
    env.ZHIXU_BROWSER,
    env.PUPPETEER_EXECUTABLE_PATH,
  ]) {
    if (value?.trim()) configured.push(value);
  }
  const list = env.BEIKE_BROWSER_CANDIDATES;
  if (list) {
    try {
      const parsed = JSON.parse(list);
      if (Array.isArray(parsed)) {
        for (const item of parsed) if (typeof item === 'string') configured.push(item);
      }
    } catch {
      /* malformed fallback list: keep the explicit paths and defaults */
    }
  }
  return uniqueExisting([...configured, ...installedBrowserPaths(env)]);
}

/**
 * Local auto-discovery is for a checkout/dev server or a single-user desktop
 * launch, never an arbitrary multi-tenant production server. Tests opt out so
 * the web baseline stays deterministic on a developer machine.
 */
export function browserDiscoveryAllowed(env: NodeJS.ProcessEnv = process.env): boolean {
  if (env.NODE_ENV === 'test') return false;
  if (env.OWNER_SINGLE_USER === 'true') return true;
  if (env.ZHIXU_LOCAL_BROWSER === '1') return true;
  if (env.NODE_ENV !== 'production') return true;
  return /^(?:127\.0\.0\.1|localhost|::1)$/i.test(env.HOSTNAME ?? '');
}

/** Repo-checkout worker sources; present in `pnpm dev`, absent in a standalone bundle. */
export function workerSources(env: NodeJS.ProcessEnv = process.env): string | undefined {
  const root = env.ZHIXU_WORKER_SCRIPTS?.trim() || path.join(process.cwd(), 'scripts', 'windows-experience');
  const files = Object.values(WORKER_FILES).map((entry) => path.join(root, entry.source));
  return files.every((file) => existsSync(file)) ? root : undefined;
}

function syncRuntime(kind: BrowserKind, env: NodeJS.ProcessEnv = process.env): BrowserRuntime | undefined {
  const spec = WORKER_FILES[kind];
  const configuredWorker = env[spec.env]?.trim();
  const explicitBrowser = env.BEIKE_BROWSER?.trim();
  if (configuredWorker && explicitBrowser && existsSync(configuredWorker) && existsSync(explicitBrowser)) {
    return {
      browser: explicitBrowser,
      browserCandidates: discoverBrowsers(env),
      worker: configuredWorker,
      needsBundle: false,
    };
  }
  if (!browserDiscoveryAllowed(env)) return undefined;
  const browsers = discoverBrowsers(env);
  if (browsers.length === 0) return undefined;
  // A packaged desktop install keeps its prebuilt worker beside the launcher
  // (the server runs from `<install>/app`, so also check the parent).
  const packaged = configuredWorker && existsSync(configuredWorker)
    ? configuredWorker
    : [path.join(process.cwd(), spec.bundle), path.join(path.dirname(process.cwd()), spec.bundle)].find(
        (file) => existsSync(file),
      );
  if (packaged) {
    return {
      browser: browsers[0],
      browserCandidates: browsers,
      worker: packaged,
      needsBundle: false,
    };
  }
  const sources = workerSources(env);
  const worker = sources ? path.join(sources, spec.source) : undefined;
  if (!worker) return undefined;
  return {
    browser: browsers[0],
    browserCandidates: browsers,
    worker,
    needsBundle: true,
  };
}

export function verifierRuntimeSync(env: NodeJS.ProcessEnv = process.env): BrowserRuntime | undefined {
  return syncRuntime('verify', env);
}

export function browserToolRuntimeSync(env: NodeJS.ProcessEnv = process.env): BrowserRuntime | undefined {
  return syncRuntime('browser', env);
}

function workerCacheDir(): string {
  return path.join(tmpdir(), 'zhixu-browser-workers');
}

let bundled: Promise<string> | undefined;

function esbuildBuild() {
  // Resolve from the checkout at runtime so Next's server bundler never tries
  // to package esbuild's native binary. Only local/dev discovery needs it.
  const require = createRequire(path.join(process.cwd(), 'package.json'));
  return require('esbuild') as typeof import('esbuild');
}

/** Bundle the repo's worker entrypoints once per process, mirroring build-verify.mjs. */
function ensureBundledWorkers(): Promise<string> {
  if (bundled) return bundled;
  const sources = workerSources();
  if (!sources) return Promise.reject(new Error('Browser worker sources are unavailable.'));
  bundled = (async () => {
    const dir = workerCacheDir();
    mkdirSync(dir, { recursive: true });
    const { build } = esbuildBuild();
    const common = {
      bundle: true,
      platform: 'node' as const,
      format: 'esm' as const,
      target: 'node22',
      nodePaths: [path.join(process.cwd(), 'render-service', 'node_modules')],
      logLevel: 'silent' as const,
      define: { 'process.env.NODE_ENV': '"production"' },
      banner: {
        js: "import {createRequire as nodeRequire} from 'node:module'; const require=nodeRequire(import.meta.url);",
      },
    };
    for (const entry of Object.values(WORKER_FILES)) {
      await build({
        ...common,
        entryPoints: [path.join(sources, entry.source)],
        outfile: path.join(dir, entry.bundle),
      });
    }
    copyFileSync(
      path.join(sources, 'browser-script-runner.cjs'),
      path.join(dir, 'browser-script-runner.cjs'),
    );
    return dir;
  })().catch((error) => {
    bundled = undefined;
    throw error;
  });
  return bundled;
}

/**
 * Resolve a runnable worker. Throws when local workers cannot be built so the
 * caller can report an honest failure instead of spawning a missing path.
 */
export async function ensureBrowserRuntime(kind: BrowserKind): Promise<BrowserRuntime | undefined> {
  const runtime = syncRuntime(kind);
  if (!runtime) return undefined;
  if (!runtime.needsBundle) return runtime;
  const dir = await ensureBundledWorkers();
  return { ...runtime, worker: path.join(dir, WORKER_FILES[kind].bundle), needsBundle: false };
}

/** Variables forwarded to a worker process. Nothing from the server environment leaks through. */
export function workerEnv(runtime: BrowserRuntime): NodeJS.ProcessEnv {
  const base = Object.fromEntries(
    Object.entries(process.env).filter(([key]) =>
      /^(SystemRoot|WINDIR|TEMP|TMP|LOCALAPPDATA|APPDATA|ProgramFiles|USERPROFILE|BEIKE_BROWSER)$/i.test(
        key,
      ),
    ),
  );
  return {
    ...base,
    NODE_ENV: 'production',
    BEIKE_BROWSER: runtime.browser,
    BEIKE_BROWSER_CANDIDATES: JSON.stringify(runtime.browserCandidates),
  };
}
