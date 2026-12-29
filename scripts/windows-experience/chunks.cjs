// Loaded only by the bundled Node runtime. Preserve each module's original
// URL and CommonJS cache key, but read its source from one open file.
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { registerHooks } = require('node:module');
const root = path.join(__dirname, '.next/server/chunks');
const fd = fs.openSync(path.join(__dirname, 'chunks.bin'), 'r');
const files = new Map();
const ranges = new Map();
const { index, dependencies } = require('./chunks.json');
for (const [name, range] of Object.entries(index)) {
  const filename = path.join(root, name);
  const url = pathToFileURL(filename).href;
  files.set(filename, url);
  ranges.set(url, range);
}
for (const [name, range] of Object.entries(dependencies)) {
  ranges.set(pathToFileURL(path.join(__dirname, name)).href, range);
}
registerHooks({
  resolve(specifier, context, next) {
    const url = files.get(specifier);
    return url ? { url, format: 'commonjs', shortCircuit: true } : next(specifier, context);
  },
  load(url, context, next) {
    const range = ranges.get(url);
    if (!range || !['commonjs', 'module'].includes(context.format)) return next(url, context);
    const [offset, size] = range;
    const source = Buffer.allocUnsafe(size);
    for (let n = 0; n < size; ) {
      const bytes = fs.readSync(fd, source, n, size - n, offset + n);
      if (!bytes) throw Error('Incomplete desktop archive: ' + url);
      n += bytes;
    }
    return { format: context.format, source, shortCircuit: true };
  },
});
