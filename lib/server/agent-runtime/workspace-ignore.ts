/**
 * Lightweight .gitignore support for workspace search and glob walks.
 *
 * Only the rules that matter to a read-only traversal are implemented: nested
 * .gitignore files, basename and anchored patterns, directory-only patterns,
 * "**" segments and negated rules. The walk skips ignored directories, so a
 * negated file below an ignored directory is not re-included (matching Git).
 */
import { promises as fs } from 'node:fs';
import path from 'node:path';

export interface GitignoreRule {
  negated: boolean;
  directoryOnly: boolean;
  regex: RegExp;
}

export interface WorkspaceIgnoreLayer {
  /** POSIX path of the directory holding the .gitignore, relative to the root ('' for root). */
  base: string;
  rules: readonly GitignoreRule[];
}

function escapeRegexChar(ch: string): string {
  return /[\\^$.*+?()[\]{}|]/.test(ch) ? '\\' + ch : ch;
}

function trimTrailingSpaces(line: string): string {
  let end = line.length;
  while (end > 0 && line[end - 1] === ' ') {
    // An odd number of backslashes escapes the trailing space.
    let slashes = 0;
    for (let i = end - 2; i >= 0 && line[i] === '\\'; i -= 1) slashes += 1;
    if (slashes % 2 === 1) break;
    end -= 1;
  }
  return line.slice(0, end);
}

function patternFragment(pattern: string): string {
  let out = '';
  for (let i = 0; i < pattern.length; i += 1) {
    const ch = pattern[i]!;
    if (ch === '*') {
      if (pattern[i + 1] === '*') {
        let end = i + 2;
        while (pattern[end] === '*') end += 1;
        const prevSlash = i === 0 || pattern[i - 1] === '/';
        const nextSlash = pattern[end] === '/';
        if (prevSlash && nextSlash) {
          out += '(?:.*/)?';
          i = end; // skip the slash too; the loop increment lands on the next char
        } else {
          out += '.*';
          i = end - 1;
        }
      } else {
        out += '[^/]*';
      }
      continue;
    }
    if (ch === '?') {
      out += '[^/]';
      continue;
    }
    if (ch === '[') {
      let end = i + 1;
      if (pattern[end] === '!' || pattern[end] === '^') end += 1;
      if (pattern[end] === ']') end += 1;
      while (end < pattern.length && pattern[end] !== ']') end += 1;
      if (end < pattern.length) {
        let body = pattern.slice(i + 1, end);
        if (body.startsWith('!')) body = '^' + body.slice(1);
        out += '[' + body.replace(/\\/g, '\\\\') + ']';
        i = end;
        continue;
      }
      out += '\\[';
      continue;
    }
    if (ch === '\\' && i + 1 < pattern.length) {
      i += 1;
      out += escapeRegexChar(pattern[i]!);
      continue;
    }
    out += escapeRegexChar(ch);
  }
  return out;
}

function parseLine(rawLine: string): GitignoreRule | null {
  let line = trimTrailingSpaces(rawLine);
  if (!line || line.startsWith('#')) return null;
  if (line.startsWith('\\#') || line.startsWith('\\!')) line = line.slice(1);
  let negated = false;
  if (line.startsWith('!')) {
    negated = true;
    line = line.slice(1);
  }
  let directoryOnly = false;
  if (line.endsWith('/')) {
    directoryOnly = true;
    line = line.replace(/\/+$/, '');
  }
  let anchored = false;
  if (line.startsWith('/')) {
    anchored = true;
    line = line.slice(1);
  }
  if (!line) return null;
  const hasSlash = line.includes('/');
  const body = patternFragment(line);
  const source = anchored || hasSlash ? '^' + body + '$' : '(?:^|.*/)' + body + '$';
  try {
    return { negated, directoryOnly, regex: new RegExp(source) };
  } catch {
    return null;
  }
}

export function parseGitignore(content: string): GitignoreRule[] {
  const rules: GitignoreRule[] = [];
  for (const line of content.split(/\r?\n/)) {
    const rule = parseLine(line);
    if (rule) rules.push(rule);
  }
  return rules;
}

export function isWorkspacePathIgnored(
  layers: readonly WorkspaceIgnoreLayer[],
  relPath: string,
  isDirectory: boolean,
): boolean {
  const normalized = relPath.split(path.sep).join('/').replace(/^\.\//, '').replace(/^\/+/, '');
  let ignored = false;
  for (const layer of layers) {
    let relative = normalized;
    if (layer.base) {
      if (!normalized.startsWith(layer.base + '/')) continue;
      relative = normalized.slice(layer.base.length + 1);
    }
    for (const rule of layer.rules) {
      if (rule.directoryOnly && !isDirectory) continue;
      if (rule.regex.test(relative)) ignored = !rule.negated;
    }
  }
  return ignored;
}

export async function loadDirectoryIgnoreLayer(
  root: string,
  dir: string,
): Promise<WorkspaceIgnoreLayer | null> {
  let content: string;
  try {
    content = await fs.readFile(path.join(dir, '.gitignore'), 'utf8');
  } catch {
    return null;
  }
  const rules = parseGitignore(content);
  if (rules.length === 0) return null;
  const rel = path.relative(root, dir).split(path.sep).join('/');
  return { base: rel === '.' ? '' : rel, rules };
}

/** Layers from the workspace root down through startDir (inclusive). */
export async function loadWorkspaceIgnoreLayers(
  root: string,
  startDir: string,
): Promise<WorkspaceIgnoreLayer[]> {
  const resolvedRoot = path.resolve(root);
  const resolvedStart = path.resolve(startDir);
  const rel = path.relative(resolvedRoot, resolvedStart);
  if (rel.startsWith('..') || path.isAbsolute(rel)) return [];
  const segments = rel ? rel.split(path.sep) : [];
  const layers: WorkspaceIgnoreLayer[] = [];
  let current = resolvedRoot;
  const visit = async (dir: string) => {
    const layer = await loadDirectoryIgnoreLayer(resolvedRoot, dir);
    if (layer) layers.push(layer);
  };
  await visit(current);
  for (const segment of segments) {
    current = path.join(current, segment);
    await visit(current);
  }
  return layers;
}
