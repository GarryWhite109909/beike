/**
 * Browser driver for the interactive acceptance run.
 *
 * The page is loaded in the same sandboxed srcDoc iframe the classroom uses,
 * then driven with REAL pointer and keyboard events through Chromium's input
 * pipeline — never `element.click()` — and every step reports what actually
 * changed: the published observation, the visible text, and the pixels.
 *
 * The pure contract (options, step vocabulary, PNG comparison, report shaping)
 * lives in `interactive-verify-plan.ts`.
 */
import { setTimeout as delay } from 'node:timers/promises';
import type { Frame, HTTPRequest, Page } from 'puppeteer-core';

import {
  buildPreviewHtml,
  loadedInteractiveFrame,
  waitForDocumentAssets,
  type PreviewRequest,
  type PreviewScene,
  type PreviewViewport,
} from './preview-renderer.js';
import {
  hostedInteractiveLibraries,
  type HostedInteractiveLibraries,
} from './hosted-interactive-libraries.js';
import { widgetMessage } from './interactive-runtime.js';
import {
  comparePng,
  decodePng,
  finalizeVerifyReport,
  regionDominance,
  truncate,
  MAX_VERIFY_CONSOLE,
  MAX_VERIFY_ERRORS,
  MAX_VERIFY_URLS,
  VERIFY_BLANK_DOMINANCE,
  VERIFY_CANVAS_CONTRIBUTION,
  VERIFY_SCREENSHOT_THRESHOLD,
  VERIFY_STABLE_THRESHOLD,
  VERIFY_VISIBLE_THRESHOLD,
  type VerifyEffect,
  type VerifyKind,
  type VerifyLayoutMetrics,
  type VerifyObservation,
  type VerifyOptions,
  type VerifyPoint,
  type VerifyReport,
  type VerifyReportDraft,
  type VerifySeverity,
  type VerifyStep,
  type VerifyStepReport,
  type VerifyViewport,
} from './interactive-verify-plan.js';

export type InteractiveVerifyRequest = PreviewRequest & {
  scene: Extract<PreviewScene, { type: 'interactive' }>;
  options: VerifyOptions;
};

export interface InteractiveVerifyHost {
  withPreviewPage<T>(
    request: PreviewRequest,
    run: (page: Page) => Promise<T>,
    libraries?: HostedInteractiveLibraries,
  ): Promise<T>;
}

const READY_TIMEOUT_MS = 8_000;
/** Stop starting steps this long before the hard deadline so a partial report survives. */
const SOFT_DEADLINE_MARGIN_MS = 4_000;
const SETTLE_MS = 90;
const MAX_SWEEP_CONTROLS = 10;
const MAX_PROBE_POINTS = 9;
const MAX_DRAG_ATTEMPTS = 6;
const QUIESCE_POLL_MS = 100;
const QUIESCE_MAX_POLLS = 6;
const MAX_OVERLAY_PROBES = 6;
const TEXT_CLIP_TOLERANCE = 8;
const TEXT_CLIP_ERROR = 24;

const RESET_PATTERN = /(复位|重置|归位|还原|恢复|reset|restore)/i;
const EXPLODE_PATTERN = /(拆解|爆炸|分解|展开|explode|disassembl)/i;
const PLAY_PATTERN = /(通电|播放|开始|演示|运行|启动|play|start|run)/i;
const PAUSE_PATTERN = /(断电|暂停|停止|pause|stop)/i;

/**
 * Every probe below is passed to `evaluate` as SOURCE, not as a function:
 * tsx/esbuild can add module-scoped helpers around nested functions, and those
 * helpers do not exist inside the page.
 */
const READ_OBSERVATION = `(() => {
  const root = document.getElementById('experiment');
  const node = root ? root.querySelector('script[data-maic-observation]') : null;
  const raw = node && typeof node.textContent === 'string' ? node.textContent : '';
  if (!raw.trim()) return { present: false, summary: '', state: null };
  try {
    const value = JSON.parse(raw);
    return {
      present: true,
      summary: value && typeof value.summary === 'string' ? value.summary : '',
      state: value && typeof value === 'object' && 'state' in value ? value.state : null,
    };
  } catch (error) {
    return { present: true, invalid: true, summary: '', state: null };
  }
})()`;

const LAYOUT_METRICS = `(() => {
  const de = document.documentElement;
  const body = document.body;
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const scrollWidth = Math.max(de ? de.scrollWidth : 0, body ? body.scrollWidth : 0);
  const scrollHeight = Math.max(de ? de.scrollHeight : 0, body ? body.scrollHeight : 0);
  const offscreen = [];
  const small = [];
  const disabled = [];
  const covered = [];
  let visible = 0;
  const nodes = Array.prototype.slice.call(
    document.querySelectorAll('button, input, select, textarea, a[href], [role="button"], [role="slider"]'),
  );
  for (const el of nodes) {
    if (el.hidden) continue;
    const style = window.getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) continue;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) continue;
    visible += 1;
    const label = String(
      el.getAttribute('aria-label') || el.getAttribute('title') || el.textContent || el.id ||
        el.getAttribute('name') || el.tagName,
    ).trim().replace(/\\s+/g, ' ').slice(0, 40);
    if (rect.left < -1 || rect.top < -1 || rect.right > vw + 1 || rect.bottom > vh + 1) offscreen.push(label);
    const tag = el.tagName.toLowerCase();
    const type = (el.getAttribute('type') || '').toLowerCase();
    const isTarget = tag === 'button' || tag === 'a' || el.getAttribute('role') === 'button' ||
      (tag === 'input' && (type === 'button' || type === 'submit' || type === 'checkbox' || type === 'radio'));
    if (isTarget && (rect.width < 44 || rect.height < 44)) small.push(label);
    if (el.disabled === true) disabled.push(label);
    const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
    if (hit && hit !== el && !el.contains(hit)) covered.push(label);
  }
  const canvas = document.querySelector('canvas');
  const rect = canvas ? canvas.getBoundingClientRect() : null;
  return {
    viewportWidth: vw,
    viewportHeight: vh,
    scrollWidth,
    scrollHeight,
    visibleControls: visible,
    offscreenControls: offscreen,
    smallTargets: small,
    disabledControls: disabled,
    coveredControls: covered,
    canvas: rect && rect.width > 0 && rect.height > 0
      ? { x: rect.left, y: rect.top, width: rect.width, height: rect.height }
      : null,
  };
})()`;

const CONTROLS_PROBE = `(() => {
  const nodes = Array.prototype.slice.call(
    document.querySelectorAll('button, input, select, textarea, a[href], [role="button"], [role="slider"]'),
  );
  const out = [];
  const pathOf = (el) => {
    const steps = [];
    let node = el;
    while (node && node.parentElement && node !== document.body) {
      steps.push(String(Array.prototype.indexOf.call(node.parentElement.children, node)));
      node = node.parentElement;
    }
    return steps.reverse().join('.');
  };
  for (const el of nodes) {
    if (el.hidden) continue;
    const style = window.getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) continue;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) continue;
    const tag = el.tagName.toLowerCase();
    const type = (el.getAttribute('type') || '').toLowerCase();
    let label = String(
      el.getAttribute('aria-label') || el.getAttribute('title') || el.textContent || el.id ||
        el.getAttribute('name') || '',
    ).trim().replace(/\\s+/g, ' ').slice(0, 40);
    if (!label && el.labels && el.labels.length) {
      label = String(el.labels[0].textContent || '').trim().replace(/\\s+/g, ' ').slice(0, 40);
    }
    if (!label) {
      const group = el.closest('label, [class*="control"], [class*="field"], [class*="row"]');
      if (group) label = String(group.textContent || '').trim().replace(/\\s+/g, ' ').slice(0, 40);
    }
    if (!label) label = el.tagName.toLowerCase();
    const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
    out.push({
      tag,
      type,
      label,
      path: pathOf(el),
      x: rect.left,
      y: rect.top,
      width: rect.width,
      height: rect.height,
      disabled: el.disabled === true,
      covered: Boolean(hit && hit !== el && !el.contains(hit)),
      value: typeof el.value === 'string' ? el.value.slice(0, 40) : '',
    });
  }
  return out.slice(0, 60);
})()`;

const WEBGL_PROBE = `(() => {
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
    if (!gl) return { available: false };
    const info = gl.getExtension('WEBGL_debug_renderer_info');
    const renderer = info ? String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL)) : '';
    const lose = gl.getExtension('WEBGL_lose_context');
    if (lose) lose.loseContext();
    return { available: true, renderer: renderer.slice(0, 160) };
  } catch (error) {
    return { available: false };
  }
})()`;

const DOM_DIGEST = `(() => {
  const body = document.body;
  if (!body) return '';
  return String(body.innerText || '').replace(/\\s+/g, ' ').slice(0, 6000);
})()`;

const PARTS_PROBE = `(() => {
  const api = window.__openmaic3d;
  if (!api || typeof api.parts !== 'function') return { hook: false, parts: [] };
  try {
    const list = api.parts();
    if (!Array.isArray(list)) return { hook: false, parts: [] };
    return {
      hook: true,
      parts: list.slice(0, 64).map((part) => ({
        id: String((part && part.id) || ''),
        name: String((part && part.name) || ''),
      })),
    };
  } catch (error) {
    return { hook: false, parts: [] };
  }
})()`;

const SETTLE = `(async () => {
  await new Promise((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      resolve();
    };
    requestAnimationFrame(() => requestAnimationFrame(finish));
    setTimeout(finish, 120);
  });
})()`;

const ACTIVE_ELEMENT = `(() => {
  const el = document.activeElement;
  if (!el || el === document.body) return 'body';
  return (el.tagName || 'unknown').toLowerCase() + (el.id ? '#' + el.id : '');
})()`;

/**
 * Rectangles of everything the page paints over its canvas (panels, labels,
 * pills). The blank-canvas test must ignore them, or a flat panel reads as a
 * drawing. Only an element's own background, border or direct text counts, so
 * a transparent layer that merely contains labels does not exclude the stage.
 */
const PAINTED_OVERLAYS = `(() => {
  const canvas = document.querySelector('canvas');
  if (!canvas) return [];
  const box = canvas.getBoundingClientRect();
  const out = [];
  const nodes = Array.prototype.slice.call(document.querySelectorAll('body *'));
  for (const el of nodes) {
    const tag = el.tagName;
    if (tag === 'CANVAS' || tag === 'SCRIPT' || tag === 'STYLE' || tag === 'OPTION' || tag === 'NOSCRIPT') continue;
    if (el.closest('canvas') || el.hidden) continue;
    const style = window.getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) < 0.05) continue;
    const rect = el.getBoundingClientRect();
    if (rect.width < 4 || rect.height < 4) continue;
    if (rect.right <= box.left || rect.left >= box.right || rect.bottom <= box.top || rect.top >= box.bottom) continue;
    const background = style.backgroundColor;
    const hasBackground = background !== '' && background !== 'transparent' && background !== 'rgba(0, 0, 0, 0)';
    const hasBorder = parseFloat(style.borderTopWidth) > 0 && style.borderTopStyle !== 'none';
    let hasText = false;
    for (const child of el.childNodes) {
      if (child.nodeType === 3 && String(child.nodeValue || '').trim() !== '') { hasText = true; break; }
    }
    if (!hasBackground && !hasBorder && !hasText) continue;
    out.push({ x: rect.left, y: rect.top, width: rect.width, height: rect.height });
    if (out.length >= 40) break;
  }
  return out;
})()`;

/**
 * Text-bearing elements that sit over the canvas. Each one is tagged so the
 * driver can hide it by index and measure whether it paints anything.
 */
const OVERLAY_CANDIDATES = `(() => {
  const root = document.getElementById('experiment') || document.body;
  const canvas = document.querySelector('canvas');
  if (!root || !canvas) return [];
  const box = canvas.getBoundingClientRect();
  if (box.width <= 0 || box.height <= 0) return [];
  const out = [];
  const seen = new Set();
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let node = walker.nextNode();
  while (node) {
    const text = String(node.nodeValue || '').trim();
    const el = node.parentElement;
    node = walker.nextNode();
    if (!text || !el || seen.has(el)) continue;
    const tag = el.tagName;
    if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'OPTION' || tag === 'TITLE' || tag === 'NOSCRIPT') continue;
    if (el.closest('canvas') || el.closest('[hidden]')) continue;
    const style = window.getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) < 0.05) continue;
    const range = document.createRange();
    range.selectNodeContents(el);
    const rects = range.getClientRects();
    let left = Infinity;
    let top = Infinity;
    let right = -Infinity;
    let bottom = -Infinity;
    for (let index = 0; index < rects.length; index += 1) {
      const rect = rects[index];
      if (rect.width < 4 || rect.height < 4) continue;
      if (rect.right <= box.left || rect.left >= box.right || rect.bottom <= box.top || rect.top >= box.bottom) continue;
      left = Math.min(left, Math.max(rect.left, 0));
      top = Math.min(top, Math.max(rect.top, 0));
      right = Math.max(right, Math.min(rect.right, window.innerWidth));
      bottom = Math.max(bottom, Math.min(rect.bottom, window.innerHeight));
    }
    if (right - left < 8 || bottom - top < 8) continue;
    seen.add(el);
    el.setAttribute('data-maic-verify-probe', String(out.length));
    const name = el.id ? '#' + el.id : (typeof el.className === 'string' && el.className ? '.' + el.className.split(' ')[0] : tag.toLowerCase());
    out.push({ index: out.length, label: name + ' (' + text.slice(0, 24) + ')', x: left, y: top, width: right - left, height: bottom - top });
    if (out.length >= 12) break;
  }
  return out;
})()`;

const CLEAR_PROBES = `(() => {
  const nodes = document.querySelectorAll('[data-maic-verify-probe], [data-maic-verify-prev]');
  for (const el of nodes) {
    const previous = el.getAttribute('data-maic-verify-prev');
    if (previous !== null) {
      const parts = previous.split('|');
      el.style.removeProperty('visibility');
      if (parts[0]) el.style.setProperty('visibility', parts[0], parts[1] || '');
    }
    el.removeAttribute('data-maic-verify-probe');
    el.removeAttribute('data-maic-verify-prev');
  }
  return nodes.length;
})()`;

/** Hide or restore one element for the pixel probes, remembering its inline visibility. */
function setVisibility(selector: string, hidden: boolean): string {
  return `(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    if (!el) return false;
    if (${hidden ? 'true' : 'false'}) {
      el.setAttribute('data-maic-verify-prev', el.style.getPropertyValue('visibility') + '|' + el.style.getPropertyPriority('visibility'));
      el.style.setProperty('visibility', 'hidden', 'important');
      return true;
    }
    const parts = String(el.getAttribute('data-maic-verify-prev') || '').split('|');
    el.style.removeProperty('visibility');
    if (parts[0]) el.style.setProperty('visibility', parts[0], parts[1] || '');
    el.removeAttribute('data-maic-verify-prev');
    return true;
  })()`;
}

/**
 * Text that runs outside the stage. A clipped panel still reports its full
 * scroll size inside an overflow:hidden container, so only the text rectangles
 * themselves prove that a learner cannot read something.
 */
const TEXT_CLIPPED = `(() => {
  const root = document.getElementById('experiment') || document.body;
  const de = document.documentElement;
  const scrollable = Math.max(de ? de.scrollHeight : 0, document.body ? document.body.scrollHeight : 0) > window.innerHeight + 1;
  const out = [];
  const seen = new Set();
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let node = walker.nextNode();
  while (node) {
    const text = String(node.nodeValue || '').trim();
    const el = node.parentElement;
    node = walker.nextNode();
    if (!text || !el || seen.has(el)) continue;
    const tag = el.tagName;
    if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'OPTION' || tag === 'TITLE' || tag === 'NOSCRIPT') continue;
    if (el.closest('canvas') || el.closest('[hidden]')) continue;
    const style = window.getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) < 0.05) continue;
    if (style.clipPath !== 'none' || (style.clip !== 'auto' && style.clip !== '')) continue;
    let reachable = false;
    for (let parent = el.parentElement; parent; parent = parent.parentElement) {
      const overflowX = window.getComputedStyle(parent).overflowX;
      if (overflowX === 'auto' || overflowX === 'scroll') { reachable = true; break; }
    }
    if (reachable) continue;
    const range = document.createRange();
    range.selectNodeContents(el);
    const rects = range.getClientRects();
    let worst = 0;
    let side = '';
    for (let index = 0; index < rects.length; index += 1) {
      const rect = rects[index];
      if (rect.width < 4 || rect.height < 4) continue;
      if (rect.left < -1000 || rect.top < -1000) continue;
      const over = Math.max(-rect.left, rect.right - window.innerWidth, scrollable ? 0 : rect.bottom - window.innerHeight);
      if (over > worst) {
        worst = over;
        side = rect.left < 0 ? 'left' : rect.right > window.innerWidth ? 'right' : 'bottom';
      }
    }
    if (worst <= ${TEXT_CLIP_TOLERANCE}) continue;
    seen.add(el);
    const name = el.id ? '#' + el.id : (typeof el.className === 'string' && el.className ? '.' + el.className.split(' ')[0] : tag.toLowerCase());
    out.push({ label: name + ' (' + text.slice(0, 24) + ')', over: Math.round(worst), side });
    if (out.length >= 8) break;
  }
  return out;
})()`;

interface ControlInfo {
  tag: string;
  type: string;
  label: string;
  /** Structural path from <body>, so a control can be found again after the page moves it. */
  path: string;
  x: number;
  y: number;
  width: number;
  height: number;
  disabled: boolean;
  covered: boolean;
  value: string;
}

interface Session {
  page: Page;
  frame: Frame;
  offset: { x: number; y: number };
  viewport: VerifyViewport;
  metrics: VerifyLayoutMetrics;
  observation: VerifyObservation;
  dom: string;
  png: Uint8Array | null;
  /** Consecutive waits that never saw the page settle. */
  quiesceFailures: number;
}

interface RunState {
  page: Page;
  draft: VerifyReportDraft;
  signal: AbortSignal;
  softDeadline: number;
  maxScreenshots: number;
  screenshotsTaken: number;
  seenFindings: Set<string>;
  teacherMessages: TeacherMessage[];
  initialObservation?: VerifyObservation;
  finalObservation?: VerifyObservation;
  phase: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function stateOf(observation: VerifyObservation): Record<string, unknown> {
  return isRecord(observation.state) ? observation.state : {};
}

function partList(observation: VerifyObservation): Array<Record<string, unknown>> {
  const parts = stateOf(observation).parts;
  return Array.isArray(parts) ? parts.filter(isRecord) : [];
}

function cameraOf(observation: VerifyObservation): { position: number[]; target: number[] } | null {
  const camera = stateOf(observation).camera;
  if (!isRecord(camera)) return null;
  const read = (value: unknown): number[] | null =>
    Array.isArray(value) && value.length === 3 && value.every((n) => typeof n === 'number')
      ? (value as number[])
      : null;
  const position = read(camera.position);
  const target = read(camera.target);
  return position && target ? { position, target } : null;
}

function cameraDistance(a: { position: number[]; target: number[] }, b: { position: number[]; target: number[] }): number {
  let total = 0;
  for (let index = 0; index < 3; index += 1) {
    total += Math.abs((a.position[index] ?? 0) - (b.position[index] ?? 0));
    total += Math.abs((a.target[index] ?? 0) - (b.target[index] ?? 0));
  }
  return total;
}

function numberState(observation: VerifyObservation, key: string): number | null {
  const value = stateOf(observation)[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function idState(observation: VerifyObservation, key: string): string | null {
  const value = stateOf(observation)[key];
  return typeof value === 'string' && value.trim() ? value : null;
}

function createCollectors(page: Page, libraries: HostedInteractiveLibraries, state: RunState) {
  const { draft } = state;
  const onConsole = (message: { type(): string; text(): string }) => {
    const type = message.type();
    if (type !== 'error' && type !== 'warn' && type !== 'warning') return;
    if (draft.console.length >= MAX_VERIFY_CONSOLE) return;
    draft.console.push({ level: type === 'warning' ? 'warn' : type, text: message.text() });
  };
  const onPageError = (error: unknown) => {
    if (draft.pageErrors.length >= MAX_VERIFY_ERRORS) return;
    const description = error instanceof Error ? error.toString() : String(error);
    if (/ResizeObserver loop (completed with undelivered notifications|limit exceeded)/.test(description)) return;
    draft.pageErrors.push({ phase: state.phase, message: description });
  };
  const onRequest = (request: HTTPRequest) => {
    try {
      if (request.frame() === page.mainFrame()) return;
      const url = request.url();
      const protocol = new URL(url).protocol;
      if (protocol === 'data:' || protocol === 'blob:' || protocol === 'about:') return;
      if (libraries.match(url)) {
        draft.requests.hosted += 1;
        return;
      }
      if (draft.requests.external.length < MAX_VERIFY_URLS) draft.requests.external.push(url);
    } catch {
      // A malformed URL is not a finding by itself.
    }
  };
  const onRequestFailed = (request: HTTPRequest) => {
    try {
      if (request.frame() === page.mainFrame()) return;
      const url = request.url();
      if (draft.requests.external.includes(url)) return;
      if (draft.requests.failed.length < MAX_VERIFY_URLS) draft.requests.failed.push(url);
    } catch {
      // Ignore.
    }
  };
  page.on('console', onConsole);
  page.on('pageerror', onPageError);
  page.on('request', onRequest);
  page.on('requestfailed', onRequestFailed);
  return () => {
    page.off('console', onConsole);
    page.off('pageerror', onPageError);
    page.off('request', onRequest);
    page.off('requestfailed', onRequestFailed);
  };
}

function outOfTime(state: RunState): boolean {
  return state.signal.aborted || Date.now() >= state.softDeadline;
}

function addFinding(
  state: RunState,
  id: string,
  severity: VerifySeverity,
  title: string,
  detail: string,
): void {
  const key = `${id}:${detail}`;
  if (state.seenFindings.has(key)) return;
  state.seenFindings.add(key);
  state.draft.findings.push({ id, severity, title, detail });
}

function modelSeverity(kind: VerifyKind, model3d: VerifySeverity, generic: VerifySeverity): VerifySeverity {
  return kind === 'model3d' ? model3d : generic;
}

function toPage(session: Session, point: { x: number; y: number }): { x: number; y: number } {
  const clamp = (value: number, limit: number) => Math.max(1, Math.min(limit - 1, value));
  return {
    x: clamp(session.offset.x + point.x, session.viewport.width),
    y: clamp(session.offset.y + point.y, session.viewport.height),
  };
}

function canvasCentre(session: Session): { x: number; y: number } {
  const canvas = session.metrics.canvas;
  if (!canvas) return { x: session.viewport.width / 2, y: session.viewport.height / 2 };
  return { x: canvas.x + canvas.width / 2, y: canvas.y + canvas.height / 2 };
}

/** A corner of the canvas, where a 3D scene usually leaves empty background. */
function canvasCorner(session: Session): { x: number; y: number } {
  const canvas = session.metrics.canvas;
  if (!canvas) return { x: 4, y: 4 };
  return { x: canvas.x + canvas.width * 0.06, y: canvas.y + canvas.height * 0.06 };
}

async function screenOf(session: Session, id: string): Promise<{ x: number; y: number } | null> {
  const raw = await session.frame.evaluate(
    `(() => {
      const api = window.__openmaic3d;
      if (!api || typeof api.screenOf !== 'function') return null;
      try {
        const point = api.screenOf(${JSON.stringify(id)});
        if (!point || typeof point.x !== 'number' || typeof point.y !== 'number') return null;
        if (point.visible === false) return null;
        return { x: point.x, y: point.y };
      } catch (error) {
        return null;
      }
    })()`,
  );
  return isRecord(raw) && typeof raw.x === 'number' && typeof raw.y === 'number'
    ? { x: raw.x, y: raw.y }
    : null;
}

async function resolvePoint(session: Session, point: VerifyPoint): Promise<{ x: number; y: number } | null> {
  if ('selector' in point) {
    const raw = await session.frame.evaluate(
      `(() => {
        let el = null;
        try { el = document.querySelector(${JSON.stringify(point.selector)}); } catch (error) { el = null; }
        if (!el) return null;
        const rect = el.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) return null;
        return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
      })()`,
    );
    return isRecord(raw) && typeof raw.x === 'number' && typeof raw.y === 'number'
      ? { x: raw.x, y: raw.y }
      : null;
  }
  if ('canvas' in point) {
    if (point.canvas === 'center') return canvasCentre(session);
    const selected = idState(session.observation, 'selected') ?? idState(session.observation, 'focused');
    const parts = partList(session.observation);
    const id = selected ?? (typeof parts[0]?.id === 'string' ? (parts[0].id as string) : null);
    if (id) {
      const position = await screenOf(session, id);
      if (position) return position;
    }
    return canvasCentre(session);
  }
  return { x: point.x, y: point.y };
}

async function readStable(session: Session): Promise<string> {
  const observation = await session.frame.evaluate(READ_OBSERVATION).catch(() => null);
  const dom = await session.frame.evaluate(DOM_DIGEST).catch(() => '');
  return `${JSON.stringify(observation ?? null)}|${String(dom)}`;
}

/**
 * Wait until the page stops changing what it publishes. A camera flight or an
 * easing transition that is still running would otherwise be read as the effect
 * of the next step, which is how a dead control looks alive.
 */
async function quiesce(session: Session): Promise<void> {
  const polls = session.quiesceFailures >= 2 ? 1 : QUIESCE_MAX_POLLS;
  let previous = await readStable(session);
  for (let poll = 0; poll < polls; poll += 1) {
    await delay(QUIESCE_POLL_MS);
    const next = await readStable(session);
    if (next === previous) {
      session.quiesceFailures = 0;
      return;
    }
    previous = next;
  }
  session.quiesceFailures += 1;
}

async function settle(session: Session): Promise<void> {
  await session.frame.evaluate(SETTLE).catch(() => undefined);
  await delay(SETTLE_MS);
  await quiesce(session);
}

async function snapshot(session: Session): Promise<{
  observation: VerifyObservation;
  dom: string;
  png: Uint8Array | null;
}> {
  const observation = (await session.frame.evaluate(READ_OBSERVATION).catch(() => ({
    present: false,
    summary: '',
    state: null,
  }))) as VerifyObservation;
  const dom = (await session.frame.evaluate(DOM_DIGEST).catch(() => '')) as string;
  const png = (await session.page
    .screenshot({ type: 'png', optimizeForSpeed: true })
    .then((bytes) => new Uint8Array(bytes))
    .catch(() => null)) as Uint8Array | null;
  return { observation, dom, png };
}

function effectOf(
  before: { observation: VerifyObservation; dom: string; png: Uint8Array | null },
  after: { observation: VerifyObservation; dom: string; png: Uint8Array | null },
): VerifyEffect {
  const observation =
    JSON.stringify(before.observation.state ?? null) !== JSON.stringify(after.observation.state ?? null) ||
    before.observation.summary !== after.observation.summary;
  const dom = before.dom !== after.dom;
  const comparison =
    before.png && after.png ? comparePng(before.png, after.png) : { changed: false, ratio: null as number | null };
  return { observation, dom, screenshot: comparison.ratio };
}

function visibleChange(effect: VerifyEffect): boolean {
  return (
    effect.observation ||
    effect.dom ||
    (effect.screenshot !== null && effect.screenshot >= VERIFY_SCREENSHOT_THRESHOLD)
  );
}

async function captureImage(state: RunState, session: Session, label: string): Promise<number | undefined> {
  if (state.screenshotsTaken >= state.maxScreenshots) return undefined;
  const bytes = await session.page
    .screenshot({ type: 'jpeg', quality: 72, optimizeForSpeed: true })
    .catch(() => null);
  if (!bytes) return undefined;
  const data = Buffer.from(bytes).toString('base64');
  state.draft.screenshots.push({
    index: state.draft.screenshots.length,
    label,
    width: session.viewport.width,
    height: session.viewport.height,
    mimeType: 'image/jpeg',
    data,
  });
  state.screenshotsTaken += 1;
  return state.draft.screenshots.length - 1;
}

async function clickAt(session: Session, point: { x: number; y: number }, count = 1): Promise<void> {
  const target = toPage(session, point);
  await session.page.mouse.move(target.x, target.y);
  await session.page.mouse.click(target.x, target.y, count > 1 ? { count } : undefined);
}

async function dragBetween(
  session: Session,
  from: { x: number; y: number },
  to: { x: number; y: number },
  moves: number,
): Promise<void> {
  const start = toPage(session, from);
  const end = toPage(session, to);
  await session.page.mouse.move(start.x, start.y);
  await session.page.mouse.down();
  for (let step = 1; step <= moves; step += 1) {
    const ratio = step / moves;
    await session.page.mouse.move(
      start.x + (end.x - start.x) * ratio,
      start.y + (end.y - start.y) * ratio,
    );
  }
  await session.page.mouse.up();
}

async function wheelAt(session: Session, point: { x: number; y: number }, deltaY: number): Promise<void> {
  const target = toPage(session, point);
  await session.page.mouse.move(target.x, target.y);
  await session.page.mouse.wheel({ deltaY });
}

async function sendWidgetMessage(page: Page, message: unknown): Promise<void> {
  await page.evaluate((data) => {
    const target = document.querySelector('iframe')?.contentWindow;
    if (!target) throw new Error('Interactive iframe is missing');
    target.postMessage(data, '*');
  }, message);
}

async function controls(session: Session): Promise<ControlInfo[]> {
  const raw = await session.frame.evaluate(CONTROLS_PROBE).catch(() => []);
  return Array.isArray(raw) ? (raw as ControlInfo[]) : [];
}

function findControl(list: readonly ControlInfo[], pattern: RegExp): ControlInfo | undefined {
  return list.find((control) => !control.disabled && !control.covered && pattern.test(control.label));
}

/**
 * Find the same control again after earlier clicks changed the page. A control
 * that merely moved or was renamed is still the control the sweep meant to
 * exercise, so identity is the structural path first, then tag/type/label, then
 * the nearest control of the same kind.
 */
async function relocateControl(session: Session, control: ControlInfo): Promise<ControlInfo | undefined> {
  const now = await controls(session);
  const sameKind = now.filter((entry) => entry.tag === control.tag && entry.type === control.type);
  const nearest = (entries: readonly ControlInfo[]): ControlInfo | undefined =>
    entries.reduce<ControlInfo | undefined>((best, entry) => {
      if (!best) return entry;
      const bestDistance = Math.hypot(best.x - control.x, best.y - control.y);
      const distance = Math.hypot(entry.x - control.x, entry.y - control.y);
      return distance < bestDistance ? entry : best;
    }, undefined);
  const byPath = sameKind.find((entry) => entry.path === control.path);
  if (byPath) return byPath;
  const byLabel = nearest(sameKind.filter((entry) => entry.label === control.label));
  if (byLabel) return byLabel;
  const closest = nearest(sameKind);
  return closest && Math.hypot(closest.x - control.x, closest.y - control.y) <= 160 ? closest : undefined;
}

async function operateControl(session: Session, control: ControlInfo): Promise<string> {
  const centre = { x: control.x + control.width / 2, y: control.y + control.height / 2 };
  if (control.tag === 'input' && control.type === 'range') {
    await clickAt(session, { x: control.x + control.width * 0.85, y: centre.y });
    return 'range';
  }
  if (control.tag === 'select') {
    await clickAt(session, centre);
    await session.page.keyboard.press('ArrowDown');
    await session.page.keyboard.press('Enter');
    return 'select';
  }
  await clickAt(session, centre);
  return 'click';
}

async function loadViewport(
  state: RunState,
  request: InteractiveVerifyRequest,
  viewport: VerifyViewport,
  libraries: HostedInteractiveLibraries,
  isPrimary: boolean,
): Promise<Session | null> {
  const { page, draft } = state;
  state.phase = `load:${viewport.width}x${viewport.height}`;
  await page.setViewport(viewport);
  await page.setContent(buildPreviewHtml(request.scene, request.stage, viewport, libraries), {
    waitUntil: 'domcontentloaded',
  });

  let frame: Frame;
  try {
    frame = await loadedInteractiveFrame(page);
  } catch (error) {
    addFinding(
      state,
      'frame-load-failed',
      'error',
      'The interactive iframe did not load',
      error instanceof Error ? error.message : String(error),
    );
    return null;
  }

  await frame
    .evaluate(
      `(async () => {
        const wait = window.__openmaicWaitForStaticRuntime;
        if (!wait || typeof wait.then !== 'function') return false;
        await Promise.race([wait, new Promise((resolve) => setTimeout(resolve, ${READY_TIMEOUT_MS}))]);
        return true;
      })()`,
    )
    .catch(() => false);
  await waitForDocumentAssets(frame).catch(() => undefined);

  const handle = await page.$('iframe');
  const box = (await handle?.boundingBox()) ?? { x: 0, y: 0, width: viewport.width, height: viewport.height };
  const metrics = (await frame.evaluate(LAYOUT_METRICS).catch(() => null)) as VerifyLayoutMetrics | null;
  if (!metrics) {
    addFinding(state, 'frame-load-failed', 'error', 'The interactive page did not report layout metrics', '');
    return null;
  }

  if (isPrimary) {
    const webgl = (await frame.evaluate(WEBGL_PROBE).catch(() => ({ available: false }))) as {
      available: boolean;
      renderer?: string;
    };
    draft.webgl = webgl.available
      ? { available: true, ...(webgl.renderer ? { renderer: webgl.renderer } : {}) }
      : { available: false };
    if (!webgl.available) {
      addFinding(
        state,
        'webgl-unavailable',
        modelSeverity(draft.kind, 'error', 'warning'),
        'WebGL is not available in the verification browser',
        'A 3D page cannot be drawn or verified here. Enable software WebGL in the render service (RENDER_PREVIEW_CHROMIUM_ARGS).',
      );
    }
  }

  const session: Session = {
    page,
    frame,
    offset: { x: box.x, y: box.y },
    viewport,
    metrics,
    observation: { present: false, summary: '', state: null },
    dom: '',
    png: null,
    quiesceFailures: 0,
  };
  await settle(session);
  const shot = await snapshot(session);
  session.observation = shot.observation;
  session.dom = shot.dom;
  session.png = shot.png;
  if (!state.initialObservation) state.initialObservation = shot.observation;
  state.finalObservation = shot.observation;

  return session;
}

interface ProbeRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface OverlayCandidate extends ProbeRect {
  index: number;
  label: string;
}

interface TeacherMessage {
  message: unknown;
  expect?: 'exploded' | 'reset';
}

function isRect(value: unknown): value is ProbeRect {
  return (
    isRecord(value) &&
    typeof value.x === 'number' &&
    typeof value.y === 'number' &&
    typeof value.width === 'number' &&
    typeof value.height === 'number'
  );
}

/** A page that never stops changing what it publishes cannot be judged by pixels alone. */
function ambient(session: Session): boolean {
  return session.quiesceFailures >= 2;
}

async function clipShot(session: Session, rect: ProbeRect): Promise<Uint8Array | null> {
  const x = Math.max(0, Math.floor(session.offset.x + rect.x));
  const y = Math.max(0, Math.floor(session.offset.y + rect.y));
  const width = Math.min(Math.round(rect.width), session.viewport.width - x);
  const height = Math.min(Math.round(rect.height), session.viewport.height - y);
  if (width < 2 || height < 2) return null;
  const bytes = await session.page
    .screenshot({
      type: 'png',
      clip: { x, y, width, height },
      captureBeyondViewport: false,
      optimizeForSpeed: true,
    })
    .catch(() => null);
  return bytes ? new Uint8Array(bytes) : null;
}

/**
 * How much of a region an element contributes: hide it, compare the pixels, put
 * it back. Zero means it paints nothing there, so something above it covers it
 * or it never drew anything. Pointer events, z-index and the canvas alpha
 * attribute are all irrelevant to this test, which is why it replaces hit
 * testing: three.js always asks for an alpha context, so an attribute probe
 * can never tell an opaque canvas from a transparent one.
 */
async function visibleContribution(
  session: Session,
  rect: ProbeRect,
  selector: string,
): Promise<number | null> {
  const frames = () => session.frame.evaluate(SETTLE).catch(() => undefined);
  const shown = await clipShot(session, rect);
  if (!shown) return null;
  const hid = await session.frame.evaluate(setVisibility(selector, true)).catch(() => false);
  if (hid !== true) return null;
  await frames();
  const without = await clipShot(session, rect);
  await session.frame.evaluate(setVisibility(selector, false)).catch(() => false);
  await frames();
  const restored = await clipShot(session, rect);
  if (!without || !restored) return null;
  const drift = comparePng(shown, restored).ratio;
  if (drift === null || drift > VERIFY_STABLE_THRESHOLD) return null;
  return comparePng(shown, without).ratio;
}

/** Contract fields a 3D page must publish for the acceptance run to mean anything. */
function missingObservationKeys(observation: VerifyObservation): string[] {
  const state = stateOf(observation);
  const missing: string[] = [];
  if (typeof state.exploded !== 'number' || !Number.isFinite(state.exploded)) missing.push('state.exploded');
  if (!('selected' in state) || (state.selected !== null && typeof state.selected !== 'string')) {
    missing.push('state.selected');
  }
  if (!('focused' in state) || (state.focused !== null && typeof state.focused !== 'string')) {
    missing.push('state.focused');
  }
  if (typeof state.playing !== 'boolean') missing.push('state.playing');
  const parts = state.parts;
  if (!Array.isArray(parts) || parts.length === 0) {
    missing.push('state.parts');
  } else if (
    parts.some((part) => !isRecord(part) || typeof part.id !== 'string' || typeof part.moved !== 'boolean')
  ) {
    missing.push('state.parts[].id/moved');
  }
  if (!cameraOf(observation)) missing.push('state.camera');
  return missing;
}

async function canvasFindings(state: RunState, session: Session): Promise<void> {
  const { draft } = state;
  const canvas = session.metrics.canvas;
  if (!canvas) return;
  const scale = session.viewport.deviceScaleFactor;
  const toImage = (rect: ProbeRect): ProbeRect => ({
    x: (session.offset.x + rect.x) * scale,
    y: (session.offset.y + rect.y) * scale,
    width: rect.width * scale,
    height: rect.height * scale,
  });

  const image = session.png ? decodePng(session.png) : undefined;
  if (image) {
    const painted = await session.frame.evaluate(PAINTED_OVERLAYS).catch(() => []);
    const exclude = Array.isArray(painted) ? (painted as unknown[]).filter(isRect).map(toImage) : [];
    const region = regionDominance(image, toImage(canvas), { exclude, step: 3 });
    const sampled = Math.max(1, Math.round((canvas.width * canvas.height * scale * scale) / 9));
    if (region.samples >= sampled * 0.2 && region.dominantRatio > VERIFY_BLANK_DOMINANCE) {
      addFinding(
        state,
        'blank-canvas',
        modelSeverity(draft.kind, 'error', 'warning'),
        'The canvas is a single flat colour',
        `${Math.round(region.dominantRatio * 100)}% of the canvas area that no panel covers shares one colour, so nothing was drawn.`,
      );
    }
  }

  if (draft.kind !== 'model3d') return;
  const middle: ProbeRect = {
    x: canvas.x + canvas.width * 0.15,
    y: canvas.y + canvas.height * 0.15,
    width: canvas.width * 0.7,
    height: canvas.height * 0.7,
  };
  const contribution = await visibleContribution(session, middle, 'canvas');
  if (contribution !== null && contribution < VERIFY_CANVAS_CONTRIBUTION) {
    addFinding(
      state,
      'blank-canvas',
      'error',
      'The canvas draws nothing',
      'Hiding the canvas changed no pixel in the middle of the stage, so it contributes nothing to the picture.',
    );
  }
}

async function textClipFindings(state: RunState, session: Session): Promise<void> {
  const raw = await session.frame.evaluate(TEXT_CLIPPED).catch(() => []);
  if (!Array.isArray(raw)) return;
  const entries = (raw as unknown[])
    .filter(isRecord)
    .map((entry) => ({
      label: typeof entry.label === 'string' ? entry.label : '',
      over: typeof entry.over === 'number' ? entry.over : 0,
      side: typeof entry.side === 'string' ? entry.side : '',
    }))
    .filter((entry) => entry.label !== '' && entry.over > TEXT_CLIP_TOLERANCE);
  if (!entries.length) return;
  const worst = Math.max(...entries.map((entry) => entry.over));
  addFinding(
    state,
    'text-clipped',
    state.draft.kind === 'model3d' && worst >= TEXT_CLIP_ERROR ? 'error' : 'warning',
    'Text runs outside the stage',
    `${entries
      .slice(0, 5)
      .map((entry) => `${entry.label} (${entry.side} ${entry.over}px)`)
      .join(', ')}. A learner can never read the part that is cut off.`,
  );
}

async function overlayFindings(state: RunState, session: Session): Promise<void> {
  const raw = await session.frame.evaluate(OVERLAY_CANDIDATES).catch(() => []);
  if (!Array.isArray(raw)) return;
  const candidates: OverlayCandidate[] = (raw as unknown[])
    .filter(isRecord)
    .filter((entry) => typeof entry.index === 'number' && typeof entry.label === 'string')
    .map((entry) => ({
      index: entry.index as number,
      label: entry.label as string,
      x: Number(entry.x),
      y: Number(entry.y),
      width: Number(entry.width),
      height: Number(entry.height),
    }))
    .filter((entry) => isRect(entry));
  const covered: string[] = [];
  try {
    for (const candidate of candidates.slice(0, MAX_OVERLAY_PROBES)) {
      const selector = `[data-maic-verify-probe="${candidate.index}"]`;
      const contribution = await visibleContribution(session, candidate, selector);
      if (contribution !== null && contribution < VERIFY_VISIBLE_THRESHOLD) covered.push(candidate.label);
    }
  } finally {
    await session.frame.evaluate(CLEAR_PROBES).catch(() => 0);
  }
  if (!covered.length) return;
  addFinding(
    state,
    'overlay-covered',
    modelSeverity(state.draft.kind, 'error', 'warning'),
    'An overlay is hidden behind the canvas',
    `The canvas paints over ${covered.slice(0, 5).join(', ')}${
      covered.length > 5 ? ` (+${covered.length - 5} more)` : ''
    }. Insert the canvas first in its container, or give the overlay layers a z-index.`,
  );
}

async function initialFindings(state: RunState, session: Session): Promise<string[]> {
  const { draft } = state;
  const ids: string[] = [];
  const metrics = session.metrics;
  const record = (id: string) => ids.push(id);
  const before = draft.findings.length;

  if (metrics.scrollWidth > metrics.viewportWidth + 1) {
    addFinding(
      state,
      'horizontal-overflow',
      'error',
      'The page is wider than its viewport',
      `Content is ${metrics.scrollWidth}px wide in a ${metrics.viewportWidth}px viewport.`,
    );
  }
  if (metrics.scrollHeight > metrics.viewportHeight + 1) {
    addFinding(
      state,
      'vertical-overflow',
      'warning',
      'The page is taller than its viewport',
      `Content is ${metrics.scrollHeight}px tall in a ${metrics.viewportHeight}px viewport; learners may never scroll to it.`,
    );
  }
  if (metrics.offscreenControls.length) {
    addFinding(
      state,
      'controls-offscreen',
      'error',
      'Some controls sit outside the viewport',
      metrics.offscreenControls.slice(0, 8).join(', '),
    );
  }
  if (metrics.smallTargets.length) {
    addFinding(
      state,
      'small-touch-target',
      modelSeverity(draft.kind, 'error', 'warning'),
      'Some controls are smaller than 44px',
      metrics.smallTargets.slice(0, 8).join(', '),
    );
  }
  if (metrics.coveredControls.length) {
    addFinding(
      state,
      'control-covered',
      'warning',
      'Some controls are covered by another element',
      metrics.coveredControls.slice(0, 8).join(', '),
    );
  }
  if (!metrics.canvas) {
    addFinding(
      state,
      'canvas-missing',
      modelSeverity(draft.kind, 'error', 'warning'),
      'The page has no visible canvas',
      'A 3D page must draw into a canvas that fills its container.',
    );
  } else {
    await canvasFindings(state, session);
  }
  if (!session.observation.present) {
    addFinding(
      state,
      'no-observation',
      modelSeverity(draft.kind, 'error', 'warning'),
      'The page publishes no observation state',
      'Wrap the activity in #experiment and publish <script data-maic-observation> after every change.',
    );
  } else if (session.observation.invalid) {
    addFinding(
      state,
      'no-observation',
      modelSeverity(draft.kind, 'error', 'warning'),
      'The published observation is not valid JSON',
      '',
    );
  } else if (draft.kind === 'model3d') {
    const missing = missingObservationKeys(session.observation);
    if (missing.length) {
      addFinding(
        state,
        'observation-incomplete',
        'error',
        'The published state is missing contract fields',
        `${missing.join(', ')}. A 3D page must publish exploded, selected, focused, playing, parts[{id,name,moved}] and camera{position,target}.`,
      );
    }
  }
  await textClipFindings(state, session);
  await overlayFindings(state, session);

  for (const finding of draft.findings.slice(before)) record(finding.id);
  return ids;
}

async function stepLoad(
  state: RunState,
  session: Session,
  findingsBefore: number,
): Promise<VerifyStepReport> {
  const { draft } = state;
  const shot = await captureImage(state, session, `首屏 ${session.viewport.width}×${session.viewport.height}`);
  // Everything that went wrong before this step happened while the page loaded.
  const broken =
    draft.pageErrors.length > 0 ||
    draft.findings
      .slice(findingsBefore)
      .some((finding) =>
        [
          'blank-canvas',
          'frame-load-failed',
          'canvas-missing',
          'no-observation',
          'observation-incomplete',
        ].includes(finding.id),
      );
  return {
    id: 'load',
    label: '加载与首屏',
    status: broken ? 'fail' : 'pass',
    detail: broken
      ? 'The page threw while loading, published no state, or drew nothing.'
      : `Loaded at ${session.viewport.width}×${session.viewport.height} with ${session.metrics.visibleControls} visible controls.`,
    ...(shot === undefined ? {} : { screenshot: shot }),
  };
}

async function stepControls(
  state: RunState,
  session: Session,
  limit: number,
): Promise<VerifyStepReport[]> {
  const reports: VerifyStepReport[] = [];
  const list = (await controls(session)).filter((control) => !control.disabled && !control.covered).slice(0, limit);
  for (const [index, control] of list.entries()) {
    if (outOfTime(state)) {
      reports.push({
        id: `control:${index + 1}`,
        label: `控件「${control.label}」`,
        status: 'skipped',
        detail: 'Verification ran out of time.',
      });
      continue;
    }
    // A control can be disabled, covered or moved by the click before it;
    // clicking a stale rectangle proves nothing about the page.
    const current = await relocateControl(session, control);
    if (!current) {
      reports.push({
        id: `control:${index + 1}`,
        label: `控件「${control.label}」`,
        status: 'skipped',
        detail: 'The control is no longer on the page.',
      });
      continue;
    }
    if (current.disabled || current.covered) {
      reports.push({
        id: `control:${index + 1}`,
        label: `控件「${control.label}」`,
        status: 'skipped',
        detail: current.disabled
          ? 'The page disabled this control after an earlier interaction.'
          : 'Another element now covers this control.',
      });
      continue;
    }
    state.phase = `control:${control.label}`;
    const before = { observation: session.observation, dom: session.dom, png: session.png };
    const errorsBefore = state.draft.pageErrors.length;
    const coveredBefore = session.metrics.coveredControls.length;
    const how = await operateControl(session, current).catch((error: unknown) => {
      return `failed: ${error instanceof Error ? error.message : String(error)}`;
    });
    await settle(session);
    const after = await snapshot(session);
    session.observation = after.observation;
    session.dom = after.dom;
    session.png = after.png;
    state.finalObservation = after.observation;
    const effect = effectOf(before, after);
    const threw = state.draft.pageErrors.length > errorsBefore;
    const changed = visibleChange(effect);

    const nextMetrics = (await session.frame.evaluate(LAYOUT_METRICS).catch(() => null)) as VerifyLayoutMetrics | null;
    if (nextMetrics) {
      session.metrics = nextMetrics;
      if (nextMetrics.coveredControls.length >= coveredBefore + 2) {
        await session.page.keyboard.press('Escape').catch(() => undefined);
        await settle(session);
      }
    }

    if (threw) {
      addFinding(state, 'control-error', 'error', `Control "${control.label}" threw an error`, state.draft.pageErrors.at(-1)?.message ?? '');
    }
    if (!changed && !threw) {
      addFinding(
        state,
        'dead-control',
        'warning',
        `Control "${control.label}" has no observable effect`,
        'A real pointer event on it changed no published state, no visible text and no pixels.',
      );
    }
    reports.push({
      id: `control:${index + 1}`,
      label: `控件「${control.label}」`,
      status: threw ? 'fail' : changed ? 'pass' : 'warn',
      detail: `${how}; ${changed ? 'changed the page' : 'no observable change'}`,
      effect,
    });
  }
  return reports;
}

async function stepOrbit(state: RunState, session: Session): Promise<VerifyStepReport> {
  if (!session.metrics.canvas) {
    return { id: 'orbit', label: '拖动旋转', status: 'skipped', detail: 'No canvas to drag.' };
  }
  state.phase = 'orbit';
  const start = canvasCorner(session);
  const target = toPage(session, start);
  await session.page.mouse.move(target.x, target.y);
  await settle(session);
  const before = await snapshot(session);
  const cameraBefore = cameraOf(before.observation);
  const errorsBefore = state.draft.pageErrors.length;
  await dragBetween(session, start, { x: start.x + 140, y: start.y + 60 }, 8);
  await settle(session);
  const after = await snapshot(session);
  session.observation = after.observation;
  session.dom = after.dom;
  session.png = after.png;
  state.finalObservation = after.observation;
  const effect = effectOf(before, after);
  const cameraAfter = cameraOf(after.observation);
  const cameraMoved = cameraBefore && cameraAfter ? cameraDistance(cameraBefore, cameraAfter) > 0.05 : false;
  const published = cameraBefore !== null && cameraAfter !== null;
  const ok =
    cameraMoved || (!published && !ambient(session) && effect.screenshot !== null && effect.screenshot >= 0.005);
  if (!ok) {
    addFinding(
      state,
      'orbit-no-effect',
      'error',
      'Dragging the canvas does not rotate the view',
      published
        ? 'A real drag on empty canvas space left the published camera where it was.'
        : 'A real drag on empty canvas space changed neither the camera nor the picture.',
    );
  }
  return {
    id: 'orbit',
    label: '拖动旋转',
    status: state.draft.pageErrors.length > errorsBefore ? 'fail' : ok ? 'pass' : 'fail',
    detail: ok ? 'The view changed after a real drag.' : 'The view did not change after a real drag.',
    effect,
  };
}

async function stepZoom(state: RunState, session: Session): Promise<VerifyStepReport> {
  if (!session.metrics.canvas) {
    return { id: 'zoom', label: '滚轮缩放', status: 'skipped', detail: 'No canvas to zoom.' };
  }
  state.phase = 'zoom';
  const centre = canvasCentre(session);
  const target = toPage(session, centre);
  await session.page.mouse.move(target.x, target.y);
  await settle(session);
  const before = await snapshot(session);
  const cameraBefore = cameraOf(before.observation);
  await wheelAt(session, centre, -400);
  await settle(session);
  const after = await snapshot(session);
  session.observation = after.observation;
  session.dom = after.dom;
  session.png = after.png;
  state.finalObservation = after.observation;
  const effect = effectOf(before, after);
  const cameraAfter = cameraOf(after.observation);
  const cameraMoved = cameraBefore && cameraAfter ? cameraDistance(cameraBefore, cameraAfter) > 0.05 : false;
  const published = cameraBefore !== null && cameraAfter !== null;
  const ok =
    cameraMoved || (!published && !ambient(session) && effect.screenshot !== null && effect.screenshot >= 0.003);
  if (!ok) {
    addFinding(
      state,
      'zoom-no-effect',
      'error',
      'The wheel does not zoom the view',
      published
        ? 'A real wheel event over the canvas left the published camera where it was.'
        : 'A real wheel event over the canvas changed neither the camera nor the picture.',
    );
  }
  return {
    id: 'zoom',
    label: '滚轮缩放',
    status: ok ? 'pass' : 'fail',
    detail: ok ? 'The view changed after a real wheel event.' : 'The view did not change after a real wheel event.',
    effect,
  };
}

async function stepSelectPart(state: RunState, session: Session): Promise<VerifyStepReport> {
  const { draft } = state;
  const parts = partList(session.observation);
  const hook = (await session.frame.evaluate(PARTS_PROBE).catch(() => ({ hook: false, parts: [] }))) as {
    hook: boolean;
    parts: Array<{ id: string; name: string }>;
  };
  if (!parts.length && !hook.parts.length) {
    return {
      id: 'select-part',
      label: '点击选中零件',
      status: draft.kind === 'model3d' ? 'fail' : 'skipped',
      detail: 'The page publishes no parts list.',
    };
  }
  if (draft.kind === 'model3d') {
    const unnamed = (hook.parts.length ? hook.parts : parts).filter(
      (part) => !String((part as { name?: unknown }).name ?? '').trim(),
    );
    if (unnamed.length) {
      addFinding(
        state,
        'part-names-missing',
        'error',
        'Some parts have no teaching name',
        `${unnamed.length} part(s) publish an id but no name.`,
      );
    }
  }

  state.phase = 'select-part';
  const candidates: Array<{ x: number; y: number }> = [];
  const firstId = hook.parts[0]?.id ?? (typeof parts[0]?.id === 'string' ? (parts[0].id as string) : null);
  if (firstId) {
    const position = await screenOf(session, firstId);
    if (position) candidates.push(position);
  }
  const centre = canvasCentre(session);
  const canvas = session.metrics.canvas;
  const spreadX = canvas ? canvas.width * 0.22 : 80;
  const spreadY = canvas ? canvas.height * 0.22 : 60;
  for (const [dx, dy] of [
    [0, 0],
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
    [1, 1],
    [-1, 1],
    [1, -1],
    [-1, -1],
  ]) {
    candidates.push({ x: centre.x + dx * spreadX, y: centre.y + dy * spreadY });
  }

  let selected: string | null = null;
  let lastEffect: VerifyEffect | undefined;
  for (const [index, candidate] of candidates.slice(0, MAX_PROBE_POINTS).entries()) {
    // A second click on one part inside the page's double-tap window focuses it and
    // starts a camera flight, which every later camera check would read as its own effect.
    if (index > 0) await delay(400);
    const before = { observation: session.observation, dom: session.dom, png: session.png };
    await clickAt(session, candidate);
    await settle(session);
    const after = await snapshot(session);
    session.observation = after.observation;
    session.dom = after.dom;
    session.png = after.png;
    state.finalObservation = after.observation;
    lastEffect = effectOf(before, after);
    selected = idState(after.observation, 'selected');
    if (selected) break;
  }

  if (!selected) {
    const severity = modelSeverity(draft.kind, 'error', 'warning');
    addFinding(
      state,
      'selection-failed',
      severity,
      'Clicking a part does not select it',
      `Real clicks at ${Math.min(candidates.length, MAX_PROBE_POINTS)} points on the model left "selected" empty.`,
    );
    return {
      id: 'select-part',
      label: '点击选中零件',
      status: draft.kind === 'model3d' ? 'fail' : 'warn',
      detail: 'No part became selected.',
      ...(lastEffect ? { effect: lastEffect } : {}),
    };
  }

  const named = [...parts, ...hook.parts].find((part) => part.id === selected);
  const name =
    named && typeof (named as { name?: unknown }).name === 'string'
      ? String((named as { name?: unknown }).name).trim()
      : '';
  if (name && !session.dom.includes(name)) {
    addFinding(
      state,
      'part-name-not-shown',
      modelSeverity(draft.kind, 'error', 'warning'),
      'Selecting a part does not show its name',
      `The page publishes "${name}" as a part name, but no visible text shows it after the part was selected.`,
    );
  }
  const shot = await captureImage(state, session, `选中零件 ${selected}`);
  return {
    id: 'select-part',
    label: '点击选中零件',
    status: 'pass',
    detail: `Selected "${selected}".`,
    ...(lastEffect ? { effect: lastEffect } : {}),
    ...(shot === undefined ? {} : { screenshot: shot }),
  };
}

/** Wait until the published camera stops moving, so a flight or damping is not read as this step's effect. */
async function stabilizeCamera(session: Session, maxMs = 1_500): Promise<void> {
  const read = async (): Promise<{ position: number[]; target: number[] } | null> => {
    const raw = await session.frame.evaluate(READ_OBSERVATION).catch(() => null);
    return raw ? cameraOf(raw as VerifyObservation) : null;
  };
  let previous = await read();
  const deadline = Date.now() + maxMs;
  while (Date.now() < deadline) {
    await delay(120);
    const next = await read();
    if (!previous || !next) return;
    if (cameraDistance(previous, next) < 0.002) return;
    previous = next;
  }
}

/**
 * Where a part drag may start: the selected part's projected centre, small offsets
 * around it (another part can cover the centre), then other parts' centres.
 */
async function dragCandidates(
  session: Session,
  selected: string | null,
  parts: ReadonlyArray<Record<string, unknown>>,
): Promise<Array<{ x: number; y: number }>> {
  const candidates: Array<{ x: number; y: number }> = [];
  const anchor = selected ? await screenOf(session, selected) : null;
  if (anchor) {
    candidates.push(anchor);
    for (const [dx, dy] of [
      [16, 0],
      [-16, 0],
      [0, 16],
      [0, -16],
    ]) {
      candidates.push({ x: anchor.x + dx, y: anchor.y + dy });
    }
  }
  for (const part of parts.slice(0, 3)) {
    const id = typeof part.id === 'string' ? part.id : null;
    if (!id || id === selected) continue;
    const position = await screenOf(session, id);
    if (position) candidates.push(position);
  }
  if (!candidates.length) candidates.push(canvasCentre(session));
  return candidates.slice(0, MAX_DRAG_ATTEMPTS);
}

async function stepDragPart(state: RunState, session: Session): Promise<VerifyStepReport> {
  const { draft } = state;
  const selected = idState(session.observation, 'selected') ?? idState(session.observation, 'focused');
  const published = partList(session.observation);
  if (!selected && !published.length) {
    return { id: 'drag-part', label: '拖动零件', status: 'skipped', detail: 'No part is selected.' };
  }
  state.phase = 'drag-part';
  const candidates = await dragCandidates(session, selected, published);

  let outcome: { moved: string[]; cameraMoved: boolean; effect: VerifyEffect } | undefined;
  for (const start of candidates) {
    await stabilizeCamera(session);
    const target = toPage(session, start);
    await session.page.mouse.move(target.x, target.y);
    await settle(session);
    const before = await snapshot(session);
    const cameraBefore = cameraOf(before.observation);
    await dragBetween(session, start, { x: start.x + 70, y: start.y - 40 }, 8);
    await settle(session);
    const after = await snapshot(session);
    session.observation = after.observation;
    session.dom = after.dom;
    session.png = after.png;
    state.finalObservation = after.observation;
    const effect = effectOf(before, after);
    const moved = partList(after.observation)
      .filter((part) => part.moved === true)
      .map((part) => String(part.id));
    const cameraAfter = cameraOf(after.observation);
    const cameraMoved =
      cameraBefore && cameraAfter ? cameraDistance(cameraBefore, cameraAfter) > 0.05 : false;
    outcome = { moved, cameraMoved, effect };

    if (moved.length && cameraMoved) {
      addFinding(
        state,
        'camera-moved-during-part-drag',
        'error',
        'The camera follows while a part is dragged',
        'Dragging a part must leave the camera where it was; otherwise the model springs back when the drag ends.',
      );
      const shot = await captureImage(state, session, '拖动零件 ' + moved[0]);
      return {
        id: 'drag-part',
        label: '拖动零件',
        status: 'fail',
        detail: 'Part "' + moved[0] + '" moved but the camera moved with it.',
        effect,
        ...(shot === undefined ? {} : { screenshot: shot }),
      };
    }
    if (moved.length) {
      const shot = await captureImage(state, session, '拖动零件 ' + moved[0]);
      return {
        id: 'drag-part',
        label: '拖动零件',
        status: 'pass',
        detail: 'Dragging moved ' + moved.join(', ') + ' and left the camera where it was.',
        effect,
        ...(shot === undefined ? {} : { screenshot: shot }),
      };
    }
  }

  const last = outcome ?? { moved: [], cameraMoved: false, effect: { observation: false, dom: false, screenshot: null } };
  const shot = await captureImage(state, session, '拖动零件失败');
  if (last.cameraMoved) {
    addFinding(
      state,
      'part-drag-unsupported',
      modelSeverity(draft.kind, 'error', 'warning'),
      'Dragging a part only rotates the camera',
      'The page publishes parts, but ' + candidates.length + ' real drags starting on the model left every part in place and rotated the view instead.',
    );
    return {
      id: 'drag-part',
      label: '拖动零件',
      status: draft.kind === 'model3d' ? 'fail' : 'warn',
      detail: 'No part moved; the view rotated.',
      effect: last.effect,
      ...(shot === undefined ? {} : { screenshot: shot }),
    };
  }
  if (!visibleChange(last.effect)) {
    addFinding(
      state,
      'part-drag-unsupported',
      modelSeverity(draft.kind, 'error', 'warning'),
      'Dragging a part does nothing',
      candidates.length + ' real drags starting on the model changed nothing.',
    );
    return {
      id: 'drag-part',
      label: '拖动零件',
      status: draft.kind === 'model3d' ? 'fail' : 'warn',
      detail: 'Nothing changed.',
      effect: last.effect,
      ...(shot === undefined ? {} : { screenshot: shot }),
    };
  }
  return {
    id: 'drag-part',
    label: '拖动零件',
    status: 'warn',
    detail: 'The picture changed, but the page does not publish any part as moved.',
    effect: last.effect,
    ...(shot === undefined ? {} : { screenshot: shot }),
  };
}

async function stepFocusPart(state: RunState, session: Session): Promise<VerifyStepReport> {
  const { draft } = state;
  const selected = idState(session.observation, 'selected') ?? idState(session.observation, 'focused');
  if (!selected) {
    return { id: 'focus-part', label: '双击聚焦放大', status: 'skipped', detail: 'No part is selected.' };
  }
  const point = (await screenOf(session, selected)) ?? canvasCentre(session);
  state.phase = 'focus-part';
  const target = toPage(session, point);
  await session.page.mouse.move(target.x, target.y);
  await settle(session);
  const before = await snapshot(session);
  await session.page.mouse.click(target.x, target.y, { count: 2 });
  await settle(session);
  const after = await snapshot(session);
  session.observation = after.observation;
  session.dom = after.dom;
  session.png = after.png;
  state.finalObservation = after.observation;
  const effect = effectOf(before, after);
  const focused = idState(after.observation, 'focused');
  const ok =
    draft.kind === 'model3d'
      ? focused !== null
      : focused !== null || (effect.screenshot !== null && effect.screenshot >= 0.01);
  if (!ok) {
    addFinding(
      state,
      'focus-no-effect',
      modelSeverity(draft.kind, 'error', 'warning'),
      'Double-clicking a part does not focus it',
      draft.kind === 'model3d'
        ? 'A real double click on the selected part did not publish a focused part.'
        : 'A real double click on the selected part changed neither the published focus nor the picture.',
    );
  }
  const shot = await captureImage(state, session, `聚焦零件 ${selected}`);
  return {
    id: 'focus-part',
    label: '双击聚焦放大',
    status: ok ? 'pass' : draft.kind === 'model3d' ? 'fail' : 'warn',
    detail: ok ? `Focused "${focused ?? selected}".` : 'The view did not change.',
    effect,
    ...(shot === undefined ? {} : { screenshot: shot }),
  };
}

async function stepUnfocus(state: RunState, session: Session): Promise<VerifyStepReport> {
  state.phase = 'unfocus';
  const before = { observation: session.observation, dom: session.dom, png: session.png };
  await session.page.keyboard.press('Escape');
  await settle(session);
  const after = await snapshot(session);
  session.observation = after.observation;
  session.dom = after.dom;
  session.png = after.png;
  state.finalObservation = after.observation;
  const effect = effectOf(before, after);
  const focused = idState(after.observation, 'focused');
  return {
    id: 'unfocus',
    label: '退出聚焦（Esc）',
    status: focused === null ? 'pass' : 'warn',
    detail: focused === null ? 'Escape left no part focused.' : `"${focused}" is still focused after Escape.`,
    effect,
  };
}

async function stepExplode(state: RunState, session: Session): Promise<VerifyStepReport> {
  const { draft } = state;
  state.phase = 'explode';
  const list = await controls(session);
  const control = findControl(list, EXPLODE_PATTERN);
  const before = { observation: session.observation, dom: session.dom, png: session.png };
  let how = 'teacher action';
  if (control) {
    how = await operateControl(session, control);
  } else {
    await sendWidgetMessage(session.page, { type: 'SET_WIDGET_STATE', state: { exploded: 1 } }).catch(
      () => undefined,
    );
  }
  await settle(session);
  const after = await snapshot(session);
  session.observation = after.observation;
  session.dom = after.dom;
  session.png = after.png;
  state.finalObservation = after.observation;
  const effect = effectOf(before, after);
  const exploded = numberState(after.observation, 'exploded');
  const separated = exploded !== null && exploded > 0.01;
  const ok =
    draft.kind === 'model3d'
      ? separated
      : separated || (effect.screenshot !== null && effect.screenshot >= 0.01);
  const shot = await captureImage(state, session, '拆解');
  if (!ok) {
    addFinding(
      state,
      control ? 'explode-no-effect' : 'explode-missing',
      modelSeverity(draft.kind, 'error', 'warning'),
      control ? 'The explode control does not separate the parts' : 'The page has no explode control',
      control
        ? draft.kind === 'model3d'
          ? `A real ${how} on "${control.label}" left state.exploded at ${exploded === null ? 'unpublished' : exploded}.`
          : `A real ${how} on "${control.label}" changed neither the published exploded value nor the picture.`
        : 'No control is labelled 拆解/爆炸/explode, and SET_WIDGET_STATE {exploded} did not separate the parts.',
    );
  }
  return {
    id: 'explode',
    label: '拆解',
    status: ok ? 'pass' : draft.kind === 'model3d' ? 'fail' : 'warn',
    detail: ok
      ? `Parts separated (${how}${exploded !== null ? `, exploded=${exploded}` : ''}).`
      : `The parts did not separate (exploded=${exploded === null ? 'unpublished' : exploded}).`,
    effect,
    ...(shot === undefined ? {} : { screenshot: shot }),
  };
}

async function stepDemo(state: RunState, session: Session): Promise<VerifyStepReport> {
  const { draft } = state;
  state.phase = 'demo';
  const list = await controls(session);
  const play = findControl(list, PLAY_PATTERN);
  if (!play) {
    addFinding(
      state,
      'demo-missing',
      modelSeverity(draft.kind, 'error', 'warning'),
      'The page has no play/demo control',
      'No control is labelled 通电/播放/开始/演示/play/start.',
    );
    return {
      id: 'demo',
      label: '演示播放',
      status: draft.kind === 'model3d' ? 'fail' : 'warn',
      detail: 'No play control found.',
    };
  }
  const before = { observation: session.observation, dom: session.dom, png: session.png };
  await operateControl(session, play);
  await settle(session);
  const playing = await snapshot(session);
  session.observation = playing.observation;
  session.dom = playing.dom;
  session.png = playing.png;
  state.finalObservation = playing.observation;
  const effect = effectOf(before, playing);
  const isPlaying = stateOf(playing.observation).playing === true;
  const ok = draft.kind === 'model3d' ? isPlaying : isPlaying || visibleChange(effect);
  const shot = await captureImage(state, session, '演示运行');
  if (!ok) {
    addFinding(
      state,
      'demo-no-effect',
      modelSeverity(draft.kind, 'error', 'warning'),
      'The demo control does not start anything',
      draft.kind === 'model3d'
        ? `A real click on "${play.label}" did not set state.playing to true.`
        : `A real click on "${play.label}" changed no published state, no text and no pixels.`,
    );
  }

  const pause = findControl(await controls(session), PAUSE_PATTERN);
  if (pause) {
    await operateControl(session, pause);
    await settle(session);
    const paused = await snapshot(session);
    session.observation = paused.observation;
    session.dom = paused.dom;
    session.png = paused.png;
    state.finalObservation = paused.observation;
  }

  return {
    id: 'demo',
    label: '演示播放',
    status: ok ? 'pass' : draft.kind === 'model3d' ? 'fail' : 'warn',
    detail: ok ? `"${play.label}" started the demo.` : `"${play.label}" did nothing.`,
    effect,
    ...(shot === undefined ? {} : { screenshot: shot }),
  };
}

/**
 * Replay the classroom's postMessage actions and prove the two the contract
 * promises: a teacher can separate the model and can put it back. A page that
 * only answers its own buttons would otherwise pass every other step.
 */
async function stepTeacherActions(state: RunState, session: Session): Promise<VerifyStepReport> {
  const { draft } = state;
  state.phase = 'teacher-actions';
  const errorsBefore = draft.pageErrors.length;
  let sent = 0;
  const ignored: string[] = [];
  let lastEffect: VerifyEffect | undefined;
  for (const entry of state.teacherMessages) {
    const before = { observation: session.observation, dom: session.dom, png: session.png };
    await sendWidgetMessage(session.page, entry.message).catch(() => undefined);
    sent += 1;
    await settle(session);
    const after = await snapshot(session);
    session.observation = after.observation;
    session.dom = after.dom;
    session.png = after.png;
    state.finalObservation = after.observation;
    lastEffect = effectOf(before, after);
    if (entry.expect === 'exploded') {
      const exploded = numberState(after.observation, 'exploded');
      if (exploded === null || exploded < 0.3 || exploded > 0.7) {
        ignored.push(
          `SET_WIDGET_STATE {exploded: 0.5} left exploded=${exploded === null ? 'unpublished' : exploded}`,
        );
      }
    } else if (entry.expect === 'reset') {
      const exploded = numberState(after.observation, 'exploded') ?? 0;
      const selected = idState(after.observation, 'selected');
      const focused = idState(after.observation, 'focused');
      const moved = partList(after.observation).filter((part) => part.moved === true).length;
      if (exploded > 0.01 || selected || focused || moved > 0) {
        ignored.push(
          `SET_WIDGET_STATE {reset: true} left exploded=${exploded}, selected=${selected ?? 'none'}, focused=${focused ?? 'none'}, movedParts=${moved}`,
        );
      }
    }
  }
  const threw = draft.pageErrors.length > errorsBefore;
  if (threw) {
    addFinding(
      state,
      'teacher-action-error',
      'error',
      'A teacher action made the page throw',
      draft.pageErrors.at(-1)?.message ?? '',
    );
  }
  if (ignored.length) {
    addFinding(
      state,
      'teacher-action-ignored',
      modelSeverity(draft.kind, 'error', 'warning'),
      'The page ignores teacher actions',
      `${ignored.join(' | ')}. The classroom drives this page with postMessage, so it must apply SET_WIDGET_STATE through the same state entry as its own controls.`,
    );
  }
  return {
    id: 'teacher-actions',
    label: '老师动作',
    status: threw || ignored.length ? (draft.kind === 'model3d' ? 'fail' : 'warn') : sent ? 'pass' : 'skipped',
    detail: sent
      ? `Sent ${sent} postMessage action(s)${ignored.length ? `; ${ignored.length} had no effect` : ''}.`
      : 'The page has no widget actions to replay.',
    ...(lastEffect ? { effect: lastEffect } : {}),
  };
}

/**
 * Put the page back into a state reset has to undo: separated parts and a
 * selected part. Without this, a reset that restores nothing passes whenever
 * the steps before it happened to leave the page clean.
 */
async function dirtyBeforeReset(session: Session): Promise<void> {
  const exploded = numberState(session.observation, 'exploded') ?? 0;
  if (exploded <= 0.01) {
    const control = findControl(await controls(session), EXPLODE_PATTERN);
    if (control) {
      await operateControl(session, control).catch(() => undefined);
      await settle(session);
    }
  }
  if (idState(session.observation, 'selected')) return;
  const parts = partList(session.observation);
  const id = typeof parts[0]?.id === 'string' ? (parts[0].id as string) : null;
  if (!id) return;
  const point = (await screenOf(session, id)) ?? canvasCentre(session);
  await clickAt(session, point);
  await settle(session);
}

async function stepReset(state: RunState, session: Session): Promise<VerifyStepReport> {
  const { draft } = state;
  state.phase = 'reset';
  const control = findControl(await controls(session), RESET_PATTERN);
  if (!control) {
    addFinding(
      state,
      'reset-missing',
      modelSeverity(draft.kind, 'error', 'warning'),
      'The page has no reset control',
      'No control is labelled 复位/重置/归位/reset.',
    );
    return {
      id: 'reset',
      label: '复位',
      status: draft.kind === 'model3d' ? 'fail' : 'warn',
      detail: 'No reset control found.',
    };
  }
  await dirtyBeforeReset(session);
  const before = { observation: session.observation, dom: session.dom, png: session.png };
  await operateControl(session, control);
  await settle(session);
  const after = await snapshot(session);
  session.observation = after.observation;
  session.dom = after.dom;
  session.png = after.png;
  state.finalObservation = after.observation;
  const effect = effectOf(before, after);
  const exploded = numberState(after.observation, 'exploded') ?? 0;
  const selected = idState(after.observation, 'selected');
  const focused = idState(after.observation, 'focused');
  const moved = partList(after.observation).filter((part) => part.moved === true).length;
  const clean = exploded <= 0.01 && !selected && !focused && moved === 0;
  if (!clean) {
    addFinding(
      state,
      'reset-incomplete',
      modelSeverity(draft.kind, 'error', 'warning'),
      'Reset does not return the model to its initial state',
      `After "${control.label}": exploded=${exploded}, selected=${selected ?? 'none'}, focused=${focused ?? 'none'}, movedParts=${moved}.`,
    );
  }
  const shot = await captureImage(state, session, '复位后');
  return {
    id: 'reset',
    label: '复位',
    status: clean ? 'pass' : 'warn',
    detail: clean ? `"${control.label}" restored the initial state.` : 'Some state survived the reset.',
    effect,
    ...(shot === undefined ? {} : { screenshot: shot }),
  };
}

async function stepKeyboard(state: RunState, session: Session): Promise<VerifyStepReport> {
  state.phase = 'keyboard';
  const seen: string[] = [];
  for (let index = 0; index < 3; index += 1) {
    await session.page.keyboard.press('Tab');
    await settle(session);
    seen.push(String(await session.frame.evaluate(ACTIVE_ELEMENT).catch(() => 'body')));
  }
  const moved = seen.some((entry) => entry !== 'body');
  // A page with no focusable control is not failing this check: its keyboard
  // equivalents live on the window.
  const expected = session.metrics.visibleControls > 0;
  if (!moved && expected) {
    addFinding(
      state,
      'keyboard-unreachable',
      modelSeverity(state.draft.kind, 'error', 'warning'),
      'Keyboard focus never leaves the page body',
      'Three Tab presses did not focus any control, so the page has no keyboard path to its controls.',
    );
  }
  return {
    id: 'keyboard',
    label: '键盘可达性',
    status: moved || !expected ? 'pass' : state.draft.kind === 'model3d' ? 'fail' : 'warn',
    detail: moved
      ? `Tab reached ${seen.join(', ')}.`
      : expected
        ? 'Tab did not reach any control.'
        : 'The page has no focusable control to reach.',
  };
}

async function runCustomStep(
  state: RunState,
  session: Session,
  step: VerifyStep,
): Promise<VerifyStepReport> {
  state.phase = `step:${step.id}`;
  const errorsBefore = state.draft.pageErrors.length;
  const before = { observation: session.observation, dom: session.dom, png: session.png };
  let detail = '';
  let shot: number | undefined;
  try {
    switch (step.type) {
      case 'click':
      case 'dblclick': {
        const point = await resolvePoint(session, step.target);
        if (!point) return { id: step.id, label: step.label, status: 'skipped', detail: 'Target not found.' };
        await clickAt(session, point, step.type === 'dblclick' ? 2 : 1);
        detail = `${step.type} at ${Math.round(point.x)},${Math.round(point.y)}`;
        break;
      }
      case 'drag': {
        const from = await resolvePoint(session, step.from);
        if (!from) return { id: step.id, label: step.label, status: 'skipped', detail: 'Drag start not found.' };
        await dragBetween(session, from, step.to, step.moves);
        detail = `drag from ${Math.round(from.x)},${Math.round(from.y)} to ${Math.round(step.to.x)},${Math.round(step.to.y)}`;
        break;
      }
      case 'wheel': {
        const point = await resolvePoint(session, step.target);
        if (!point) return { id: step.id, label: step.label, status: 'skipped', detail: 'Target not found.' };
        await wheelAt(session, point, step.deltaY);
        detail = `wheel ${step.deltaY}`;
        break;
      }
      case 'key': {
        for (let index = 0; index < step.times; index += 1) {
          await session.page.keyboard.press(step.key as Parameters<Page['keyboard']['press']>[0]);
        }
        detail = `key ${step.key} ×${step.times}`;
        break;
      }
      case 'wait': {
        await delay(step.ms);
        detail = `waited ${step.ms}ms`;
        break;
      }
      case 'read': {
        const raw = await session.frame.evaluate(
          `(() => {
            try {
              const value = (${step.expression});
              return { ok: true, value: JSON.parse(JSON.stringify(value === undefined ? null : value)) };
            } catch (error) {
              return { ok: false, error: String((error && error.message) || error) };
            }
          })()`,
        );
        detail = isRecord(raw) && raw.ok === true
          ? `value: ${truncate(JSON.stringify(raw.value) ?? 'null', 300)}`
          : `error: ${truncate(String(isRecord(raw) ? raw.error : 'unknown'), 200)}`;
        break;
      }
      case 'screenshot': {
        shot = await captureImage(state, session, step.label);
        detail = shot === undefined ? 'No screenshot budget left.' : 'Screenshot captured.';
        break;
      }
      case 'message': {
        await sendWidgetMessage(session.page, step.message);
        detail = `postMessage ${String((step.message as { type?: unknown }).type ?? '')}`;
        break;
      }
    }
  } catch (error) {
    return {
      id: step.id,
      label: step.label,
      status: 'fail',
      detail: error instanceof Error ? error.message : String(error),
    };
  }
  await settle(session);
  const after = await snapshot(session);
  session.observation = after.observation;
  session.dom = after.dom;
  session.png = after.png;
  state.finalObservation = after.observation;
  const effect = effectOf(before, after);
  const threw = state.draft.pageErrors.length > errorsBefore;
  return {
    id: step.id,
    label: step.label,
    status: threw ? 'fail' : 'pass',
    detail: threw ? `${detail}; the page threw` : detail,
    effect,
    ...(shot === undefined ? {} : { screenshot: shot }),
  };
}

async function runViewport(
  state: RunState,
  request: InteractiveVerifyRequest,
  viewport: VerifyViewport,
  isPrimary: boolean,
  libraries: HostedInteractiveLibraries,
): Promise<void> {
  const { draft } = state;
  const session = await loadViewport(state, request, viewport, libraries, isPrimary);
  if (!session) return;
  const findingsBefore = draft.findings.length;
  await initialFindings(state, session);
  const steps: VerifyStepReport[] = [await stepLoad(state, session, findingsBefore)];

  const quick = request.options.profile === 'quick';
  if (request.options.steps) {
    for (const step of request.options.steps) {
      if (outOfTime(state)) {
        steps.push({ id: step.id, label: step.label, status: 'skipped', detail: 'Verification ran out of time.' });
        continue;
      }
      steps.push(await runCustomStep(state, session, step));
    }
  } else {
    steps.push(...(await stepControls(state, session, quick ? 3 : MAX_SWEEP_CONTROLS)));
    const resetEarly = findControl(await controls(session), RESET_PATTERN);
    if (resetEarly && !quick) {
      state.phase = 'reset-early';
      await operateControl(session, resetEarly).catch(() => undefined);
      await settle(session);
      const after = await snapshot(session);
      session.observation = after.observation;
      session.dom = after.dom;
      session.png = after.png;
      state.finalObservation = after.observation;
    }
    steps.push(await stepOrbit(state, session));
    if (!quick) steps.push(await stepZoom(state, session));
    steps.push(await stepSelectPart(state, session));
    if (!quick) {
      steps.push(await stepDragPart(state, session));
      steps.push(await stepFocusPart(state, session));
      steps.push(await stepUnfocus(state, session));
      steps.push(await stepExplode(state, session));
      steps.push(await stepDemo(state, session));
      steps.push(await stepReset(state, session));
      steps.push(await stepKeyboard(state, session));
      // Last: the teacher reset must clean up state this run created, so it cannot
      // lean on the reset control having already run.
      steps.push(await stepTeacherActions(state, session));
    }
  }

  if (outOfTime(state)) {
    addFinding(
      state,
      'verify-incomplete',
      'warning',
      'Verification stopped early',
      'The run reached its time budget before every check finished.',
    );
  }
  draft.viewports.push({
    width: viewport.width,
    height: viewport.height,
    deviceScaleFactor: viewport.deviceScaleFactor,
    metrics: session.metrics,
    findings: [...new Set(draft.findings.slice(findingsBefore).map((finding) => finding.id))],
  });
  draft.steps.push(...steps);
}

export async function verifyInteractivePage(
  host: InteractiveVerifyHost,
  request: InteractiveVerifyRequest,
  libraries: HostedInteractiveLibraries = hostedInteractiveLibraries,
): Promise<VerifyReport> {
  return host.withPreviewPage(
    request,
    (page) => runVerification(page, request, libraries),
    libraries,
  );
}

async function runVerification(
  page: Page,
  request: InteractiveVerifyRequest,
  libraries: HostedInteractiveLibraries,
): Promise<VerifyReport> {
  const draft: VerifyReportDraft = {
    kind: request.options.kind,
    profile: request.options.profile,
    webgl: { available: false },
    findings: [],
    viewports: [],
    steps: [],
    console: [],
    pageErrors: [],
    requests: { external: [], failed: [], hosted: 0 },
    observation: {},
    screenshots: [],
  };
  const teacherMessages: TeacherMessage[] = [];
  for (const action of request.scene.actions ?? []) {
    const message = widgetMessage(action);
    if (message) teacherMessages.push({ message });
  }
  if (request.options.kind === 'model3d') {
    teacherMessages.push(
      { message: { type: 'SET_WIDGET_STATE', state: { exploded: 0.5 } }, expect: 'exploded' },
      { message: { type: 'SET_WIDGET_STATE', state: { reset: true } }, expect: 'reset' },
    );
  }
  const state: RunState = {
    page,
    draft,
    signal: request.signal,
    softDeadline: Date.now() + Math.max(2_000, request.deadlineMs - SOFT_DEADLINE_MARGIN_MS),
    maxScreenshots: request.options.maxScreenshots,
    screenshotsTaken: 0,
    seenFindings: new Set<string>(),
    teacherMessages,
    phase: 'load',
  };
  const dispose = createCollectors(page, libraries, state);

  try {
    const viewports = [request.viewport, ...request.options.viewports];
    for (const [index, viewport] of viewports.entries()) {
      if (outOfTime(state)) break;
      await runViewport(state, request, viewport, index === 0, libraries);
    }
  } finally {
    dispose();
  }

  if (state.initialObservation) draft.observation.initial = state.initialObservation;
  if (state.finalObservation) draft.observation.final = state.finalObservation;
  if (draft.requests.external.length) {
    addFinding(
      state,
      'external-request',
      'error',
      'The page requested resources outside the lesson',
      draft.requests.external.slice(0, 5).join(', '),
    );
  }
  if (draft.requests.failed.length) {
    addFinding(
      state,
      'failed-request',
      'warning',
      'Some requests failed',
      draft.requests.failed.slice(0, 5).join(', '),
    );
  }
  if (draft.pageErrors.length) {
    addFinding(
      state,
      'page-error',
      'error',
      'The page threw JavaScript errors',
      draft.pageErrors
        .slice(0, 3)
        .map((entry) => `[${entry.phase}] ${entry.message}`)
        .join(' | '),
    );
  }
  if (draft.console.some((entry) => entry.level === 'error')) {
    addFinding(
      state,
      'console-error',
      'warning',
      'The page logged console errors',
      draft.console
        .filter((entry) => entry.level === 'error')
        .slice(0, 3)
        .map((entry) => entry.text)
        .join(' | '),
    );
  }

  return finalizeVerifyReport(draft);
}

