// Shared browser worker dependencies. Works both inside the packaged worker
// bundle (esbuild) and from a repo checkout, where puppeteer-core lives in
// render-service/node_modules rather than the root node_modules.
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

let cached;

export async function loadPuppeteer() {
  if (cached) return cached;
  try {
    const mod = await import('puppeteer-core');
    cached = mod.default ?? mod;
    return cached;
  } catch (firstError) {
    const here = path.dirname(fileURLToPath(import.meta.url));
    const manifests = [
      path.resolve(here, '../../render-service/package.json'),
      path.resolve(here, '../render-service/package.json'),
      path.resolve(here, 'render-service/package.json'),
    ];
    for (const manifest of manifests) {
      if (!existsSync(manifest)) continue;
      try {
        cached = createRequire(manifest)('puppeteer-core');
        return cached;
      } catch {
        /* try the next checkout layout */
      }
    }
    throw firstError;
  }
}

/** Installed Chromium-family browsers, in preference order. */
export function defaultBrowserPaths(env = process.env) {
  const paths = [];
  if (process.platform === 'win32') {
    for (const root of [env.ProgramFiles, env['ProgramFiles(x86)'], env.LOCALAPPDATA]) {
      if (!root) continue;
      paths.push(path.join(root, 'Google/Chrome/Application/chrome.exe'));
    }
    for (const root of [env['ProgramFiles(x86)'], env.ProgramFiles, env.LOCALAPPDATA]) {
      if (!root) continue;
      paths.push(path.join(root, 'Microsoft/Edge/Application/msedge.exe'));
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

function configuredCandidates(primary) {
  const list = [];
  if (typeof primary === 'string' && primary.trim()) list.push(primary.trim());
  const raw = process.env.BEIKE_BROWSER_CANDIDATES;
  if (raw) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        for (const item of parsed) {
          if (typeof item === 'string' && item.trim()) list.push(item.trim());
        }
      }
    } catch {
      /* a malformed fallback list must not prevent the primary browser */
    }
  }
  return list;
}

export function browserCandidates(primary = process.env.BEIKE_BROWSER) {
  const seen = new Set();
  const candidates = [];
  for (const candidate of [
    ...configuredCandidates(primary),
    ...defaultBrowserPaths(),
  ]) {
    const key = process.platform === 'win32' ? candidate.toLowerCase() : candidate;
    if (seen.has(key)) continue;
    seen.add(key);
    // The configured primary may be a non-default install path; trust it.
    if (candidate === primary?.trim() || existsSync(candidate)) candidates.push(candidate);
  }
  return candidates;
}

/**
 * Launch the first browser that actually starts. A broken Edge install must
 * not hide a working Chrome install beside it.
 */
export async function launchBrowser(puppeteer, options = {}) {
  const candidates = browserCandidates(options.executablePath ?? process.env.BEIKE_BROWSER);
  let lastError;
  for (const executablePath of candidates) {
    try {
      return await puppeteer.launch({ ...options, executablePath });
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError ?? new Error('No usable Chrome or Edge browser was found.');
}
