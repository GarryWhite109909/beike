/**
 * Deterministic slide preflight.
 *
 * A rendered preview is the authority on how a slide actually looks, but it is
 * slow and only helps when the driver can see images. This module catches the
 * mechanical defects that do not need a browser: text pushed past a safe
 * margin, text that likely outgrows its box, unreadably small type, low
 * contrast against a known solid backdrop, and two text boxes painted over
 * each other.
 *
 * Everything here is deliberately conservative. Estimates are reported as
 * warnings with the element address the model can patch, never as truth about
 * pixels. The workflow skill tells the model to use render_scene_preview for
 * the visual judgement this preflight cannot make.
 */
import { Type } from 'typebox';
import type { AgentTool } from '@earendil-works/pi-agent-core';
import type { PPTElement, PPTShapeElement, PPTTextElement } from '@openmaic/dsl';

import { toAST, type AST } from '@/lib/export/html-parser';
import type { Scene } from '@/lib/types/stage';
import type { CourseStore } from './course-tools';
import { COURSE_STAGE_ID_DESCRIPTION } from './course-stage';
import { resolvePreviewScene } from './scene-preview';

export const SLIDE_AUDIT_TOOL_NAME = 'audit_slide_layout' as const;

const CANVAS_WIDTH = 1000;
const CANVAS_HEIGHT = 562.5;
const SAFE_MARGIN = 50;
const TEXT_PADDING = 10;
const MAX_FINDINGS_PER_PAGE = 24;

export type SlideAuditSeverity = 'error' | 'warning';
export type SlideAuditCode =
  | 'text-clipped'
  | 'text-outside-safe-area'
  | 'text-overflow-likely'
  | 'text-too-small'
  | 'text-low-contrast'
  | 'text-overlap';

export interface SlideAuditFinding {
  code: SlideAuditCode;
  severity: SlideAuditSeverity;
  message: string;
  suggestion: string;
  /** For low-contrast text: a nearby opaque colour that passes against the same backdrop. */
  suggestedColor?: string;
  elementId?: string;
  elementIndex?: number;
  pointer?: string;
}

export interface SlideAuditPage {
  sceneId: string;
  order: number;
  title: string;
  findings: SlideAuditFinding[];
}

interface RGBA {
  r: number;
  g: number;
  b: number;
  a: number;
}

interface TextStyle {
  fontSize: number;
  bold: boolean;
  color?: string;
}

interface TextRun extends TextStyle {
  text: string;
}

interface TextParagraph {
  runs: TextRun[];
  fallbackFontSize: number;
}

interface TextTarget {
  element: PPTTextElement | PPTShapeElement;
  elementIndex: number;
  paragraphs: TextParagraph[];
  visibleText: string;
  dominantFontSize: number;
  padding: number;
  lineHeight: number;
  paragraphSpace: number;
  wordSpace: number;
  vertical: boolean;
  importedInsets: boolean;
}

function pointerFor(index: number): string {
  return `/content/canvas/elements/${index}`;
}

function attrValue(node: Extract<AST, { type: 'element' }>, key: string): string | undefined {
  return (
    node.attributes.find((attribute) => attribute.key.toLowerCase() === key)?.value ?? undefined
  );
}

function parseInlineStyle(value: string | undefined): Record<string, string> {
  const style: Record<string, string> = {};
  if (!value) return style;
  for (const declaration of value.split(';')) {
    const colon = declaration.indexOf(':');
    if (colon < 0) continue;
    const property = declaration.slice(0, colon).trim().toLowerCase();
    const raw = declaration.slice(colon + 1).trim();
    if (property && raw) style[property] = raw;
  }
  return style;
}

function parseFontSize(value: string | undefined, inherited: number): number | undefined {
  if (!value) return undefined;
  const match = /^\s*([0-9]*\.?[0-9]+)\s*(px|pt|em|rem)?/i.exec(value);
  if (!match) return undefined;
  const amount = Number(match[1]);
  if (!Number.isFinite(amount) || amount <= 0) return undefined;
  const unit = (match[2] ?? 'px').toLowerCase();
  if (unit === 'pt') return (amount * 4) / 3;
  if (unit === 'em' || unit === 'rem') return amount * inherited;
  return amount;
}

function isBoldWeight(value: string | undefined): boolean {
  if (!value) return false;
  if (/^(bold|bolder)$/i.test(value.trim())) return true;
  const numeric = Number(value);
  return Number.isFinite(numeric) && numeric >= 600;
}

const BLOCK_TAGS = new Set(['p', 'li', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'blockquote', 'pre']);
const SKIPPED_TAGS = new Set(['script', 'style', 'template', 'noscript', 'svg', 'math']);
const BOLD_TAGS = new Set(['strong', 'b']);

function normalizeText(value: string): string {
  return value.replace(/\s+/g, ' ');
}

function trimParagraph(paragraph: TextParagraph): TextParagraph {
  const runs = paragraph.runs.map((run) => ({ ...run }));
  while (runs.length && !runs[0].text.trim()) runs.shift();
  while (runs.length && !runs[runs.length - 1].text.trim()) runs.pop();
  if (runs.length) {
    runs[0].text = runs[0].text.replace(/^\s+/, '');
    runs[runs.length - 1].text = runs[runs.length - 1].text.replace(/\s+$/, '');
  }
  return { ...paragraph, runs };
}

/**
 * Turn stored prose HTML into paragraph runs carrying the inline size, weight
 * and colour a browser would inherit. This is a measurement aid, not a full
 * HTML/CSS engine: unsupported styling falls back to the element defaults.
 */
function collectParagraphs(
  html: string,
  defaultFontSize: number,
  defaultColor: string,
): TextParagraph[] {
  let ast: AST[];
  try {
    ast = toAST(html);
  } catch {
    ast = [{ type: 'text', content: html.replace(/<[^>]+>/g, ' ') }];
  }

  const paragraphs: TextParagraph[] = [];
  let current: TextRun[] = [];

  const appendText = (text: string, style: TextStyle) => {
    if (!text) return;
    if (!text.trim()) {
      const previous = current[current.length - 1];
      if (previous && !previous.text.endsWith(' ') && !previous.text.endsWith('\n')) {
        current.push({ ...style, text: ' ' });
      }
      return;
    }
    current.push({ ...style, text });
  };

  const flush = (fallbackFontSize: number, keepEmpty = false) => {
    if (!current.length && !keepEmpty) return;
    paragraphs.push(trimParagraph({ runs: current, fallbackFontSize }));
    current = [];
  };

  const walk = (nodes: AST[], inherited: TextStyle) => {
    for (const node of nodes) {
      if (node.type !== 'element') {
        if (node.type === 'text') appendText(normalizeText(node.content), inherited);
        continue;
      }
      if (SKIPPED_TAGS.has(node.tagName)) continue;

      const inline = parseInlineStyle(attrValue(node, 'style'));
      const style: TextStyle = {
        fontSize: parseFontSize(inline['font-size'], inherited.fontSize) ?? inherited.fontSize,
        bold: BOLD_TAGS.has(node.tagName) || isBoldWeight(inline['font-weight']) || inherited.bold,
        color: inline.color ?? inherited.color,
      };

      if (node.tagName === 'br') {
        appendText('\n', style);
        continue;
      }

      if (BLOCK_TAGS.has(node.tagName)) {
        flush(inherited.fontSize);
        const before = paragraphs.length;
        walk(node.children, style);
        if (current.length) flush(style.fontSize);
        else if (paragraphs.length === before) flush(style.fontSize, true);
        continue;
      }

      walk(node.children, style);
    }
  };

  walk(ast, { fontSize: defaultFontSize, bold: false, color: defaultColor });
  flush(defaultFontSize);
  return paragraphs.map(trimParagraph);
}

function visibleTextOf(paragraphs: readonly TextParagraph[]): string {
  return paragraphs
    .map((paragraph) => paragraph.runs.map((run) => run.text).join(''))
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function dominantFontSizeOf(paragraphs: readonly TextParagraph[], fallback: number): number {
  const counts = new Map<number, number>();
  for (const paragraph of paragraphs) {
    for (const run of paragraph.runs) {
      const visible = run.text.replace(/\s/g, '');
      if (!visible) continue;
      counts.set(run.fontSize, (counts.get(run.fontSize) ?? 0) + visible.length);
    }
  }
  let best = fallback;
  let bestCount = -1;
  for (const [size, count] of counts) {
    if (count > bestCount) {
      best = size;
      bestCount = count;
    }
  }
  return best;
}

function isWideCodePoint(codePoint: number): boolean {
  return (
    (codePoint >= 0x1100 && codePoint <= 0x115f) ||
    (codePoint >= 0x2e80 && codePoint <= 0xa4cf) ||
    (codePoint >= 0xac00 && codePoint <= 0xd7a3) ||
    (codePoint >= 0xf900 && codePoint <= 0xfaff) ||
    (codePoint >= 0xfe30 && codePoint <= 0xfe4f) ||
    (codePoint >= 0xff00 && codePoint <= 0xff60) ||
    (codePoint >= 0xffe0 && codePoint <= 0xffe6) ||
    (codePoint >= 0x1f300 && codePoint <= 0x1faff) ||
    (codePoint >= 0x20000 && codePoint <= 0x3fffd)
  );
}

/** Approximate advance width in CSS pixels. Deliberately generous for CJK. */
function glyphWidth(codePoint: number, fontSize: number): number {
  if (codePoint === 0x20 || codePoint === 0x09) return fontSize * 0.3;
  if (isWideCodePoint(codePoint)) return fontSize;
  if (codePoint >= 0x30 && codePoint <= 0x39) return fontSize * 0.56;
  if (codePoint >= 0x41 && codePoint <= 0x5a) return fontSize * 0.64;
  if (codePoint >= 0x61 && codePoint <= 0x7a) return fontSize * 0.52;
  if (codePoint < 0x80) return fontSize * 0.4;
  return fontSize * 0.66;
}

interface TextHeightEstimate {
  height: number;
  lines: number;
  maxFontSize: number;
}

function estimateTextHeight(target: TextTarget, usableWidth: number): TextHeightEstimate {
  let total = 0;
  let lines = 0;
  let maxFontSize = 0;
  let paragraphCount = 0;
  for (const paragraph of target.paragraphs) {
    const segments: Array<{ runs: TextRun[] }> = [];
    let segment: TextRun[] = [];
    for (const run of paragraph.runs) {
      const pieces = run.text.split('\n');
      pieces.forEach((piece, index) => {
        if (index > 0) {
          segments.push({ runs: segment });
          segment = [];
        }
        if (piece) segment.push({ ...run, text: piece });
      });
    }
    if (segment.length || !segments.length) segments.push({ runs: segment });

    for (const unit of segments) {
      let width = 0;
      let largest = 0;
      let characters = 0;
      for (const run of unit.runs) {
        for (const character of run.text) {
          width += glyphWidth(character.codePointAt(0) ?? 0, run.fontSize) + target.wordSpace;
          characters += 1;
        }
        largest = Math.max(largest, run.fontSize);
      }
      largest = largest || paragraph.fallbackFontSize;
      const wrapped = usableWidth > 0 ? Math.max(1, Math.ceil(width / usableWidth)) : 1;
      lines += wrapped;
      total += wrapped * largest * target.lineHeight;
      maxFontSize = Math.max(maxFontSize, largest);
      if (characters === 0) maxFontSize = Math.max(maxFontSize, largest);
    }
    paragraphCount += 1;
  }
  const spacing = target.paragraphSpace * Math.max(0, paragraphCount - 1);
  return {
    height: target.padding * 2 + total + spacing,
    lines,
    maxFontSize: maxFontSize || 16,
  };
}

function parseColor(value: string | undefined): RGBA | null {
  if (!value) return null;
  const text = value.trim().toLowerCase();
  if (!text || text === 'transparent') return null;

  const named: Record<string, RGBA> = {
    black: { r: 0, g: 0, b: 0, a: 1 },
    white: { r: 255, g: 255, b: 255, a: 1 },
  };
  if (named[text]) return named[text];

  if (text.startsWith('#')) {
    const hex = text.slice(1);
    if (hex.length === 3 || hex.length === 4) {
      const r = parseInt(hex[0] + hex[0], 16);
      const g = parseInt(hex[1] + hex[1], 16);
      const b = parseInt(hex[2] + hex[2], 16);
      const a = hex.length === 4 ? parseInt(hex[3] + hex[3], 16) / 255 : 1;
      if ([r, g, b].some((part) => Number.isNaN(part))) return null;
      return { r, g, b, a };
    }
    if (hex.length === 6 || hex.length === 8) {
      const r = parseInt(hex.slice(0, 2), 16);
      const g = parseInt(hex.slice(2, 4), 16);
      const b = parseInt(hex.slice(4, 6), 16);
      const a = hex.length === 8 ? parseInt(hex.slice(6, 8), 16) / 255 : 1;
      if ([r, g, b].some((part) => Number.isNaN(part))) return null;
      return { r, g, b, a };
    }
    return null;
  }

  const match = /^rgba?\((.+)\)$/.exec(text);
  if (!match) return null;
  const parts = match[1]
    .replace(/\s*\/\s*/, ',')
    .split(/[,\s]+/)
    .filter(Boolean);
  if (parts.length < 3) return null;
  const channel = (raw: string): number | null => {
    if (raw.endsWith('%')) {
      const value = Number(raw.slice(0, -1));
      return Number.isFinite(value) ? Math.round((value / 100) * 255) : null;
    }
    const value = Number(raw);
    return Number.isFinite(value) ? Math.max(0, Math.min(255, value)) : null;
  };
  const r = channel(parts[0]);
  const g = channel(parts[1]);
  const b = channel(parts[2]);
  if (r === null || g === null || b === null) return null;
  let a = 1;
  if (parts[3] !== undefined) {
    const raw = parts[3];
    const value = raw.endsWith('%') ? Number(raw.slice(0, -1)) / 100 : Number(raw);
    if (!Number.isFinite(value)) return null;
    a = Math.max(0, Math.min(1, value));
  }
  return { r, g, b, a };
}

function composite(foreground: RGBA, background: RGBA): RGBA {
  const mix = (front: number, back: number) => front * foreground.a + back * (1 - foreground.a);
  return {
    r: mix(foreground.r, background.r),
    g: mix(foreground.g, background.g),
    b: mix(foreground.b, background.b),
    a: 1,
  };
}

function relativeLuminance(color: RGBA): number {
  const channel = (value: number) => {
    const normalized = value / 255;
    return normalized <= 0.03928 ? normalized / 12.92 : ((normalized + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(color.r) + 0.7152 * channel(color.g) + 0.0722 * channel(color.b);
}

function contrastRatio(foreground: RGBA, background: RGBA): number {
  const first = relativeLuminance(foreground);
  const second = relativeLuminance(background);
  const lighter = Math.max(first, second);
  const darker = Math.min(first, second);
  return (lighter + 0.05) / (darker + 0.05);
}

function formatRatio(ratio: number): string {
  return `${ratio.toFixed(2)}:1`;
}

function hexOf(color: RGBA): string {
  const channel = (value: number) =>
    Math.max(0, Math.min(255, Math.round(value)))
      .toString(16)
      .padStart(2, '0')
      .toUpperCase();
  return `#${channel(color.r)}${channel(color.g)}${channel(color.b)}`;
}

/**
 * Find the nearest point on the line from the current text colour toward
 * black or white that clears `need` against the backdrop. This is a suggestion,
 * not an automatic rewrite: the agent still patches the renderer-owned field
 * and confirms the result on the rendered page.
 */
function readableColor(
  foreground: RGBA,
  backdrop: RGBA,
  need: number,
): { hex: string; ratio: number } | undefined {
  let best: { hex: string; ratio: number; distance: number } | undefined;
  for (const target of [0, 255]) {
    for (let step = 1; step <= 40; step += 1) {
      const amount = step / 40;
      const candidate: RGBA = {
        r: Math.round(foreground.r + (target - foreground.r) * amount),
        g: Math.round(foreground.g + (target - foreground.g) * amount),
        b: Math.round(foreground.b + (target - foreground.b) * amount),
        a: 1,
      };
      const ratio = contrastRatio(candidate, backdrop);
      if (ratio >= need + 0.05) {
        if (!best || amount < best.distance) {
          best = { hex: hexOf(candidate), ratio, distance: amount };
        }
        break;
      }
    }
  }
  return best ? { hex: best.hex, ratio: best.ratio } : undefined;
}

function isOpaqueColor(color: RGBA | null): color is RGBA {
  return color !== null && color.a >= 0.98;
}

function boxOf(element: Exclude<PPTElement, { type: 'line' }>) {
  return {
    left: element.left,
    top: element.top,
    right: element.left + element.width,
    bottom: element.top + element.height,
  };
}

function rotatedBoxOf(element: Exclude<PPTElement, { type: 'line' }>) {
  if (!element.rotate) return boxOf(element);
  const radians = (element.rotate * Math.PI) / 180;
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  const cx = element.left + element.width / 2;
  const cy = element.top + element.height / 2;
  const corners = [
    [-element.width / 2, -element.height / 2],
    [element.width / 2, -element.height / 2],
    [element.width / 2, element.height / 2],
    [-element.width / 2, element.height / 2],
  ].map(([x, y]) => ({ x: cx + x * cos - y * sin, y: cy + x * sin + y * cos }));
  return {
    left: Math.min(...corners.map((corner) => corner.x)),
    top: Math.min(...corners.map((corner) => corner.y)),
    right: Math.max(...corners.map((corner) => corner.x)),
    bottom: Math.max(...corners.map((corner) => corner.y)),
  };
}

function hasImportedInsets(content: string): boolean {
  return (
    /^\s*<div\b[^>]*\sdata-pptx-text-insets\s*=\s*(["'])true\1/i.test(content) ||
    /^\s*<div\b[^>]*\sstyle\s*=\s*["'][^"']*\bpadding\s*:/i.test(content)
  );
}

function textTargets(elements: readonly PPTElement[]): TextTarget[] {
  const targets: TextTarget[] = [];
  elements.forEach((element, elementIndex) => {
    if (element.type === 'text') {
      const paragraphs = collectParagraphs(element.content, 16, element.defaultColor || '#333333');
      const visibleText = visibleTextOf(paragraphs);
      targets.push({
        element,
        elementIndex,
        paragraphs,
        visibleText,
        dominantFontSize: dominantFontSizeOf(paragraphs, 16),
        padding: TEXT_PADDING,
        lineHeight: element.lineHeight ?? 1.5,
        paragraphSpace: element.paragraphSpace ?? 0,
        wordSpace: element.wordSpace ?? 0,
        vertical: element.vertical === true,
        importedInsets: hasImportedInsets(element.content),
      });
      return;
    }
    if (element.type === 'shape' && element.text?.content) {
      const paragraphs = collectParagraphs(
        element.text.content,
        16,
        element.text.defaultColor || '#333333',
      );
      const visibleText = visibleTextOf(paragraphs);
      if (!visibleText) return;
      targets.push({
        element,
        elementIndex,
        paragraphs,
        visibleText,
        dominantFontSize: dominantFontSizeOf(paragraphs, 16),
        padding: TEXT_PADDING,
        lineHeight: element.text.lineHeight ?? 1.625,
        paragraphSpace: element.text.paragraphSpace ?? 5,
        wordSpace: element.text.wordSpace ?? 0,
        vertical: false,
        importedInsets: hasImportedInsets(element.text.content),
      });
    }
  });
  return targets;
}

function canvasBackground(scene: Scene): RGBA | null | undefined {
  if (scene.content.type !== 'slide') return undefined;
  const background = scene.content.canvas.background;
  if (!background) return { r: 255, g: 255, b: 255, a: 1 };
  if (background.type !== 'solid') return undefined;
  if (!background.color) return undefined;
  return parseColor(background.color);
}

/**
 * The background behind text when it is a single solid colour we can know
 * without a browser. `undefined` means "depends on paint / image / gradient —
 * skip contrast" so the preflight does not produce a false accusation.
 */
function effectiveBackdrop(scene: Scene, target: TextTarget): RGBA | null | undefined {
  const canvas = scene.content.type === 'slide' ? scene.content.canvas : undefined;
  const { element, elementIndex } = target;
  if (!canvas) return undefined;
  if (element.type === 'text') {
    if (element.opacity !== undefined && element.opacity < 0.99) return undefined;
    if (element.fill) {
      const fill = parseColor(element.fill);
      return isOpaqueColor(fill) ? fill : undefined;
    }
    const box = boxOf(element);
    for (let index = elementIndex - 1; index >= 0; index -= 1) {
      const candidate = canvas.elements[index];
      if (candidate.type !== 'shape') continue;
      if (candidate.gradient || candidate.pattern) continue;
      if (candidate.opacity !== undefined && candidate.opacity < 0.99) continue;
      const shapeBox = boxOf(candidate);
      const contains =
        shapeBox.left <= box.left + 0.5 &&
        shapeBox.top <= box.top + 0.5 &&
        shapeBox.right >= box.right - 0.5 &&
        shapeBox.bottom >= box.bottom - 0.5;
      if (!contains) continue;
      const fill = parseColor(candidate.fill);
      return isOpaqueColor(fill) ? fill : undefined;
    }
    return canvasBackground(scene);
  }
  if (element.type === 'shape') {
    if (element.opacity !== undefined && element.opacity < 0.99) return undefined;
    if (element.gradient || element.pattern) return undefined;
    const fill = parseColor(element.fill);
    return isOpaqueColor(fill) ? fill : undefined;
  }
  return undefined;
}

function intersectionArea(
  a: { left: number; top: number; right: number; bottom: number },
  b: { left: number; top: number; right: number; bottom: number },
): { area: number; width: number; height: number } {
  const width = Math.min(a.right, b.right) - Math.max(a.left, b.left);
  const height = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
  if (width <= 0 || height <= 0) return { area: 0, width: 0, height: 0 };
  return { area: width * height, width, height };
}

function shortText(value: string, length = 28): string {
  return value.length > length ? `${value.slice(0, length - 1)}…` : value;
}

/**
 * Audit one slide scene. Non-slide scenes return an empty list.
 */
export function auditSlideLayout(scene: Scene): SlideAuditFinding[] {
  if (scene.content.type !== 'slide') return [];
  const { canvas } = scene.content;
  const elements = canvas.elements;
  const targets = textTargets(elements);
  const findings: SlideAuditFinding[] = [];

  for (const target of targets) {
    const { element, elementIndex } = target;
    const id = element.id;
    const pointer = pointerFor(elementIndex);
    const label = target.visibleText ? `"${shortText(target.visibleText)}"` : id;
    const base = { elementId: id, elementIndex, pointer };

    const bounds = rotatedBoxOf(element);
    const clipped =
      bounds.left < -0.5 ||
      bounds.top < -0.5 ||
      bounds.right > CANVAS_WIDTH + 0.5 ||
      bounds.bottom > CANVAS_HEIGHT + 0.5;
    if (clipped) {
      findings.push({
        ...base,
        code: 'text-clipped',
        severity: 'error',
        message: `Text ${label} extends past the ${CANVAS_WIDTH}×${CANVAS_HEIGHT} canvas and is clipped on the slide.`,
        suggestion:
          'Move or resize the text box back inside the canvas; then read the source and patch the position or size.',
      });
    } else {
      const marginOverflow = {
        left: SAFE_MARGIN - bounds.left,
        top: SAFE_MARGIN - bounds.top,
        right: bounds.right - (CANVAS_WIDTH - SAFE_MARGIN),
        bottom: bounds.bottom - (CANVAS_HEIGHT - SAFE_MARGIN),
      };
      const worst = Math.max(...Object.values(marginOverflow));
      if (worst > 0.5) {
        findings.push({
          ...base,
          code: 'text-outside-safe-area',
          severity: 'warning',
          message: `Text ${label} crosses the ${SAFE_MARGIN}px safe area by ${Math.ceil(worst)}px.`,
          suggestion:
            'Recompute the position so the text stays within the 50px safe area, then check the rendered page for projection readability.',
        });
      }
    }

    if (!target.importedInsets && !target.vertical) {
      const usableWidth = element.width - target.padding * 2;
      const estimate = estimateTextHeight(target, usableWidth);
      const tolerance = Math.max(3, element.height * 0.06);
      if (estimate.height > element.height + tolerance) {
        findings.push({
          ...base,
          code: 'text-overflow-likely',
          severity: 'warning',
          message: `Text ${label} likely overflows its ${Math.round(element.height)}px box: about ${Math.ceil(estimate.height)}px needed for ${estimate.lines} line(s) at ${Math.round(estimate.maxFontSize)}px. Text boxes do not clip, so the overflow can collide with what follows.`,
          suggestion:
            'Shorten the copy first; if it must stay, grow the box to the next height in the type table (or widen it without crossing the safe area), then render_scene_preview to confirm.',
        });
      }
    }

    if (target.visibleText.length >= 6 && target.dominantFontSize < 14) {
      findings.push({
        ...base,
        code: 'text-too-small',
        severity: 'warning',
        message: `Text ${label} is mostly ${Math.round(target.dominantFontSize)}px; that is below the 14px caption minimum for a projected slide.`,
        suggestion:
          'Prefer shorter copy and a larger type size from the deck scale. Do not make essential content unreadable to fit it.',
      });
    }

    const backdrop = effectiveBackdrop(scene, target);
    if (backdrop && backdrop.a >= 0.98) {
      let worst:
        | {
            ratio: number;
            need: number;
            color: string;
            size: number;
            bold: boolean;
            foreground: RGBA;
          }
        | undefined;
      for (const paragraph of target.paragraphs) {
        for (const run of paragraph.runs) {
          if (!run.text.trim()) continue;
          const raw = parseColor(run.color);
          if (!raw) continue;
          const foreground = raw.a < 0.99 ? composite(raw, backdrop) : raw;
          const ratio = contrastRatio(foreground, backdrop);
          const large = run.fontSize >= 24 || (run.bold && run.fontSize >= 18.5);
          const need = large ? 3 : 4.5;
          if (ratio + 0.02 < need && (!worst || ratio < worst.ratio)) {
            worst = {
              ratio,
              need,
              color: run.color ?? '',
              size: run.fontSize,
              bold: run.bold,
              foreground,
            };
          }
        }
      }
      if (worst) {
        const readable = readableColor(worst.foreground, backdrop, worst.need);
        findings.push({
          ...base,
          code: 'text-low-contrast',
          severity: 'warning',
          message: `Text ${label} has low contrast: ${worst.color} on its solid backdrop is about ${formatRatio(worst.ratio)}, below ${worst.need}:1 for ${Math.round(worst.size)}px${worst.bold ? ' bold' : ''} text.`,
          suggestion: readable
            ? `Try text colour ${readable.hex} on the same backdrop (about ${formatRatio(readable.ratio)}), or change the pair together while keeping the deck palette.`
            : 'Change the text or its solid backdrop as a pair (aim for 4.5:1 on body text, 3:1 on large titles), keeping the deck palette.',
          ...(readable ? { suggestedColor: readable.hex } : {}),
        });
      }
    }
  }

  for (let first = 0; first < targets.length; first += 1) {
    for (let second = first + 1; second < targets.length; second += 1) {
      const a = targets[first];
      const b = targets[second];
      if (!a.visibleText || !b.visibleText) continue;
      if (a.element.rotate || b.element.rotate) continue;
      const aBox = boxOf(a.element);
      const bBox = boxOf(b.element);
      const overlap = intersectionArea(aBox, bBox);
      if (overlap.width < 6 || overlap.height < 4) continue;
      const smaller = Math.min(
        (aBox.right - aBox.left) * (aBox.bottom - aBox.top),
        (bBox.right - bBox.left) * (bBox.bottom - bBox.top),
      );
      if (smaller <= 0 || overlap.area / smaller < 0.2) continue;
      findings.push({
        code: 'text-overlap',
        severity: 'warning',
        message: `Two text boxes overlap: "${shortText(a.visibleText, 20)}" (${a.element.id}) and "${shortText(b.visibleText, 20)}" (${b.element.id}) share about ${Math.round((overlap.area / smaller) * 100)}% of the smaller box.`,
        suggestion:
          'If this is not a deliberate layered type treatment, move one box or reduce its text so they no longer cover each other, then inspect the render.',
        elementId: a.element.id,
        elementIndex: a.elementIndex,
        pointer: pointerFor(a.elementIndex),
      });
    }
  }

  // Keep the most actionable findings first. The caller bounds the report.
  const rank: Record<SlideAuditCode, number> = {
    'text-clipped': 0,
    'text-overflow-likely': 1,
    'text-overlap': 2,
    'text-low-contrast': 3,
    'text-outside-safe-area': 4,
    'text-too-small': 5,
  };
  findings.sort((a, b) => {
    if (a.severity !== b.severity) return a.severity === 'error' ? -1 : 1;
    const rankDiff = rank[a.code] - rank[b.code];
    if (rankDiff !== 0) return rankDiff;
    return (a.elementIndex ?? 0) - (b.elementIndex ?? 0);
  });
  return findings;
}

export interface SlideAuditSummary {
  pages: SlideAuditPage[];
  errors: number;
  warnings: number;
  truncated: number;
}

export function auditSlides(scenes: readonly Scene[]): SlideAuditSummary {
  const pages: SlideAuditPage[] = [];
  let errors = 0;
  let warnings = 0;
  let truncated = 0;
  for (const scene of [...scenes].sort((a, b) => a.order - b.order)) {
    if (scene.content.type !== 'slide') continue;
    const all = auditSlideLayout(scene);
    const findings = all.slice(0, MAX_FINDINGS_PER_PAGE);
    truncated += Math.max(0, all.length - findings.length);
    errors += findings.filter((finding) => finding.severity === 'error').length;
    warnings += findings.filter((finding) => finding.severity === 'warning').length;
    pages.push({ sceneId: scene.id, order: scene.order, title: scene.title, findings });
  }
  return { pages, errors, warnings, truncated };
}

export function formatSlideAuditReport(summary: SlideAuditSummary): string {
  const total = summary.errors + summary.warnings;
  if (!summary.pages.length) return 'No slide pages to audit in this stage.';
  const header = `Slide layout preflight: ${summary.pages.length} slide(s), ${summary.errors} error(s), ${summary.warnings} warning(s).`;
  if (!total) {
    return `${header} No mechanical issues detected. This heuristic preflight does not replace a rendered visual check.`;
  }
  const lines = [
    header,
    'Heuristic estimate only — confirm visual issues on the rendered page before repairing.',
  ];
  for (const page of summary.pages) {
    if (!page.findings.length) continue;
    lines.push(`Page ${page.order} "${page.title}" (${page.sceneId}):`);
    for (const finding of page.findings) {
      const where = finding.elementId
        ? ` [${finding.elementId}${finding.pointer ? ` @ ${finding.pointer}` : ''}]`
        : '';
      lines.push(
        `- ${finding.severity.toUpperCase()} ${finding.code}${where}: ${finding.message} Fix: ${finding.suggestion}`,
      );
    }
  }
  if (summary.truncated > 0) {
    lines.push(
      `${summary.truncated} additional finding(s) were omitted; fix the listed ones and audit again.`,
    );
  }
  lines.push(
    'After the fixes, call audit_slide_layout again and inspect the page with render_scene_preview when it is available.',
  );
  return lines.join('\n');
}

const AuditParams = Type.Object({
  stageId: Type.String({ description: COURSE_STAGE_ID_DESCRIPTION }),
  sceneId: Type.Optional(
    Type.String({
      description:
        'Optional: one slide by scene id, 1-based page order, or /scenes/<selector>. Omit to audit every slide in the stage.',
    }),
  ),
});

export interface SlideAuditToolDeps {
  store: CourseStore;
}

/**
 * Tool wrapper. The runner wraps this with the owner probe and sequential
 * scheduler like the rest of the course toolset; reading the document is
 * enough, nothing here writes.
 */
export function buildSlideAuditTools(deps: SlideAuditToolDeps): AgentTool<never, never>[] {
  const tool: AgentTool<typeof AuditParams> = {
    name: SLIDE_AUDIT_TOOL_NAME,
    label: 'Audit slide layout',
    description:
      'Cheap deterministic preflight for slide layout. Checks text clipped by the canvas or crossing the 50px safe area, text likely to overflow its box, text below 14px, low contrast against a known solid backdrop, and overlapping text boxes. Call after generating or editing slides, or omit sceneId to audit the whole deck. Findings are leads, not a substitute for the rendered visual check; an empty result does not prove the page looks good.',
    parameters: AuditParams,
    async execute(_callId, params) {
      const doc = await deps.store.loadDocument(params.stageId);
      if (!doc) {
        return {
          content: [
            { type: 'text' as const, text: 'No course document yet. Call create_stage first.' },
          ],
          details: { error: 'no-document' },
          isError: true,
        };
      }
      const slides = doc.scenes.filter((scene) => scene.content.type === 'slide');
      if (!slides.length) {
        return {
          content: [{ type: 'text' as const, text: 'This stage has no slide pages to audit.' }],
          details: { pages: 0, errors: 0, warnings: 0 },
        };
      }
      let selected = slides;
      if (params.sceneId) {
        const scene = resolvePreviewScene(doc.scenes, params.sceneId);
        if (!scene) {
          return {
            content: [
              { type: 'text' as const, text: `No page matches ${JSON.stringify(params.sceneId)}.` },
            ],
            details: { error: 'scene-not-found', sceneId: params.sceneId },
            isError: true,
          };
        }
        if (scene.content.type !== 'slide') {
          return {
            content: [
              {
                type: 'text' as const,
                text: `Page ${scene.order} "${scene.title}" is not a slide; audit_slide_layout only checks slide pages.`,
              },
            ],
            details: {
              error: 'not-a-slide',
              sceneId: scene.id,
              order: scene.order,
              type: scene.type,
            },
            isError: true,
          };
        }
        selected = [scene];
      }
      const summary = auditSlides(selected);
      return {
        content: [{ type: 'text' as const, text: formatSlideAuditReport(summary) }],
        details: {
          errors: summary.errors,
          warnings: summary.warnings,
          truncated: summary.truncated,
          pages: summary.pages.map((page) => ({
            sceneId: page.sceneId,
            order: page.order,
            title: page.title,
            findings: page.findings,
          })),
        },
      };
    },
  };
  return [tool as unknown as AgentTool<never, never>];
}

/** Findings-only text for the generate_scene receipt (bounded). */
export function slideLayoutPreflightNote(scene: Scene): string | undefined {
  if (scene.content.type !== 'slide') return undefined;
  const findings = auditSlideLayout(scene);
  if (!findings.length) return undefined;
  const top = findings.slice(0, 3);
  const count = findings.length;
  return ` Layout preflight: ${count} probable issue(s) — ${top
    .map(
      (finding) =>
        `${finding.severity} ${finding.code}${finding.elementId ? ` [${finding.elementId}]` : ''}: ${finding.message}`,
    )
    .join(
      ' ',
    )}${count > top.length ? ` (+${count - top.length} more; run audit_slide_layout.)` : ''} Fix confirmed issues with patch_stage, then re-audit.`;
}
