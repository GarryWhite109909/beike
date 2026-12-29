// One request per process. No listening socket, shared browser profile or network access.
import { launchBrowser, loadPuppeteer } from './browser-deps.mjs';
import { verifyModel } from './verify-model.mjs';
import { verifyInteractivePage } from '../../render-service/src/interactive-verify.ts';
import { parseVerifyOptions } from '../../render-service/src/interactive-verify-plan.ts';
import {
  installPreviewRequestGuard,
  closeBrowserBounded,
} from '../../render-service/src/preview-renderer.ts';

const puppeteer = await loadPuppeteer();
const chunks = [];
for await (const chunk of process.stdin) chunks.push(chunk);
const payload = JSON.parse(Buffer.concat(chunks).toString('utf8'));
const signal = AbortSignal.timeout(90000);
const host = {
  async withPreviewPage(request, run) {
    const browser = await launchBrowser(puppeteer, {
      headless: true,
      pipe: true,
      signal,
      timeout: 12000,
      protocolTimeout: 15000,
      args: [
        '--disable-background-networking',
        '--disable-sync',
        '--disable-extensions',
        '--no-first-run',
      ],
    });
    try {
      const page = await browser.newPage();
      await page.setOfflineMode(true);
      await installPreviewRequestGuard(page, undefined, signal);
      return await run(page);
    } finally {
      await closeBrowserBounded(browser);
    }
  },
};
if (payload.kind === 'standalone') {
  // Open the final sandboxed wrapper, not just the generated inner markup.
  const report = await host.withPreviewPage({}, async (page) => {
    const errors = [];
    const warnings = [];
    const views = [];
    const actions = [];
    const screenshots = [];
    // Only the isolated offline artifact viewport, never the teacher's desktop.
    const capture = async (label) => {
      if (!payload.capture || screenshots.length >= 5) return;
      try {
        const data = await page.screenshot({ type: 'jpeg', quality: 74, encoding: 'base64' });
        if (data.length <= 450000) screenshots.push({ label, data });
        else warnings.push(label + ': image exceeded preview budget');
      } catch {
        warnings.push(label + ': screenshot unavailable');
      }
    };
    let checkedSteps = 0;
    page.on('pageerror', (error) => errors.push(String(error).slice(0, 300)));
    page.on('console', (e) => {
      if (e.type() === 'error') errors.push(e.text().slice(0, 300));
    });
    for (const width of [1280, 390]) {
      await page.setViewport({ width, height: width === 390 ? 844 : 720 });
      await page.setContent(payload.html, { waitUntil: 'load', timeout: 12000 });
      // Chromium can finish the outer document load before the sandboxed
      // srcdoc iframe is attached. Poll briefly instead of treating that
      // normal startup race as an unavailable browser worker.
      let frame = page.mainFrame().childFrames()[0];
      for (let attempt = 0; !frame && attempt < 50; attempt += 1) {
        await new Promise((resolve) => setTimeout(resolve, 100));
        frame = page.mainFrame().childFrames()[0];
      }
      if (!frame) throw Error('Missing standalone frame');
      await frame.evaluate(async () => {
        await Promise.race([
          window.__openmaicWaitForStaticRuntime ??
            new Promise((resolve) => setTimeout(resolve, 350)),
          new Promise((_, reject) => setTimeout(() => reject(Error('Render timeout')), 5000)),
        ]);
      });
      const view = await frame.evaluate(() => {
        const text = (document.body.innerText || '').replace(/\s+/g, ' ').trim();
        const controls = Array.from(document.querySelectorAll('button,input,select,textarea')).filter((el) => {
          const r = el.getBoundingClientRect();
          return r.width > 0 && r.height > 0;
        });
        const smallControls = controls.filter((el) => {
          const r = el.getBoundingClientRect();
          return r.width < 32 || r.height < 32;
        }).length;
        const graphics = Array.from(document.querySelectorAll('canvas,svg'))
          .map((el) => {
            const r = el.getBoundingClientRect();
            return { tag: el.tagName.toLowerCase(), id: el.id || '', width: Math.round(r.width), height: Math.round(r.height) };
          })
          .filter((g) => g.width > 24 && g.height > 24)
          .slice(0, 4);
        return {
          width: innerWidth,
          overflow: document.documentElement.scrollWidth > innerWidth + 2,
          controls: controls.length,
          visible: Boolean(text) || graphics.length > 0,
          title: (document.title || '').slice(0, 80),
          text: text.slice(0, 360),
          docHeight: document.documentElement.scrollHeight,
          smallControls,
          graphics,
        };
      });
      views.push(view);
      await capture(width + ' initial');
      if (width === 390 && view.smallControls > 0)
        warnings.push('390px: ' + view.smallControls + ' interactive controls are smaller than 32px; enlarge touch targets');
      if (width === 390 && view.overflow)
        warnings.push('390px: horizontal overflow is present');
      if (width === 1280 && ['assembly', 'simulation', 'spatial'].includes(payload.modelCheck)) {
        try {
          await verifyModel(page, frame, payload.modelCheck, actions, capture);
        } catch (error) {
          errors.push(String(error).slice(0, 300));
        }
      }
      if (payload.checks) {
        try {
          await checkControls(frame, payload.checks, width, actions);
          checkedSteps += payload.checks.length;
          if (payload.capture && payload.checks.some((s) => ['click', 'set'].includes(s.action))) {
            await new Promise((resolve) => setTimeout(resolve, 350));
            await capture(width + ' after checks');
          }
          if (await frame.evaluate(() => document.documentElement.scrollWidth > innerWidth + 2))
            view.overflow = true;
        } catch (error) {
          errors.push(String(error).slice(0, 300));
        }
      }
    }
    return {
      checkedSteps,
      ...(screenshots.length ? { screenshots } : {}),
      ok: !errors.length && views.every((v) => v.visible && !v.overflow),
      actions,
      views,
      warnings: warnings.slice(0, 8),
      errors: errors.slice(0, 4),
    };
  });
  process.stdout.write(JSON.stringify(report));
} else {
  const options = parseVerifyOptions(payload, { maxDeviceScaleFactor: 1, maxPixels: 4096 * 4096 });
  if (typeof options === 'string' || payload.scene?.type !== 'interactive')
    throw Error('Invalid interactive page');
  const report = await verifyInteractivePage(host, {
    ...payload,
    options,
    signal,
    deadlineMs: 47000,
  });
  process.stdout.write(JSON.stringify(report));
}

// Only interact with elements of the offline artifact. No JS from the
// test description, navigation, selectors or interaction with host apps.
async function checkControls(frame, steps, width, actions) {
  if (!Array.isArray(steps) || steps.length > 16) throw Error('Invalid check sequence');
  for (const step of steps) {
    const { id, action, value } = step;
    if (
      typeof id !== 'string' ||
      !/^[a-zA-Z][a-zA-Z0-9_-]{0,79}$/.test(id) ||
      (action !== 'click' && (typeof value !== 'string' || !value.length || value.length > 150))
    )
      throw Error('Invalid control check');
    const selector = '#' + id;
    const label = width + ' ' + action + ' ' + selector;
    try {
      await frame.waitForSelector(selector, { visible: true, timeout: 1500 });
      if (action === 'click') {
        await frame.click(selector);
      } else if (action === 'set') {
        await frame.$eval(
          selector,
          (node, v) => {
            if (
              !(
                node instanceof HTMLInputElement ||
                node instanceof HTMLSelectElement ||
                node instanceof HTMLTextAreaElement
              ) ||
              node.disabled ||
              node.readOnly ||
              (node instanceof HTMLInputElement &&
                !['range', 'number', 'text', 'search'].includes(node.type))
            )
              throw Error('Expected editable input, range or select');
            node.value = v;
            if (node.value !== v) throw Error('Value was rejected or clamped');
            node.dispatchEvent(new Event('input', { bubbles: true }));
            node.dispatchEvent(new Event('change', { bubbles: true }));
          },
          value,
        );
      } else if (action === 'contains' || action === 'equals') {
        await frame.waitForFunction(
          (target, want, exact) => {
            const node = document.getElementById(target);
            return (
              node instanceof HTMLElement &&
              node.getClientRects().length > 0 &&
              getComputedStyle(node).visibility === 'visible' &&
              (exact ? node.innerText.trim() === want : node.innerText.includes(want))
            );
          },
          { timeout: 1800 },
          id,
          value,
          action === 'equals',
        );
      } else throw Error('Unknown control check');
      actions.push(label);
    } catch (error) {
      const assertion = action === 'contains' || action === 'equals';
      const actual = assertion
        ? await frame.$eval(selector, (n) => n.innerText?.slice(0, 80)).catch(() => undefined)
        : undefined;
      throw Error(
        label +
          ' ' +
          (assertion
            ? 'expected visible text ' + value + ' observed ' + JSON.stringify(actual) + ' '
            : '') +
          String(error).slice(0, 140),
      );
    }
  }
}
