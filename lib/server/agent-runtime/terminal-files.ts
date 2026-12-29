import { createHash } from 'node:crypto';
import { lstat, open, readdir, realpath } from 'node:fs/promises';
import path from 'node:path';
import { desktopRuntime } from './local-terminal';
import { isSensitivePath } from './workspace-fs';

// Only expose regular output files directly in this conversation folder.
// The client supplies a version key, never a path.
const supported =
  /\.(?:pptx|docx|xlsx|pdf|html?|png|jpe?g|webp|gif|bmp|avif|svg|tiff?|txt|md|csv|tsv|json|geojson|glb|stl|mid|midi|mp4|webm|mp3|wav|ogg)$/i;
const limit = 64 * 1024 * 1024;
async function entries(id: string) {
  const r = desktopRuntime(id);
  if (!r) return [];
  const dir = r.cwd;
  const directory = await lstat(dir).catch(() => null);
  if (!directory?.isDirectory() || path.relative(dir, await realpath(dir))) return [];
  const files = [];
  for (const filename of await readdir(dir)) {
    if (!supported.test(filename) || /^[.~]/.test(filename)) continue;
    const full = path.join(dir, filename);
    if (isSensitivePath(dir, full)) continue;
    const stat = await lstat(full, { bigint: true }).catch(() => null);
    if (!stat?.isFile() || stat.nlink !== BigInt(1) || stat.size > limit) continue;
    const key =
      'local-' +
      createHash('sha256')
        .update(
          JSON.stringify([id, filename, String(stat.ino), String(stat.mtimeNs), String(stat.size)]),
        )
        .digest('hex');
    files.push({ key, filename, full, stat });
  }
  return files;
}

export async function terminalFiles(id: string) {
  const files = await entries(id).catch(() => []);
  return files.map(({ key, filename }) => ({ key, filename, terminal: true }));
}

export async function terminalFile(id: string, key: string) {
  if (!/^local-[a-f0-9]{64}$/.test(key)) return;
  const file = (await entries(id)).find((f) => f.key === key);
  if (!file || path.relative(file.full, await realpath(file.full))) return;
  const handle = await open(file.full, 'r');
  try {
    const stat = await handle.stat({ bigint: true });
    if (
      !stat.isFile() ||
      stat.nlink !== BigInt(1) ||
      stat.dev !== file.stat.dev ||
      stat.ino !== file.stat.ino ||
      stat.size !== file.stat.size ||
      stat.mtimeNs !== file.stat.mtimeNs
    )
      return;
    const bytes = new Uint8Array(Number(stat.size));
    let offset = 0;
    while (offset < bytes.length) {
      const { bytesRead } = await handle.read(bytes, offset, bytes.length - offset);
      if (!bytesRead) return;
      offset += bytesRead;
    }
    return { filename: file.filename, bytes };
  } finally {
    await handle.close();
  }
}
