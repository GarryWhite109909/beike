// One-shot headless browser worker for the desktop browser tool. One request per process; no listening socket.
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { launchBrowser, loadPuppeteer } from './browser-deps.mjs';

const puppeteer = await loadPuppeteer();
const startedAt = Date.now();
const chunks = [];
for await (const chunk of process.stdin) chunks.push(chunk);
const payload = JSON.parse(Buffer.concat(chunks).toString('utf8'));
const isProgram = Array.isArray(payload.program);
const hasLegacySteps = Array.isArray(payload.steps);
const hasScript = typeof payload.script === 'string' && payload.script.trim().length > 0;
const requestedTimeout = Number(payload.timeoutMs);
const timeoutMs = hasScript
  ? Math.min(600000, Math.max(5000, Number.isFinite(requestedTimeout) ? requestedTimeout : 300000))
  : isProgram
    ? Math.min(120000, Math.max(1000, Number.isFinite(requestedTimeout) ? requestedTimeout : 120000))
    : 55000;
const maxScreenshots = Math.min(
  hasScript ? 16 : 4,
  Math.max(
    1,
    Number.isFinite(Number(payload.maxScreenshots))
      ? Number(payload.maxScreenshots)
      : hasScript
        ? 8
        : isProgram
          ? 4
          : 1,
  ),
);
const deadline = AbortSignal.timeout(timeoutMs);
const SCRIPT_RUNNER_PATH = fileURLToPath(new URL('./browser-script-runner.cjs', import.meta.url));

const clamp = (value, min, max, fallback) => {
  const number = Number(value);
  return Number.isFinite(number) ? Math.min(max, Math.max(min, number)) : fallback;
};

const selectorArg = (value, name = 'selector') => {
  if (typeof value !== 'string' || !value.trim() || value.length > 500) throw Error(name + ' required');
  return value.trim();
};

const safeValue = (input, depth = 0, seen = new WeakSet()) => {
  if (input === null || input === undefined || typeof input === 'boolean' || typeof input === 'number')
    return input;
  if (typeof input === 'string') return input.slice(0, 4000);
  if (depth >= 4) return '[depth limit]';
  if (typeof input === 'function' || typeof input === 'symbol') return '[unreadable]';
  if (typeof input === 'object') {
    if (seen.has(input)) return '[circular]';
    seen.add(input);
    if (Array.isArray(input)) return input.slice(0, 100).map((item) => safeValue(item, depth + 1, seen));
    try {
      return Object.fromEntries(
        Object.entries(input)
          .slice(0, 100)
          .map(([key, item]) => [String(key).slice(0, 80), safeValue(item, depth + 1, seen)]),
      );
    } catch {
      return '[unreadable]';
    }
  }
  return '[unreadable]';
};

async function main() {
  if (isProgram && hasLegacySteps) throw Error('Provide either steps or program, not both.');
  if (hasScript && (isProgram || hasLegacySteps)) throw Error('Provide either script or steps/program, not both.');
  if (!hasScript && !payload.url && !payload.html && !payload.filePath)
    throw Error('Provide url or html (or file).');
  if (!existsSync(SCRIPT_RUNNER_PATH)) throw Error('Browser script runner is missing from this installation.');
  const browser = await launchBrowser(puppeteer, {
    headless: true,
    pipe: true,
    signal: deadline,
    timeout: 12000,
    protocolTimeout: hasScript ? 60000 : 20000,
    args: [
      '--disable-background-networking',
      '--disable-sync',
      '--disable-extensions',
      '--no-first-run',
      '--hide-scrollbars',
    ],
  });
  try {
    const page = await browser.newPage();
    const width = Number.isInteger(payload.width)
      ? Math.min(2560, Math.max(320, payload.width))
      : 1280;
    const height = Number.isInteger(payload.height)
      ? Math.min(1600, Math.max(240, payload.height))
      : 800;
    await page.setViewport({ width, height, deviceScaleFactor: 1 });
    const errors = [];
    page.on('pageerror', (error) => errors.push(String(error).slice(0, 300)));
    page.on('console', (event) => {
      if (event.type() === 'error') errors.push(event.text().slice(0, 300));
    });

    if (payload.filePath) {
      if (typeof payload.filePath !== 'string' || !path.isAbsolute(payload.filePath))
        throw Error('Invalid local file path.');
      await page.goto(pathToFileURL(payload.filePath).href, { waitUntil: 'load', timeout: 30000 });
    } else if (payload.html) {
      await page.setContent(payload.html, { waitUntil: 'load', timeout: 15000 });
    } else if (payload.url) {
      const target = new URL(payload.url);
      if (target.protocol !== 'http:' && target.protocol !== 'https:')
        throw Error('Only http and https URLs can be opened.');
      await page.goto(target.href, { waitUntil: 'domcontentloaded', timeout: 20000 });
    }

    const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    await sleep(Math.min(10000, Math.max(0, Number(payload.waitMs) || 0)));

    const steps = Array.isArray(payload.steps) ? payload.steps.slice(0, 12) : [];
    const program = Array.isArray(payload.program) ? payload.program.slice(0, 500) : [];
    if (Array.isArray(payload.program) && payload.program.length > 500)
      throw Error('Browser program exceeds the 500 operation limit.');
    const performed = [];
    const observations = [];
    const screenshots = [];
    const warnings = [];
    const logs = [];
    let scriptResult;

    const capture = async (label, fullPage = false) => {
      if (payload.screenshot === false) return;
      if (screenshots.length >= maxScreenshots) {
        const note = 'Screenshot limit reached (' + maxScreenshots + '); later captures were skipped.';
        if (!warnings.includes(note)) warnings.push(note);
        return;
      }
      try {
        const data = await page.screenshot({
          type: 'jpeg',
          quality: 74,
          encoding: 'base64',
          fullPage,
        });
        if (data.length <= 450000)
          screenshots.push({ label: String(label || 'page').slice(0, 80), data });
        else warnings.push(String(label || 'page').slice(0, 80) + ': screenshot exceeded preview budget');
      } catch {
        warnings.push(String(label || 'page').slice(0, 80) + ': screenshot unavailable');
      }
    };

    const isVisible = async (selector) =>
      page
        .$eval(selector, (el) => {
          const r = el.getBoundingClientRect();
          const style = getComputedStyle(el);
          return r.width > 0 && r.height > 0 && style.visibility !== 'hidden' && style.display !== 'none';
        })
        .catch(() => false);

    const inspect = async (selector, fields = ['text', 'value', 'rect']) =>
      page.$eval(
        selector,
        (el, requested) => {
          const output = {};
          if (requested.includes('text'))
            output.text = (el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 400);
          if (requested.includes('value') && 'value' in el) output.value = String(el.value).slice(0, 400);
          if (requested.includes('rect')) {
            const r = el.getBoundingClientRect();
            output.rect = { x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.width), height: Math.round(r.height) };
          }
          if (requested.includes('attributes'))
            output.attributes = Object.fromEntries(
              Array.from(el.attributes).slice(0, 32).map((a) => [a.name, a.value.slice(0, 300)]),
            );
          return output;
        },
        fields,
      );

    const runProgramStep = async (step, index) => {
      const action = String(step?.action || '');
      if (action === 'viewport') {
        await page.setViewport({
          width: Math.min(2560, Math.max(320, Number(step.width))),
          height: Math.min(1600, Math.max(240, Number(step.height))),
          deviceScaleFactor: 1,
        });
        performed.push('viewport ' + step.width + 'x' + step.height);
        return;
      }
      if (action === 'screenshot') {
        await capture(step.label || 'program ' + (index + 1), step.fullPage === true);
        performed.push('screenshot ' + (step.label || 'program ' + (index + 1)));
        return;
      }
      if (action === 'waitFor') {
        if (!step.selector) throw Error('selector required');
        await page.waitForSelector(String(step.selector), {
          visible: true,
          timeout: Math.min(30000, Math.max(1, Number(step.ms) || 5000)),
        });
        performed.push('waitFor ' + step.selector);
        return;
      }
      if (action === 'inspect') {
        if (!step.selector) throw Error('selector required');
        const value = await inspect(
          String(step.selector),
          Array.isArray(step.fields) && step.fields.length ? step.fields : undefined,
        );
        observations.push({
          label: String(step.label || 'program ' + (index + 1)).slice(0, 80),
          selector: String(step.selector).slice(0, 500),
          ...value,
        });
        performed.push('inspect ' + step.selector);
        return;
      }
      if (action === 'state') {
        const statePath = String(step.path || '');
        const parts = statePath.split('.');
        if (
          !/^__[A-Za-z0-9_$]+$/.test(parts[0] || '') ||
          parts.length > 16 ||
          parts.some((part) => !/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(part))
        )
          throw Error('state path must start with window.__ and contain identifiers separated by dots');
        const value = await page.evaluate((pathParts) => {
          let current = window;
          for (const part of pathParts) {
            if (current == null) return undefined;
            current = current[part];
          }
          const seen = new WeakSet();
          const safe = (input, depth = 0) => {
            if (input == null || typeof input === 'boolean' || typeof input === 'number' || typeof input === 'string')
              return typeof input === 'string' ? input.slice(0, 400) : input;
            if (depth >= 4) return '[depth limit]';
            if (typeof input === 'function' || typeof input === 'symbol') return '[unreadable]';
            if (typeof input === 'object') {
              if (seen.has(input)) return '[circular]';
              seen.add(input);
              if (Array.isArray(input)) return input.slice(0, 50).map((item) => safe(item, depth + 1));
              return Object.fromEntries(
                Object.entries(input)
                  .slice(0, 50)
                  .map(([key, item]) => [key.slice(0, 80), safe(item, depth + 1)]),
              );
            }
            return '[unreadable]';
          };
          return safe(current);
        }, parts);
        observations.push({ label: String(step.label || statePath).slice(0, 80), path: statePath, value });
        performed.push('state ' + statePath);
        return;
      }
      if (action === 'assert') {
        if (!step.selector) throw Error('selector required');
        const selector = String(step.selector);
        const condition = String(step.condition || '');
        if (condition === 'visible') {
          if (!(await isVisible(selector))) throw Error(selector + ' is not visible');
        } else if (condition === 'count') {
          const count = await page.$$eval(selector, (nodes) => nodes.length);
          if (count !== Number(step.count)) throw Error(selector + ' count was ' + count + ', expected ' + step.count);
        } else if (condition === 'contains' || condition === 'equals') {
          const text = await page.$eval(selector, (el) =>
            (el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim(),
          );
          const expected = String(step.value ?? '');
          if (condition === 'contains' ? !text.includes(expected) : text !== expected)
            throw Error(
              selector + ' text was ' + JSON.stringify(text.slice(0, 240)) + ', expected ' + JSON.stringify(expected),
            );
        } else if (condition === 'rect') {
          const rect = await page.$eval(selector, (el) => {
            const r = el.getBoundingClientRect();
            return { width: r.width, height: r.height };
          });
          if (typeof step.width === 'number' && rect.width + 0.5 < step.width)
            throw Error(selector + ' width was ' + Math.round(rect.width) + ', expected at least ' + step.width);
          if (typeof step.height === 'number' && rect.height + 0.5 < step.height)
            throw Error(selector + ' height was ' + Math.round(rect.height) + ', expected at least ' + step.height);
        } else throw Error('unsupported assert condition');
        performed.push('assert ' + condition + ' ' + selector);
        return;
      }
      if (action === 'click') {
        if (!step.selector) throw Error('selector required');
        await page.click(String(step.selector), { timeout: 5000 });
        performed.push('click ' + step.selector);
      } else if (action === 'fill') {
        if (!step.selector) throw Error('selector required');
        await page.focus(String(step.selector));
        await page
          .$eval(String(step.selector), (el) => {
            if ('value' in el && typeof el.value === 'string') el.value = '';
          })
          .catch(() => {});
        await page.type(String(step.selector), String(step.value ?? ''), { delay: 10 });
        performed.push('fill ' + step.selector);
      } else if (action === 'select') {
        if (!step.selector) throw Error('selector required');
        await page.select(String(step.selector), String(step.value ?? ''));
        performed.push('select ' + step.selector);
      } else if (action === 'press') {
        if (!step.value) throw Error('key value required');
        await page.keyboard.press(String(step.value));
        performed.push('press ' + step.value);
      } else if (action === 'wait') {
        await sleep(Math.min(30000, Math.max(0, Number(step.ms ?? step.value) || 300)));
        performed.push('wait');
      } else if (action === 'scroll') {
        await page.evaluate((y) => window.scrollBy(0, y), Number(step.value) || 400);
        performed.push('scroll');
      } else {
        throw Error('unsupported action');
      }
      await sleep(120);
    };

    const dragPoint = async (target, name) => {
      if (target && typeof target === 'object' && Number.isFinite(Number(target.x)) && Number.isFinite(Number(target.y)))
        return { x: Number(target.x), y: Number(target.y) };
      const selector = selectorArg(target, name);
      await page.waitForSelector(selector, { visible: true, timeout: 5000 }).catch(() => {});
      return page.$eval(selector, (el) => {
        const r = el.getBoundingClientRect();
        return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
      });
    };

    const handleScriptOp = async (op, args) => {
      if (op === 'goto') {
        const target = new URL(String(args.url || ''));
        if (target.protocol !== 'http:' && target.protocol !== 'https:')
          throw Error('page.goto accepts only http and https URLs.');
        const waitUntil = ['load', 'domcontentloaded', 'networkidle0', 'networkidle2'].includes(args.waitUntil)
          ? args.waitUntil
          : 'load';
        await page.goto(target.href, { waitUntil, timeout: clamp(args.timeout, 1000, 60000, 30000) });
        performed.push('goto ' + target.href.slice(0, 200));
        return page.url();
      }
      if (op === 'reload') {
        await page.reload({ waitUntil: 'load', timeout: 30000 });
        performed.push('reload');
        return page.url();
      }
      if (op === 'viewport') {
        const nextWidth = clamp(args.width, 320, 2560, 1280);
        const nextHeight = clamp(args.height, 240, 1600, 800);
        await page.setViewport({ width: nextWidth, height: nextHeight, deviceScaleFactor: 1 });
        performed.push('viewport ' + nextWidth + 'x' + nextHeight);
        return { width: nextWidth, height: nextHeight };
      }
      if (op === 'click') {
        const selector = selectorArg(args.selector);
        await page.click(selector, { timeout: clamp(args.timeout, 500, 30000, 8000) });
        performed.push('click ' + selector);
        return true;
      }
      if (op === 'fill') {
        const selector = selectorArg(args.selector);
        await page.focus(selector);
        await page
          .$eval(selector, (el) => {
            if ('value' in el && typeof el.value === 'string') el.value = '';
          })
          .catch(() => {});
        await page.type(selector, String(args.value ?? ''), { delay: 10 });
        performed.push('fill ' + selector);
        return true;
      }
      if (op === 'select') {
        const selector = selectorArg(args.selector);
        const values = await page.select(selector, String(args.value ?? ''));
        performed.push('select ' + selector);
        return values;
      }
      if (op === 'press') {
        if (typeof args.key !== 'string' || !args.key.trim()) throw Error('page.press requires a key');
        await page.keyboard.press(args.key.slice(0, 80));
        performed.push('press ' + args.key.slice(0, 40));
        return true;
      }
      if (op === 'hover') {
        const selector = selectorArg(args.selector);
        await page.waitForSelector(selector, { visible: true, timeout: 5000 }).catch(() => {});
        await page.hover(selector);
        performed.push('hover ' + selector);
        return true;
      }
      if (op === 'drag') {
        const from = await dragPoint(args.from, 'drag source');
        const to = await dragPoint(args.to, 'drag target');
        const moveSteps = clamp(args.steps, 1, 80, 12);
        await page.mouse.move(from.x, from.y);
        await page.mouse.down();
        await page.mouse.move(to.x, to.y, { steps: moveSteps });
        await page.mouse.up();
        performed.push('drag');
        await sleep(120);
        return true;
      }
      if (op === 'scroll') {
        if (typeof args.selector === 'string' && args.selector.trim()) {
          const selector = selectorArg(args.selector);
          await page.$eval(selector, (el) => el.scrollIntoView({ block: 'center', inline: 'center' }));
          performed.push('scroll to ' + selector);
          return true;
        }
        const value = args.value;
        const dx = value && typeof value === 'object' ? clamp(value.x, -20000, 20000, 0) : 0;
        const dy = value && typeof value === 'object' ? clamp(value.y, -20000, 20000, 0) : clamp(value, -20000, 20000, 400);
        await page.evaluate((x, y) => window.scrollBy(x, y), dx, dy);
        performed.push('scroll');
        await sleep(120);
        return true;
      }
      if (op === 'waitFor') {
        const selector = selectorArg(args.selector);
        const state = String(args.state || 'visible');
        const options = { timeout: clamp(args.timeout, 100, 120000, 10000) };
        if (state === 'hidden') options.hidden = true;
        else if (state === 'attached') options.visible = undefined;
        else options.visible = true;
        await page.waitForSelector(selector, options);
        performed.push('waitFor ' + selector);
        return true;
      }
      if (op === 'waitForFunction') {
        const source = String(args.fn || '').slice(0, 30000);
        if (!source) throw Error('page.waitForFunction requires a function or expression');
        const fn = new Function('return (' + source + ')')();
        const fnArgs = Array.isArray(args.args) ? args.args.slice(0, 20) : [];
        const timeout = clamp(args.timeout, 100, 120000, 10000);
        const handle =
          typeof fn === 'function'
            ? await page.waitForFunction(fn, { timeout, polling: args.polling === 'mutation' ? 'mutation' : 'raf' }, ...fnArgs)
            : await page.waitForFunction(fn, { timeout, polling: args.polling === 'mutation' ? 'mutation' : 'raf' });
        let value = true;
        try {
          value = await handle.jsonValue();
        } catch {
          try {
            value = await handle.evaluate((item) => String(item));
          } catch {
            value = true;
          }
        }
        try {
          await handle.dispose();
        } catch {}
        performed.push('waitForFunction');
        return safeValue(value);
      }
      if (op === 'evaluate') {
        const source = String(args.fn || '').slice(0, 30000);
        if (!source) throw Error('page.evaluate requires a function or expression');
        const fn = new Function('return (' + source + ')')();
        const fnArgs = Array.isArray(args.args) ? args.args.slice(0, 20) : [];
        const value =
          typeof fn === 'function'
            ? await page.evaluate(fn, ...fnArgs)
            : await page.evaluate(fn);
        performed.push('evaluate');
        return safeValue(value);
      }
      if (op === 'text') {
        const selector = selectorArg(args.selector);
        const value = await page.$eval(selector, (el) =>
          (el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 4000),
        );
        performed.push('text ' + selector);
        return value;
      }
      if (op === 'count') {
        const selector = selectorArg(args.selector);
        const value = await page.$$eval(selector, (nodes) => nodes.length);
        performed.push('count ' + selector);
        return value;
      }
      if (op === 'attr') {
        const selector = selectorArg(args.selector);
        if (typeof args.name !== 'string' || !args.name.trim()) throw Error('page.attr requires an attribute name');
        const value = await page.$eval(selector, (el, attr) => {
          const found = el.getAttribute(attr);
          return found === null ? null : found.slice(0, 2000);
        }, args.name.trim());
        performed.push('attr ' + selector);
        return value;
      }
      if (op === 'rect') {
        const selector = selectorArg(args.selector);
        const value = await page.$eval(selector, (el) => {
          const r = el.getBoundingClientRect();
          return {
            x: Math.round(r.x),
            y: Math.round(r.y),
            width: Math.round(r.width),
            height: Math.round(r.height),
            top: Math.round(r.top),
            right: Math.round(r.right),
            bottom: Math.round(r.bottom),
            left: Math.round(r.left),
          };
        });
        performed.push('rect ' + selector);
        return value;
      }
      if (op === 'styles') {
        const selector = selectorArg(args.selector);
        const properties = (Array.isArray(args.properties) ? args.properties : [])
          .filter((item) => typeof item === 'string' && item.trim() && item.length <= 60)
          .slice(0, 20);
        const value = await page.$eval(selector, (el, names) => {
          const style = getComputedStyle(el);
          const output = {};
          for (const name of names) output[name] = style.getPropertyValue(name).slice(0, 400);
          return output;
        }, properties);
        performed.push('styles ' + selector);
        return value;
      }
      if (op === 'screenshot') {
        const label = String(args.label || 'script').slice(0, 80);
        await capture(label, args.fullPage === true);
        performed.push('screenshot ' + label);
        return screenshots.length;
      }
      if (op === 'title') {
        performed.push('title');
        return (await page.title()).slice(0, 300);
      }
      if (op === 'url') {
        performed.push('url');
        return page.url();
      }
      throw Error('Unsupported browser script operation: ' + op);
    };

    const runScript = async (scriptText) => {
      const remaining = Math.max(1000, timeoutMs - (Date.now() - startedAt) - 500);
      const child = spawn(
        process.execPath,
        ['--experimental-permission', '--allow-fs-read=' + SCRIPT_RUNNER_PATH, '--no-warnings', SCRIPT_RUNNER_PATH],
        {
          cwd: tmpdir(),
          env: {
            NODE_ENV: 'production',
            SystemRoot: process.env.SystemRoot || '',
            WINDIR: process.env.WINDIR || '',
            TEMP: process.env.TEMP || '',
            TMP: process.env.TMP || '',
          },
          stdio: ['pipe', 'pipe', 'pipe', 'ipc'],
          windowsHide: true,
        },
      );
      let stdout = '';
      let stderr = '';
      let timedOut = false;
      let chain = Promise.resolve();
      child.on('message', (message) => {
        if (!message || message.type !== 'op' || typeof message.op !== 'string') return;
        chain = chain
          .then(async () => {
            try {
              const value = await handleScriptOp(
                message.op,
                message.args && typeof message.args === 'object' ? message.args : {},
              );
              if (child.connected)
                child.send({ type: 'op_result', id: message.id, ok: true, value: value === undefined ? null : value });
            } catch (error) {
              if (child.connected)
                child.send({
                  type: 'op_result',
                  id: message.id,
                  ok: false,
                  error: (error instanceof Error ? error.message : String(error)).slice(0, 800),
                });
            }
          })
          .catch(() => {});
      });
      child.stdout.setEncoding('utf8').on('data', (chunk) => {
        stdout = (stdout + chunk).slice(-256000);
      });
      child.stderr.setEncoding('utf8').on('data', (chunk) => {
        stderr = (stderr + chunk).slice(-4000);
      });
      const timer = setTimeout(() => {
        timedOut = true;
        child.kill();
      }, remaining);
      const exited = new Promise((resolve) => {
        child.once('error', () => resolve(false));
        child.once('close', () => resolve(true));
      });
      child.stdin.on('error', () => {});
      child.stdin.end(JSON.stringify({ script: scriptText }));
      await exited;
      clearTimeout(timer);
      await Promise.race([chain, sleep(250)]);
      if (timedOut) throw Error('Browser script timed out after ' + Math.round(timeoutMs / 1000) + ' seconds.');
      let parsed;
      try {
        parsed = JSON.parse(stdout || '{}');
      } catch {
        parsed = undefined;
      }
      if (!parsed || typeof parsed !== 'object') {
        throw Error(
          'Browser script runner returned no result.' + (stderr.trim() ? ' ' + stderr.trim().slice(0, 500) : ''),
        );
      }
      const scriptLogs = Array.isArray(parsed.logs)
        ? parsed.logs.filter((line) => typeof line === 'string').slice(0, 200)
        : [];
      for (const line of scriptLogs) logs.push(line);
      if (parsed.ok !== true) {
        throw Error(
          'Browser script failed: ' +
            String(parsed.error || 'unknown error') +
            (scriptLogs.length ? '\n--- console ---\n' + scriptLogs.join('\n') : ''),
        );
      }
      if (typeof parsed.result === 'string') scriptResult = parsed.result;
    };

    if (hasScript) await runScript(payload.script);
    for (let i = 0; i < program.length; i += 1) {
      try {
        await runProgramStep(program[i], i);
      } catch (error) {
        throw Error(
          'Program step ' +
            (i + 1) +
            ' (' +
            String(program[i]?.action || '') +
            ') failed: ' +
            (error instanceof Error ? error.message : String(error)),
        );
      }
    }

    for (let i = 0; i < steps.length; i += 1) {
      await runProgramStep(steps[i], i);
    }

    const summary = await page.evaluate(
      (maxChars) => {
        const visible = (el) => {
          const r = el.getBoundingClientRect();
          const style = getComputedStyle(el);
          return (
            r.width > 0 && r.height > 0 && style.visibility !== 'hidden' && style.display !== 'none'
          );
        };
        const interactive = [];
        for (const el of Array.from(
          document.querySelectorAll('a,button,input,select,textarea,[role="button"]'),
        )) {
          if (interactive.length >= 80 || !visible(el)) continue;
          const tag = el.tagName.toLowerCase();
          const text = (
            el.innerText ||
            el.getAttribute('aria-label') ||
            el.getAttribute('title') ||
            ''
          )
            .replace(/\s+/g, ' ')
            .trim()
            .slice(0, 80);
          const entry = {
            tag,
            ...(el.id ? { id: el.id } : {}),
            ...(el.getAttribute('name') ? { name: el.getAttribute('name') } : {}),
            ...(tag === 'a' ? { href: (el.getAttribute('href') || '').slice(0, 200) } : {}),
            ...(tag === 'input' || tag === 'textarea'
              ? { type: el.getAttribute('type') || tag, ...(el.value && tag !== 'input' ? {} : {}) }
              : {}),
            ...(text ? { text } : {}),
          };
          interactive.push(entry);
        }
        return {
          title: (document.title || '').slice(0, 160),
          url: location.href,
          text: (document.body?.innerText || '').replace(/\s+/g, ' ').trim().slice(0, maxChars),
          interactive,
        };
      },
      Math.min(12000, Math.max(500, Number(payload.maxChars) || 4000)),
    );

    if (screenshots.length === 0) await capture('page', payload.fullPage === true);
    return {
      ok: true,
      title: summary.title,
      url: summary.url,
      text: summary.text,
      interactive: summary.interactive,
      performed,
      errors: errors.slice(0, 6),
      warnings: warnings.slice(0, 8),
      ...(logs.length ? { logs } : {}),
      ...(scriptResult !== undefined ? { scriptResult } : {}),
      ...(screenshots.length ? { screenshots } : {}),
      ...(observations.length ? { observations: observations.slice(0, 500) } : {}),
    };
  } finally {
    await browser.close().catch(() => {});
  }
}

try {
  const result = await main();
  process.stdout.write(JSON.stringify(result));
} catch (error) {
  process.stdout.write(
    JSON.stringify({ ok: false, error: error instanceof Error ? error.message : String(error) }),
  );
}
