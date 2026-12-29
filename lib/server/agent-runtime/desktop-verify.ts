import { execFile } from 'node:child_process';
import {
  ensureBrowserRuntime,
  verifierRuntimeSync,
  workerEnv,
} from './browser-runtime';

export function desktopVerifierAvailable() {
  return Boolean(verifierRuntimeSync());
}

// Only the packaged launcher or a local checkout selects these paths. Never
// forward the server environment.
export async function desktopVerify(body: string, signal: AbortSignal): Promise<Response> {
  const runtime = await ensureBrowserRuntime('verify');
  if (!runtime) throw new Error('Desktop browser verification unavailable. No checks ran.');
  return new Promise((resolve, reject) => {
    const child = execFile(
      process.execPath,
      [runtime.worker],
      {
        env: workerEnv(runtime),
        signal,
        windowsHide: true,
        timeout: 55000,
        maxBuffer: 24 * 1024 * 1024,
        encoding: 'utf8',
      },
      (error, output) => {
        if (error)
          reject(
            new Error('Local browser verification did not finish. Check Edge or Chrome and retry.'),
          );
        else resolve(new Response(output, { headers: { 'content-type': 'application/json' } }));
      },
    );
    child.stdin?.on('error', () => {}).end(body);
  });
}
