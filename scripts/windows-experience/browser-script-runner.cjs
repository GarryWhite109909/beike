// Restricted child runner for model-authored browser scripts.
// The parent worker owns the real browser; this process only orchestrates page operations over IPC.
const vm = require('node:vm');

let raw = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => { raw += chunk; });
process.stdin.on('end', async () => {
  let payload;
  try {
    payload = JSON.parse(raw);
  } catch {
    process.stdout.write(JSON.stringify({ ok: false, error: 'Invalid browser script payload.' }));
    return;
  }
  let seq = 1;
  const pending = new Map();
  process.on('message', (message) => {
    if (!message || message.type !== 'op_result') return;
    const entry = pending.get(message.id);
    if (!entry) return;
    pending.delete(message.id);
    if (message.ok) entry.resolve(message.value);
    else entry.reject(new Error(String(message.error || 'browser operation failed')));
  });
  const call = (op, args) => new Promise((resolve, reject) => {
    const id = seq++;
    pending.set(id, { resolve, reject });
    process.send({ type: 'op', id, op, args: args === undefined ? {} : args });
  });
  const logs = [];
  let loggedChars = 0;
  const format = (value) => {
    if (typeof value === 'string') return value;
    try { return JSON.stringify(value); } catch { return String(value); }
  };
  const log = (...args) => {
    if (loggedChars >= 8000) return;
    const line = args.map(format).join(' ').slice(0, 2000);
    const clipped = line.slice(0, 8000 - loggedChars);
    logs.push(clipped);
    loggedChars += clipped.length;
  };
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, Math.max(0, Math.min(120000, Number(ms) || 0))));
  const assert = (condition, message) => {
    if (!condition) throw new Error(message ? String(message) : 'Assertion failed');
  };
  const page = {
    goto: (url, options) => call('goto', { url, ...(options || {}) }),
    reload: () => call('reload', {}),
    viewport: (width, height) => call('viewport', { width, height }),
    click: (selector, options) => call('click', { selector, ...(options || {}) }),
    fill: (selector, value) => call('fill', { selector, value: String(value === undefined ? '' : value) }),
    select: (selector, value) => call('select', { selector, value: String(value === undefined ? '' : value) }),
    press: (key) => call('press', { key: String(key) }),
    hover: (selector) => call('hover', { selector }),
    drag: (from, to, options) => call('drag', { from, to, ...(options || {}) }),
    scroll: (value) => call('scroll', { value }),
    wait: sleep,
    waitFor: (selector, options) => call('waitFor', { selector, ...(options || {}) }),
    waitForFunction: (fn, args, options) => call('waitForFunction', {
      fn: typeof fn === 'string' ? fn : fn.toString(),
      args: Array.isArray(args) ? args : args === undefined ? [] : [args],
      ...(options || {}),
    }),
    evaluate: (fn, ...args) => call('evaluate', {
      fn: typeof fn === 'string' ? fn : fn.toString(),
      args,
    }),
    text: (selector) => call('text', { selector }),
    count: (selector) => call('count', { selector }),
    attr: (selector, name) => call('attr', { selector, name: String(name) }),
    rect: (selector) => call('rect', { selector }),
    styles: (selector, properties) => call('styles', {
      selector,
      properties: Array.isArray(properties) ? properties : [properties],
    }),
    screenshot: (label, options) => call('screenshot', {
      label: label === undefined ? 'script' : String(label),
      fullPage: Boolean(options && options.fullPage),
    }),
    url: () => call('url', {}),
    title: () => call('title', {}),
  };
  const safe = (input, depth, seen) => {
    if (input === null || input === undefined || typeof input === 'boolean' || typeof input === 'number') return input;
    if (typeof input === 'string') return input.slice(0, 2000);
    if (depth >= 4) return '[depth limit]';
    if (typeof input === 'function' || typeof input === 'symbol') return '[unreadable]';
    if (typeof input === 'object') {
      if (seen.has(input)) return '[circular]';
      seen.add(input);
      if (Array.isArray(input)) return input.slice(0, 50).map((item) => safe(item, depth + 1, seen));
      try {
        return Object.fromEntries(Object.entries(input).slice(0, 50).map(([key, item]) => [key.slice(0, 80), safe(item, depth + 1, seen)]));
      } catch {
        return '[unreadable]';
      }
    }
    return '[unreadable]';
  };
  try {
    const sandbox = {
      page,
      console: { log, info: log, warn: log, error: log },
      sleep,
      assert,
      setTimeout,
      clearTimeout,
    };
    const context = vm.createContext(sandbox, { codeGeneration: { strings: false, wasm: false } });
    const script = new vm.Script('(async () => {\n' + payload.script + '\n})()', { filename: 'browser-script.js' });
    const value = await script.runInContext(context);
    let result;
    if (value !== undefined) {
      result = typeof value === 'string' ? value.slice(0, 6000) : JSON.stringify(safe(value, 0, new WeakSet())).slice(0, 6000);
    }
    process.stdout.write(JSON.stringify({ ok: true, logs, ...(result !== undefined ? { result } : {}) }));
  } catch (error) {
    process.stdout.write(JSON.stringify({
      ok: false,
      logs,
      error: error && error.stack ? String(error.stack).slice(0, 5000) : String(error).slice(0, 5000),
    }));
  } finally {
    if (process.connected) process.disconnect();
  }
});
