/**
 * Pure parts of the interactive acceptance run: request options, the step
 * vocabulary, PNG comparison, and report shaping.
 *
 * Nothing here touches a browser or the network, so the app's Vitest suite can
 * exercise the contract without the render service's own dependencies. The
 * browser driver lives in `interactive-verify.ts`.
 */
import { inflateSync } from 'node:zlib';

export const VERIFY_REPORT_VERSION = 1;
/** The primary viewport plus this many additional ones. */
export const MAX_ADDITIONAL_VIEWPORTS = 3;
export const MAX_VERIFY_STEPS = 40;
export const MAX_VERIFY_SCREENSHOTS = 8;
export const MAX_VERIFY_CONSOLE = 20;
export const MAX_VERIFY_ERRORS = 20;
export const MAX_VERIFY_URLS = 10;
export const MAX_VERIFY_LABEL = 80;
export const MAX_VERIFY_TEXT = 400;
export const MAX_VERIFY_EXPRESSION = 2_000;
export const MAX_VERIFY_OBSERVATION_CHARS = 4_000;
/** A step counts as visibly changing the page above this share of pixels. */
export const VERIFY_SCREENSHOT_THRESHOLD = 0.002;
/** Two captures of the same region differ by at most this share while the page is at rest. */
export const VERIFY_STABLE_THRESHOLD = 0.002;
/** Hiding an element must change at least this share of its own region for it to count as visible. */
export const VERIFY_VISIBLE_THRESHOLD = 0.0005;
/** An uncovered canvas region this uniform never drew a model. */
export const VERIFY_BLANK_DOMINANCE = 0.995;
/** A canvas whose middle changes by less than this when hidden draws nothing. */
export const VERIFY_CANVAS_CONTRIBUTION = 0.0002;

export type VerifyProfile = 'acceptance' | 'quick';
export type VerifyKind = 'model3d' | 'generic';
export type VerifySeverity = 'error' | 'warning' | 'info';
export type VerifyStepStatus = 'pass' | 'fail' | 'warn' | 'skipped';
export type VerifyVerdict = 'pass' | 'fail' | 'partial';
/** Findings that mean "this environment could not run the check", not "the page is wrong". */
export const BOUNDARY_FINDING_IDS: ReadonlySet<string> = new Set([
  'webgl-unavailable',
  'frame-load-failed',
  'verify-incomplete',
]);

export interface VerifyViewport {
  width: number;
  height: number;
  deviceScaleFactor: number;
}

export type VerifyPoint =
  | { x: number; y: number }
  | { selector: string }
  | { canvas: 'center' | 'part' };

export type VerifyStep =
  | { id: string; label: string; type: 'click'; target: VerifyPoint }
  | { id: string; label: string; type: 'dblclick'; target: VerifyPoint }
  | { id: string; label: string; type: 'drag'; from: VerifyPoint; to: { x: number; y: number }; moves: number }
  | { id: string; label: string; type: 'wheel'; deltaY: number; target: VerifyPoint }
  | { id: string; label: string; type: 'key'; key: string; times: number }
  | { id: string; label: string; type: 'wait'; ms: number }
  | { id: string; label: string; type: 'read'; expression: string }
  | { id: string; label: string; type: 'screenshot' }
  | { id: string; label: string; type: 'message'; message: Record<string, unknown> };

export interface VerifyOptions {
  profile: VerifyProfile;
  kind: VerifyKind;
  /** Additional viewports beyond the request's primary one. */
  viewports: VerifyViewport[];
  /** A custom plan; the default acceptance plan runs when absent. */
  steps?: VerifyStep[];
  maxScreenshots: number;
}

export interface VerifyLimits {
  maxDeviceScaleFactor: number;
  maxPixels: number;
}

export interface VerifyFinding {
  id: string;
  severity: VerifySeverity;
  title: string;
  detail: string;
}

export interface VerifyEffect {
  /** The published observation state changed. */
  observation: boolean;
  /** Visible text changed. */
  dom: boolean;
  /** Share of pixels that changed, or null when the images could not be compared. */
  screenshot: number | null;
}

export interface VerifyStepReport {
  id: string;
  label: string;
  status: VerifyStepStatus;
  detail: string;
  effect?: VerifyEffect;
  /** Index into `VerifyReport.screenshots`. */
  screenshot?: number;
}

export interface VerifyLayoutMetrics {
  viewportWidth: number;
  viewportHeight: number;
  scrollWidth: number;
  scrollHeight: number;
  visibleControls: number;
  offscreenControls: string[];
  smallTargets: string[];
  disabledControls: string[];
  coveredControls: string[];
  canvas: { x: number; y: number; width: number; height: number } | null;
}

export interface VerifyViewportReport {
  width: number;
  height: number;
  deviceScaleFactor: number;
  metrics: VerifyLayoutMetrics;
  /** Ids of the findings this viewport produced. */
  findings: string[];
}

export interface VerifyObservation {
  present: boolean;
  invalid?: boolean;
  summary: string;
  state: unknown;
}

export interface VerifyScreenshot {
  index: number;
  label: string;
  width: number;
  height: number;
  mimeType: 'image/jpeg';
  data: string;
}

export interface VerifyReport {
  version: number;
  ok: boolean;
  /** `partial` = no page defect was proven, but an environment boundary stopped some checks. */
  verdict: VerifyVerdict;
  kind: VerifyKind;
  profile: VerifyProfile;
  webgl: { available: boolean; renderer?: string };
  findings: VerifyFinding[];
  viewports: VerifyViewportReport[];
  steps: VerifyStepReport[];
  console: Array<{ level: string; text: string }>;
  pageErrors: Array<{ phase: string; message: string }>;
  requests: { external: string[]; failed: string[]; hosted: number };
  observation: { initial?: VerifyObservation; final?: VerifyObservation };
  screenshots: VerifyScreenshot[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function boundedInteger(value: unknown, minimum: number, maximum: number): number | string {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < minimum || value > maximum) {
    return `Expected an integer between ${minimum} and ${maximum}`;
  }
  return value;
}

function boundedNumber(value: unknown, minimum: number, maximum: number): number | string {
  if (!isFiniteNumber(value) || value < minimum || value > maximum) {
    return `Expected a number between ${minimum} and ${maximum}`;
  }
  return value;
}

function parseViewport(value: unknown, limits: VerifyLimits): VerifyViewport | string {
  if (!isRecord(value)) return 'Invalid viewport';
  const width = boundedInteger(value.width, 64, 4096);
  if (typeof width === 'string') return `Invalid viewport width: ${width}`;
  const height = boundedInteger(value.height, 64, 4096);
  if (typeof height === 'string') return `Invalid viewport height: ${height}`;
  const deviceScaleFactor =
    value.deviceScaleFactor === undefined ? 1 : boundedNumber(value.deviceScaleFactor, 0.1, limits.maxDeviceScaleFactor);
  if (typeof deviceScaleFactor === 'string') return `Invalid deviceScaleFactor: ${deviceScaleFactor}`;
  if (width * height * deviceScaleFactor * deviceScaleFactor > limits.maxPixels) {
    return 'Viewport exceeds the resource profile pixel limit';
  }
  return { width, height, deviceScaleFactor };
}

function parsePoint(value: unknown): VerifyPoint | string {
  if (!isRecord(value)) return 'Invalid target';
  if (typeof value.selector === 'string') {
    if (!value.selector.trim() || value.selector.length > 200) return 'Invalid selector';
    return { selector: value.selector };
  }
  if (value.canvas === 'center' || value.canvas === 'part') return { canvas: value.canvas };
  if (isFiniteNumber(value.x) && isFiniteNumber(value.y)) {
    const x = boundedNumber(value.x, 0, 4096);
    if (typeof x === 'string') return `Invalid target x: ${x}`;
    const y = boundedNumber(value.y, 0, 4096);
    if (typeof y === 'string') return `Invalid target y: ${y}`;
    return { x, y };
  }
  return 'Invalid target (expected {x,y}, {selector} or {canvas})';
}

function parseStep(value: unknown, index: number): VerifyStep | string {
  if (!isRecord(value)) return `Invalid step ${index + 1}`;
  const type = value.type;
  const id =
    typeof value.id === 'string' && value.id.trim() && value.id.length <= 64
      ? value.id.trim()
      : `step-${index + 1}`;
  const label =
    typeof value.label === 'string' && value.label.trim()
      ? value.label.trim().slice(0, MAX_VERIFY_LABEL)
      : id;
  switch (type) {
    case 'click':
    case 'dblclick': {
      const target = parsePoint(value.target);
      if (typeof target === 'string') return `Invalid step ${index + 1}: ${target}`;
      return { id, label, type, target };
    }
    case 'drag': {
      const from = parsePoint(value.from);
      if (typeof from === 'string') return `Invalid step ${index + 1}: ${from}`;
      if (!isRecord(value.to)) return `Invalid step ${index + 1}: missing "to"`;
      const x = boundedNumber(value.to.x, 0, 4096);
      if (typeof x === 'string') return `Invalid step ${index + 1}: ${x}`;
      const y = boundedNumber(value.to.y, 0, 4096);
      if (typeof y === 'string') return `Invalid step ${index + 1}: ${y}`;
      const moves = value.moves === undefined ? 8 : boundedInteger(value.moves, 2, 40);
      if (typeof moves === 'string') return `Invalid step ${index + 1}: ${moves}`;
      return { id, label, type, from, to: { x, y }, moves };
    }
    case 'wheel': {
      const deltaY = boundedNumber(value.deltaY, -4_000, 4_000);
      if (typeof deltaY === 'string') return `Invalid step ${index + 1}: ${deltaY}`;
      const target = value.target === undefined ? { canvas: 'center' as const } : parsePoint(value.target);
      if (typeof target === 'string') return `Invalid step ${index + 1}: ${target}`;
      return { id, label, type, deltaY, target };
    }
    case 'key': {
      if (typeof value.key !== 'string' || !value.key.trim() || value.key.length > 32) {
        return `Invalid step ${index + 1}: invalid key`;
      }
      const times = value.times === undefined ? 1 : boundedInteger(value.times, 1, 20);
      if (typeof times === 'string') return `Invalid step ${index + 1}: ${times}`;
      return { id, label, type, key: value.key, times };
    }
    case 'wait': {
      const ms = boundedInteger(value.ms, 0, 5_000);
      if (typeof ms === 'string') return `Invalid step ${index + 1}: ${ms}`;
      return { id, label, type, ms };
    }
    case 'read': {
      if (typeof value.expression !== 'string' || !value.expression.trim()) {
        return `Invalid step ${index + 1}: missing expression`;
      }
      if (value.expression.length > MAX_VERIFY_EXPRESSION) {
        return `Invalid step ${index + 1}: expression too long`;
      }
      return { id, label, type, expression: value.expression };
    }
    case 'screenshot':
      return { id, label, type };
    case 'message': {
      if (!isRecord(value.message)) return `Invalid step ${index + 1}: invalid message`;
      const serialized = JSON.stringify(value.message);
      if (!serialized || serialized.length > 4_000) return `Invalid step ${index + 1}: message too large`;
      return { id, label, type, message: value.message };
    }
    default:
      return `Invalid step ${index + 1}: unknown type`;
  }
}

export function parseVerifySteps(value: unknown): VerifyStep[] | string {
  if (!Array.isArray(value)) return 'Invalid steps';
  if (value.length > MAX_VERIFY_STEPS) return `Too many steps (maximum ${MAX_VERIFY_STEPS})`;
  const steps: VerifyStep[] = [];
  for (const [index, entry] of value.entries()) {
    const step = parseStep(entry, index);
    if (typeof step === 'string') return step;
    steps.push(step);
  }
  return steps;
}

/** Parse the verify-only fields of a request body. The scene itself is validated by the route. */
export function parseVerifyOptions(value: unknown, limits: VerifyLimits): VerifyOptions | string {
  if (!isRecord(value)) return 'Expected a JSON object';
  const profile = value.profile === undefined ? 'acceptance' : value.profile;
  if (profile !== 'acceptance' && profile !== 'quick') {
    return 'Invalid profile (expected acceptance|quick)';
  }
  const kind = value.kind === undefined ? 'generic' : value.kind;
  if (kind !== 'model3d' && kind !== 'generic') {
    return 'Invalid kind (expected model3d|generic)';
  }
  const viewports: VerifyViewport[] = [];
  if (value.viewports !== undefined) {
    if (!Array.isArray(value.viewports)) return 'Invalid viewports';
    if (value.viewports.length > MAX_ADDITIONAL_VIEWPORTS) {
      return `Too many viewports (maximum ${MAX_ADDITIONAL_VIEWPORTS} additional)`;
    }
    for (const entry of value.viewports) {
      const viewport = parseViewport(entry, limits);
      if (typeof viewport === 'string') return viewport;
      viewports.push(viewport);
    }
  }
  let steps: VerifyStep[] | undefined;
  if (value.steps !== undefined) {
    const parsed = parseVerifySteps(value.steps);
    if (typeof parsed === 'string') return parsed;
    steps = parsed;
  }
  const maxScreenshots =
    value.screenshots === undefined ? 6 : boundedInteger(value.screenshots, 0, MAX_VERIFY_SCREENSHOTS);
  if (typeof maxScreenshots === 'string') return `Invalid screenshots: ${maxScreenshots}`;

  return {
    profile,
    kind,
    viewports,
    ...(steps ? { steps } : {}),
    maxScreenshots,
  };
}

// ---------------------------------------------------------------------------
// PNG comparison
// ---------------------------------------------------------------------------

export interface DecodedPng {
  width: number;
  height: number;
  channels: number;
  pixels: Uint8Array;
}

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

function readUint32(bytes: Uint8Array, offset: number): number {
  return (
    ((bytes[offset] ?? 0) << 24) |
    ((bytes[offset + 1] ?? 0) << 16) |
    ((bytes[offset + 2] ?? 0) << 8) |
    (bytes[offset + 3] ?? 0)
  ) >>> 0;
}

function paeth(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  return pb <= pc ? b : c;
}

/**
 * Decode an 8-bit, non-interlaced PNG. Chromium screenshots are always in that
 * shape; anything else returns undefined and the caller falls back to a byte
 * comparison.
 */
export function decodePng(bytes: Uint8Array): DecodedPng | undefined {
  if (bytes.length < 8 || !PNG_SIGNATURE.every((byte, index) => bytes[index] === byte)) return undefined;
  let offset = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  let interlace = 0;
  const idat: Uint8Array[] = [];
  while (offset + 8 <= bytes.length) {
    const length = readUint32(bytes, offset);
    const type = String.fromCharCode(
      bytes[offset + 4] ?? 0,
      bytes[offset + 5] ?? 0,
      bytes[offset + 6] ?? 0,
      bytes[offset + 7] ?? 0,
    );
    const dataStart = offset + 8;
    const dataEnd = dataStart + length;
    if (dataEnd + 4 > bytes.length) return undefined;
    if (type === 'IHDR') {
      width = readUint32(bytes, dataStart);
      height = readUint32(bytes, dataStart + 4);
      bitDepth = bytes[dataStart + 8] ?? 0;
      colorType = bytes[dataStart + 9] ?? 0;
      interlace = bytes[dataStart + 12] ?? 0;
    } else if (type === 'IDAT') {
      idat.push(bytes.subarray(dataStart, dataEnd));
    } else if (type === 'IEND') {
      break;
    }
    offset = dataEnd + 4;
  }
  if (!width || !height || bitDepth !== 8 || interlace !== 0) return undefined;
  const channels = colorType === 0 ? 1 : colorType === 2 ? 3 : colorType === 4 ? 2 : colorType === 6 ? 4 : 0;
  if (!channels) return undefined;
  const stride = width * channels;
  let raw: Uint8Array;
  try {
    raw = inflateSync(
      Buffer.concat(idat.map((chunk) => Buffer.from(chunk.buffer, chunk.byteOffset, chunk.byteLength))),
    );
  } catch {
    return undefined;
  }
  if (raw.length < (stride + 1) * height) return undefined;

  const pixels = new Uint8Array(stride * height);
  for (let y = 0; y < height; y += 1) {
    const filter = raw[y * (stride + 1)] ?? 0;
    const lineStart = y * (stride + 1) + 1;
    const outStart = y * stride;
    for (let x = 0; x < stride; x += 1) {
      const rawByte = raw[lineStart + x] ?? 0;
      const left = x >= channels ? (pixels[outStart + x - channels] ?? 0) : 0;
      const up = y > 0 ? (pixels[outStart - stride + x] ?? 0) : 0;
      const upLeft = y > 0 && x >= channels ? (pixels[outStart - stride + x - channels] ?? 0) : 0;
      let value: number;
      switch (filter) {
        case 0:
          value = rawByte;
          break;
        case 1:
          value = rawByte + left;
          break;
        case 2:
          value = rawByte + up;
          break;
        case 3:
          value = rawByte + ((left + up) >> 1);
          break;
        case 4:
          value = rawByte + paeth(left, up, upLeft);
          break;
        default:
          return undefined;
      }
      pixels[outStart + x] = value & 0xff;
    }
  }
  return { width, height, channels, pixels };
}

export interface PngComparison {
  changed: boolean;
  /** Share of pixels that differ, or null when the images could not be compared. */
  ratio: number | null;
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let index = 0; index < a.length; index += 1) {
    if (a[index] !== b[index]) return false;
  }
  return true;
}

function channelAt(image: DecodedPng, pixel: number, channel: number): number {
  return image.pixels[pixel * image.channels + Math.min(channel, image.channels - 1)] ?? 0;
}

/** Share of pixels whose colour differs by more than `channelThreshold` in any channel. */
export function comparePng(
  before: Uint8Array,
  after: Uint8Array,
  channelThreshold = 8,
): PngComparison {
  if (sameBytes(before, after)) return { changed: false, ratio: 0 };
  const a = decodePng(before);
  const b = decodePng(after);
  if (!a || !b || a.width !== b.width || a.height !== b.height) return { changed: true, ratio: null };
  const total = a.width * a.height;
  let changedPixels = 0;
  for (let pixel = 0; pixel < total; pixel += 1) {
    if (
      Math.abs(channelAt(a, pixel, 0) - channelAt(b, pixel, 0)) > channelThreshold ||
      Math.abs(channelAt(a, pixel, 1) - channelAt(b, pixel, 1)) > channelThreshold ||
      Math.abs(channelAt(a, pixel, 2) - channelAt(b, pixel, 2)) > channelThreshold
    ) {
      changedPixels += 1;
    }
  }
  return { changed: changedPixels > 0, ratio: changedPixels / total };
}

export interface RegionDominance {
  /** Share of the region's pixels that carry its most common quantised colour. */
  dominantRatio: number;
  distinctColours: number;
  /** How many pixels were actually sampled after exclusions. */
  samples: number;
}

export interface RegionDominanceOptions {
  /** Rectangles (image pixels) to leave out, e.g. the panels a page paints over its canvas. */
  exclude?: ReadonlyArray<{ x: number; y: number; width: number; height: number }>;
  /** Sample every n-th pixel in both directions. */
  step?: number;
}

/**
 * How uniform a rectangle of a screenshot is. A 3D canvas that failed to draw
 * is a single flat colour, which no state or DOM probe can see. Panels the page
 * paints over the canvas must be excluded, or a flat panel reads as a drawing.
 */
export function regionDominance(
  image: DecodedPng,
  rect: { x: number; y: number; width: number; height: number },
  options: RegionDominanceOptions = {},
): RegionDominance {
  const step = Math.max(1, Math.floor(options.step ?? 1));
  const exclude = options.exclude ?? [];
  const left = Math.max(0, Math.floor(rect.x));
  const top = Math.max(0, Math.floor(rect.y));
  const right = Math.min(image.width, Math.ceil(rect.x + rect.width));
  const bottom = Math.min(image.height, Math.ceil(rect.y + rect.height));
  const counts = new Map<number, number>();
  let total = 0;
  for (let y = top; y < bottom; y += step) {
    for (let x = left; x < right; x += step) {
      let covered = false;
      for (const box of exclude) {
        if (x >= box.x && x < box.x + box.width && y >= box.y && y < box.y + box.height) {
          covered = true;
          break;
        }
      }
      if (covered) continue;
      const pixel = y * image.width + x;
      const key =
        ((channelAt(image, pixel, 0) >> 4) << 8) |
        ((channelAt(image, pixel, 1) >> 4) << 4) |
        (channelAt(image, pixel, 2) >> 4);
      counts.set(key, (counts.get(key) ?? 0) + 1);
      total += 1;
    }
  }
  if (total === 0) return { dominantRatio: 1, distinctColours: 0, samples: 0 };
  let dominant = 0;
  for (const count of counts.values()) dominant = Math.max(dominant, count);
  return { dominantRatio: dominant / total, distinctColours: counts.size, samples: total };
}

// ---------------------------------------------------------------------------
// Report shaping
// ---------------------------------------------------------------------------

export function truncate(text: string, limit = MAX_VERIFY_TEXT): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > limit ? `${flat.slice(0, limit - 3)}...` : flat;
}

function capStrings(values: readonly string[], limit: number): string[] {
  return values.slice(0, limit).map((value) => truncate(value, 200));
}

function capObservation(observation: VerifyObservation | undefined): VerifyObservation | undefined {
  if (!observation) return undefined;
  let state = observation.state;
  if (state !== null && state !== undefined) {
    const serialized = JSON.stringify(state);
    if (serialized && serialized.length > MAX_VERIFY_OBSERVATION_CHARS) {
      state = { truncated: true, preview: serialized.slice(0, MAX_VERIFY_OBSERVATION_CHARS) };
    }
  }
  return {
    present: observation.present,
    ...(observation.invalid ? { invalid: true } : {}),
    summary: truncate(observation.summary, 200),
    state: state ?? null,
  };
}

export interface VerifyReportDraft {
  kind: VerifyKind;
  profile: VerifyProfile;
  webgl: { available: boolean; renderer?: string };
  findings: VerifyFinding[];
  viewports: VerifyViewportReport[];
  steps: VerifyStepReport[];
  console: Array<{ level: string; text: string }>;
  pageErrors: Array<{ phase: string; message: string }>;
  requests: { external: string[]; failed: string[]; hosted: number };
  observation: { initial?: VerifyObservation; final?: VerifyObservation };
  screenshots: VerifyScreenshot[];
}

/**
 * `fail` = a finding proves the page is wrong; `partial` = nothing was proven
 * against the page, but a boundary (no WebGL, no frame, out of time) stopped a
 * required check; `pass` = every check that ran was clean.
 */
export function verdictOf(findings: readonly VerifyFinding[]): VerifyVerdict {
  const errors = findings.filter((finding) => finding.severity === 'error');
  if (errors.some((finding) => !BOUNDARY_FINDING_IDS.has(finding.id))) return 'fail';
  if (findings.some((finding) => BOUNDARY_FINDING_IDS.has(finding.id))) return 'partial';
  return 'pass';
}

/** Cap every collection, trim every string, and decide whether the run passed. */
export function finalizeVerifyReport(draft: VerifyReportDraft): VerifyReport {
  const findings = draft.findings.slice(0, 60).map((finding) => ({
    id: finding.id,
    severity: finding.severity,
    title: truncate(finding.title, 120),
    detail: truncate(finding.detail, 600),
  }));
  return {
    version: VERIFY_REPORT_VERSION,
    ok: !findings.some((finding) => finding.severity === 'error'),
    verdict: verdictOf(findings),
    kind: draft.kind,
    profile: draft.profile,
    webgl: draft.webgl,
    findings,
    viewports: draft.viewports.slice(0, MAX_ADDITIONAL_VIEWPORTS + 1),
    steps: draft.steps.slice(0, MAX_VERIFY_STEPS + 40).map((step) => ({
      id: step.id,
      label: truncate(step.label, MAX_VERIFY_LABEL),
      status: step.status,
      detail: truncate(step.detail, 300),
      ...(step.effect ? { effect: step.effect } : {}),
      ...(step.screenshot === undefined ? {} : { screenshot: step.screenshot }),
    })),
    console: draft.console.slice(0, MAX_VERIFY_CONSOLE).map((entry) => ({
      level: entry.level,
      text: truncate(entry.text, 240),
    })),
    pageErrors: draft.pageErrors.slice(0, MAX_VERIFY_ERRORS).map((entry) => ({
      phase: entry.phase,
      message: truncate(entry.message, 240),
    })),
    requests: {
      external: capStrings(draft.requests.external, MAX_VERIFY_URLS),
      failed: capStrings(draft.requests.failed, MAX_VERIFY_URLS),
      hosted: draft.requests.hosted,
    },
    observation: {
      ...(draft.observation.initial ? { initial: capObservation(draft.observation.initial) } : {}),
      ...(draft.observation.final ? { final: capObservation(draft.observation.final) } : {}),
    },
    screenshots: draft.screenshots.slice(0, MAX_VERIFY_SCREENSHOTS).map((shot, index) => ({
      ...shot,
      index,
    })),
  };
}
