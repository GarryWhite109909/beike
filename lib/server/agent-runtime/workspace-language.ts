/** TypeScript/JavaScript semantic navigation, diagnostics and safe code edits for a local coding workspace. */
import { promises as fs, readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import { Type, type Static } from 'typebox';
import type { AgentTool } from '@earendil-works/pi-agent-core';
import { defineToolContract } from '@/lib/agent/runtime/tool-contract';
import { isSensitivePath, resolveWorkspacePath } from './workspace-fs';

const SOURCE_EXTENSIONS = new Set(['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs']);
const SKIP_DIRS = new Set(['node_modules', '.git', '.next', 'dist', 'build', 'out']);
const MAX_FILES = 800;

const SymbolParams = Type.Object({
  query: Type.String({ minLength: 1, maxLength: 200 }),
  maxResults: Type.Optional(Type.Integer({ minimum: 1, maximum: 100 })),
});
const PositionParams = Type.Object({
  path: Type.String({ description: 'Workspace relative TypeScript or JavaScript file.' }),
  line: Type.Integer({ minimum: 1 }),
  column: Type.Integer({ minimum: 1 }),
  maxResults: Type.Optional(Type.Integer({ minimum: 1, maximum: 50 })),
});
const DiagnosticsParams = Type.Object({
  path: Type.String({ description: 'Workspace relative TypeScript or JavaScript file.' }),
  maxDiagnostics: Type.Optional(Type.Integer({ minimum: 1, maximum: 200 })),
});
const ActionsParams = Type.Object({
  path: Type.String({ description: 'Workspace relative TypeScript or JavaScript file.' }),
  line: Type.Integer({ minimum: 1 }),
  column: Type.Integer({ minimum: 1 }),
  maxActions: Type.Optional(Type.Integer({ minimum: 1, maximum: 50 })),
});
const ApplyFixParams = Type.Object({
  path: Type.String({ description: 'Workspace relative TypeScript or JavaScript file.' }),
  line: Type.Integer({ minimum: 1 }),
  column: Type.Integer({ minimum: 1 }),
  fixIndex: Type.Optional(
    Type.Integer({ minimum: 0, maximum: 49, description: 'Index from code_actions. Default 0.' }),
  ),
});
const RenameParams = Type.Object({
  path: Type.String({ description: 'Workspace relative TypeScript or JavaScript file.' }),
  line: Type.Integer({ minimum: 1 }),
  column: Type.Integer({ minimum: 1 }),
  newName: Type.String({ minLength: 1, maxLength: 120 }),
  apply: Type.Optional(
    Type.Boolean({
      description:
        'Apply the rename to workspace files. Default false returns the proposed edits only.',
    }),
  ),
  maxFiles: Type.Optional(Type.Integer({ minimum: 1, maximum: 200 })),
});

interface SourceFile {
  fileName: string;
  text: string;
  version: string;
}

interface LanguageContext {
  ts: typeof import('typescript');
  files: SourceFile[];
  byName: Map<string, SourceFile>;
  service: import('typescript').LanguageService;
}

async function collectSourceFiles(root: string): Promise<SourceFile[]> {
  const files: SourceFile[] = [];
  const stack = [root];
  while (stack.length && files.length < MAX_FILES) {
    const dir = stack.pop()!;
    const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      if (files.length >= MAX_FILES) break;
      const full = path.join(dir, entry.name);
      if (isSensitivePath(root, full)) continue;
      if (entry.isDirectory()) {
        if (!SKIP_DIRS.has(entry.name)) stack.push(full);
        continue;
      }
      if (!entry.isFile() || !SOURCE_EXTENSIONS.has(path.extname(entry.name).toLowerCase()))
        continue;
      const stat = await fs.stat(full).catch(() => null);
      if (!stat || stat.size > 2_000_000) continue;
      const text = await fs.readFile(full, 'utf8').catch(() => undefined);
      if (text === undefined) continue;
      files.push({ fileName: full, text, version: stat.mtimeMs + ':' + stat.size });
    }
  }
  return files;
}

async function createLanguageService(root: string): Promise<LanguageContext> {
  let ts: typeof import('typescript');
  try {
    ts = await import('typescript');
  } catch (error) {
    const app = process.env.BEIKE_DESKTOP_TOOLS?.trim();
    if (!app) throw error;
    const bundled = path.join(
      app,
      'node-libs',
      'node_modules',
      'typescript',
      'lib',
      'typescript.js',
    );
    ts = await import(pathToFileURL(bundled).href);
  }
  const files = await collectSourceFiles(root);
  // TypeScript canonicalizes Windows paths to forward slashes when it calls
  // the host. Keep the map keyed by the platform's resolved spelling so
  // semantic results work on both Windows and POSIX.
  const byName = new Map(files.map((file) => [path.resolve(file.fileName), file]));
  const inside = (fileName: string): boolean => {
    const resolved = path.resolve(fileName);
    const rootPrefix = root.endsWith(path.sep) ? root : root + path.sep;
    return (
      resolved === root || (resolved.startsWith(rootPrefix) && !isSensitivePath(root, resolved))
    );
  };
  const options = {
    allowJs: true,
    checkJs: false,
    jsx: ts.JsxEmit.ReactJSX,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.NodeJs,
    target: ts.ScriptTarget.ES2022,
    allowSyntheticDefaultImports: true,
    skipLibCheck: true,
  };
  const host: import('typescript').LanguageServiceHost = {
    getCompilationSettings: () => options,
    getScriptFileNames: () => files.map((file) => file.fileName),
    getScriptVersion: (fileName) => byName.get(path.resolve(fileName))?.version ?? '0',
    getScriptSnapshot: (fileName) => {
      if (!inside(fileName)) return undefined;
      const file = byName.get(path.resolve(fileName));
      if (file) return ts.ScriptSnapshot.fromString(file.text);
      try {
        return ts.ScriptSnapshot.fromString(readFileSync(fileName, 'utf8'));
      } catch {
        return undefined;
      }
    },
    getCurrentDirectory: () => root,
    getDefaultLibFileName: (options) => ts.getDefaultLibFilePath(options),
    fileExists: (fileName) => inside(fileName) && ts.sys.fileExists(fileName),
    readFile: (fileName) => (inside(fileName) ? ts.sys.readFile(fileName) : undefined),
    readDirectory: (directory, extensions, excludes, includes, depth) =>
      inside(directory)
        ? ts.sys.readDirectory(directory, extensions, excludes, includes, depth)
        : [],
    getNewLine: () => '\n',
  };
  return { ts, files, byName, service: ts.createLanguageService(host) };
}

function relative(root: string, fileName: string): string {
  return (path.relative(root, fileName) || '.').split(path.sep).join('/');
}

function expectSourceFile(root: string, input: string): string {
  const target = resolveWorkspacePath(root, input);
  if (!SOURCE_EXTENSIONS.has(path.extname(target).toLowerCase()))
    throw new Error('Use a TypeScript or JavaScript file.');
  return target;
}

function spanInfo(
  root: string,
  ts: typeof import('typescript'),
  files: Map<string, SourceFile>,
  item: { fileName?: string; textSpan?: { start: number; length: number } },
) {
  if (!item.fileName || !item.textSpan) return null;
  const file = files.get(path.resolve(item.fileName));
  if (!file) return null;
  const source = ts.createSourceFile(item.fileName, file.text, ts.ScriptTarget.Latest, true);
  const start = source.getLineAndCharacterOfPosition(item.textSpan.start);
  const end = source.getLineAndCharacterOfPosition(item.textSpan.start + item.textSpan.length);
  return {
    path: relative(root, item.fileName),
    start: { line: start.line + 1, column: start.character + 1 },
    end: { line: end.line + 1, column: end.character + 1 },
    text: file.text.slice(item.textSpan.start, item.textSpan.start + item.textSpan.length),
  };
}

interface MappedDiagnostic {
  path: string;
  severity: 'error' | 'warning' | 'suggestion' | 'message';
  code: number;
  message: string;
  start: { line: number; column: number };
  end: { line: number; column: number };
  rawStart: number;
  rawLength: number;
}

function flattenMessage(messageText: string | import('typescript').DiagnosticMessageChain): string {
  if (typeof messageText === 'string') return messageText;
  const next = (messageText.next ?? []).map((item) => flattenMessage(item));
  return [messageText.messageText, ...next].join(' ');
}

function severityOf(
  ts: typeof import('typescript'),
  category: import('typescript').DiagnosticCategory,
): MappedDiagnostic['severity'] {
  if (category === ts.DiagnosticCategory.Error) return 'error';
  if (category === ts.DiagnosticCategory.Warning) return 'warning';
  if (category === ts.DiagnosticCategory.Suggestion) return 'suggestion';
  return 'message';
}

function collectDiagnostics(
  ctx: LanguageContext,
  root: string,
  target: string,
): { raw: import('typescript').Diagnostic[]; mapped: MappedDiagnostic[] } {
  const { ts, service, byName } = ctx;
  const file = byName.get(path.resolve(target));
  if (!file) throw new Error('Source file not found in the workspace.');
  const source = ts.createSourceFile(target, file.text, ts.ScriptTarget.Latest, true);
  const raw = [
    ...service.getSyntacticDiagnostics(target),
    ...service.getSemanticDiagnostics(target),
    ...service.getSuggestionDiagnostics(target),
  ];
  const mapped = raw
    .map((diagnostic): MappedDiagnostic => {
      const rawStart = Math.max(0, diagnostic.start ?? 0);
      const rawLength = Math.max(0, diagnostic.length ?? 0);
      const startPos = Math.min(rawStart, file.text.length);
      const endPos = Math.min(rawStart + rawLength, file.text.length);
      const begin = source.getLineAndCharacterOfPosition(startPos);
      const finish = source.getLineAndCharacterOfPosition(endPos);
      return {
        path: relative(root, target),
        severity: severityOf(ts, diagnostic.category),
        code: diagnostic.code,
        message: flattenMessage(diagnostic.messageText).slice(0, 1000),
        start: { line: begin.line + 1, column: begin.character + 1 },
        end: { line: finish.line + 1, column: finish.character + 1 },
        rawStart,
        rawLength,
      };
    })
    .sort((a, b) => a.rawStart - b.rawStart || a.code - b.code);
  return { raw, mapped };
}

function toPublicDiagnostic(diagnostic: MappedDiagnostic) {
  const { rawStart: _rawStart, rawLength: _rawLength, ...rest } = diagnostic;
  return rest;
}

interface TextEditPreview {
  path: string;
  start: { line: number; column: number };
  end: { line: number; column: number };
  oldText: string;
  newText: string;
}

interface RawFileChange {
  filePath: string;
  relativePath: string;
  isNewFile: boolean;
  /** Snapshot used to reject edits after the source changed. */
  expectedText?: string;
  edits: Array<{ start: number; length: number; newText: string; preview: TextEditPreview }>;
}

function checkOverlaps(edits: ReadonlyArray<{ start: number; length: number }>): void {
  const sorted = [...edits].sort((a, b) => a.start - b.start || a.length - b.length);
  let end = -1;
  for (const edit of sorted) {
    if (edit.start < end) throw new Error('Overlapping edits cannot be applied safely.');
    end = Math.max(end, edit.start + edit.length);
  }
}

function applyTextEdits(
  text: string,
  edits: ReadonlyArray<{ start: number; length: number; newText: string }>,
): string {
  checkOverlaps(edits);
  const sorted = [...edits].sort((a, b) => b.start - a.start || b.length - a.length);
  let out = text;
  for (const edit of sorted) {
    out = out.slice(0, edit.start) + edit.newText + out.slice(edit.start + edit.length);
  }
  return out;
}

function resolveChangeFile(
  root: string,
  fileName: string,
  isNewFile: boolean,
): { filePath: string; relativePath: string } {
  const resolved = path.resolve(fileName);
  const rel = path.relative(root, resolved);
  if (rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new Error('Edit targets a file outside the workspace.');
  }
  const relativePath = rel.split(path.sep).join('/');
  if (isNewFile) {
    if (isSensitivePath(root, resolved)) throw new Error('Edit targets a private workspace file.');
    return { filePath: resolved, relativePath };
  }
  const safe = resolveWorkspacePath(root, relativePath);
  return { filePath: safe, relativePath };
}

const RESERVED_WORDS = new Set([
  'await',
  'break',
  'case',
  'catch',
  'class',
  'const',
  'continue',
  'debugger',
  'default',
  'delete',
  'do',
  'else',
  'enum',
  'export',
  'extends',
  'false',
  'finally',
  'for',
  'function',
  'if',
  'implements',
  'import',
  'in',
  'instanceof',
  'interface',
  'let',
  'new',
  'null',
  'package',
  'private',
  'protected',
  'public',
  'return',
  'static',
  'super',
  'switch',
  'this',
  'throw',
  'true',
  'try',
  'typeof',
  'var',
  'void',
  'while',
  'with',
  'yield',
]);

function isValidIdentifierName(name: string): boolean {
  if (!name || RESERVED_WORDS.has(name)) return false;
  return (
    /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(name) || /^[\p{ID_Start}_$][\p{ID_Continue}$]*$/u.test(name)
  );
}

function computeCodeActions(
  ctx: LanguageContext,
  root: string,
  target: string,
  line: number,
  column: number,
): Array<{
  index: number;
  description: string;
  fixName: string;
  fixId?: string;
  changes: RawFileChange[];
}> {
  const { ts, service, byName } = ctx;
  const file = byName.get(path.resolve(target));
  if (!file) throw new Error('Source file not found in the workspace.');
  const parsed = ts.createSourceFile(target, file.text, ts.ScriptTarget.Latest, true);
  const lines = file.text.split(/\r?\n/);
  if (line < 1 || line > lines.length) throw new Error('Line is outside the file.');
  const safeColumn = Math.max(1, Math.min(column, (lines[line - 1]?.length ?? 0) + 1));
  const position = parsed.getPositionOfLineAndCharacter(line - 1, safeColumn - 1);
  const lineStart = parsed.getPositionOfLineAndCharacter(line - 1, 0);
  const lineEnd = lineStart + (lines[line - 1]?.length ?? 0);
  const info = collectDiagnostics(ctx, root, target);
  const chosen = info.raw.filter((diagnostic) => {
    const start = diagnostic.start ?? -1;
    const end = start + (diagnostic.length ?? 0);
    if (start < 0) return false;
    return (
      (start <= position && position <= end) ||
      (start <= lineEnd && end >= lineStart) ||
      (start >= lineStart && start <= lineEnd)
    );
  });
  if (chosen.length === 0) return [];
  const codes = [
    ...new Set(
      chosen
        .map((diagnostic) => diagnostic.code)
        .filter((code): code is number => typeof code === 'number'),
    ),
  ];
  const spanStart = Math.min(...chosen.map((diagnostic) => Math.max(0, diagnostic.start ?? 0)));
  const spanEnd = Math.max(
    spanStart + 1,
    ...chosen.map((diagnostic) =>
      Math.min(file.text.length, (diagnostic.start ?? 0) + (diagnostic.length ?? 0)),
    ),
  );
  const formatOptions = {
    newLineCharacter: '\n',
    convertTabsToSpaces: true,
    tabSize: 2,
    indentSize: 2,
    insertSpaceAfterCommaDelimiter: true,
    insertSpaceAfterSemicolonInForStatements: true,
    insertSpaceBeforeAndAfterBinaryOperators: true,
    insertSpaceAfterKeywordsInControlFlowStatements: true,
    insertSpaceAfterFunctionKeywordForAnonymousFunctions: false,
    insertSpaceAfterOpeningAndBeforeClosingNonemptyParenthesis: false,
    insertSpaceAfterOpeningAndBeforeClosingNonemptyBrackets: false,
    insertSpaceAfterOpeningAndBeforeClosingNonemptyBraces: true,
    insertSpaceAfterOpeningAndBeforeClosingTemplateStringBraces: false,
    insertSpaceAfterTypeAssertion: false,
    insertSpaceBeforeFunctionParenthesis: false,
    placeOpenBraceOnNewLineForFunctions: false,
    placeOpenBraceOnNewLineForControlBlocks: false,
  } as unknown as import('typescript').FormatCodeSettings;
  const preferences = {} as import('typescript').UserPreferences;
  const fixes =
    service.getCodeFixesAtPosition(target, spanStart, spanEnd, codes, formatOptions, preferences) ??
    [];
  return fixes.map((fix, index) => {
    const changes: RawFileChange[] = [];
    for (const change of fix.changes) {
      const { filePath, relativePath } = resolveChangeFile(
        root,
        change.fileName,
        change.isNewFile === true,
      );
      const original =
        byName.get(path.resolve(filePath))?.text ??
        (change.isNewFile
          ? ''
          : (() => {
              try {
                return readFileSync(filePath, 'utf8');
              } catch {
                return '';
              }
            })());
      const source = ts.createSourceFile(filePath, original, ts.ScriptTarget.Latest, true);
      const edits = change.textChanges.map((textChange) => {
        const start = Math.max(0, Math.min(textChange.span.start, original.length));
        const length = Math.max(0, Math.min(textChange.span.length, original.length - start));
        const begin = source.getLineAndCharacterOfPosition(start);
        const end = source.getLineAndCharacterOfPosition(start + length);
        return {
          start,
          length,
          newText: textChange.newText,
          preview: {
            path: relativePath,
            start: { line: begin.line + 1, column: begin.character + 1 },
            end: { line: end.line + 1, column: end.character + 1 },
            oldText: original.slice(start, start + length).slice(0, 400),
            newText: textChange.newText.slice(0, 400),
          },
        };
      });
      changes.push({
        filePath,
        relativePath,
        isNewFile: change.isNewFile === true,
        expectedText: original,
        edits,
      });
    }
    return {
      index,
      description: fix.description,
      fixName: fix.fixName,
      ...(typeof fix.fixId === 'string' ? { fixId: fix.fixId } : {}),
      changes,
    };
  });
}

function publicAction(action: ReturnType<typeof computeCodeActions>[number]) {
  return {
    index: action.index,
    description: action.description,
    fixName: action.fixName,
    ...(action.fixId ? { fixId: action.fixId } : {}),
    edits: action.changes.flatMap((change) => change.edits.map((edit) => edit.preview)),
  };
}

async function applyFileChanges(changes: RawFileChange[]): Promise<{
  changedFiles: string[];
  editCount: number;
}> {
  const planned: Array<{
    change: RawFileChange;
    original: string;
    updated: string;
    temporary: string;
    backup?: string;
    hadOriginal: boolean;
    installed: boolean;
  }> = [];
  for (const change of changes) {
    let original = '';
    let exists = true;
    try {
      original = await fs.readFile(change.filePath, 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT' || !change.isNewFile) throw error;
      exists = false;
    }
    if (change.expectedText !== undefined && original !== change.expectedText) {
      throw new Error('Source changed since the code edit was prepared. Re-read and retry.');
    }
    if (change.isNewFile && exists) {
      throw new Error('A new-file code edit would overwrite an existing file. Re-read and retry.');
    }
    const updated = applyTextEdits(original, change.edits);
    if (updated === original) continue;
    planned.push({
      change,
      original,
      updated,
      temporary: `${change.filePath}.zhixu-edit-${randomUUID()}.tmp`,
      hadOriginal: exists,
      installed: false,
    });
  }
  if (!planned.length) return { changedFiles: [], editCount: 0 };
  try {
    for (const entry of planned) {
      await fs.mkdir(path.dirname(entry.change.filePath), { recursive: true });
      await fs.writeFile(entry.temporary, entry.updated, { encoding: 'utf8', flag: 'wx' });
    }
    for (const entry of planned) {
      if (entry.hadOriginal) {
        entry.backup = `${entry.change.filePath}.zhixu-edit-${randomUUID()}.bak`;
        await fs.rename(entry.change.filePath, entry.backup);
      }
      await fs.rename(entry.temporary, entry.change.filePath);
      entry.installed = true;
    }
    for (const entry of planned) {
      if (entry.backup) await fs.unlink(entry.backup).catch(() => undefined);
    }
  } catch (error) {
    for (const entry of [...planned].reverse()) {
      if (entry.installed) await fs.unlink(entry.change.filePath).catch(() => undefined);
      if (entry.backup) await fs.rename(entry.backup, entry.change.filePath).catch(() => undefined);
      await fs.unlink(entry.temporary).catch(() => undefined);
    }
    throw error;
  }
  return {
    changedFiles: planned.map((entry) => entry.change.relativePath),
    editCount: planned.reduce((total, entry) => total + entry.change.edits.length, 0),
  };
}

export function buildWorkspaceLanguageTools(workspaceRoot: string): AgentTool[] {
  const root = path.resolve(workspaceRoot);
  const jsonResult = (value: unknown, details: Record<string, unknown> = {}) => ({
    content: [{ type: 'text' as const, text: JSON.stringify(value) }],
    details,
  });

  const symbols: AgentTool = {
    name: 'code_symbols',
    label: 'Search code symbols',
    description:
      'Search TypeScript and JavaScript symbols by name across the workspace. Use this for semantic code navigation before broad text grep.',
    parameters: SymbolParams,
    executionMode: 'parallel',
    execute: async (_id: string, params: Static<typeof SymbolParams>) => {
      const { service, ts, byName } = await createLanguageService(root);
      try {
        const items =
          service.getNavigateToItems(
            params.query,
            params.maxResults ?? 50,
            undefined,
            true,
            true,
          ) ?? [];
        const result = items
          .map((item) => spanInfo(root, ts, byName, item))
          .filter(Boolean)
          .slice(0, params.maxResults ?? 50);
        return jsonResult(result, { count: result.length });
      } finally {
        service.dispose();
      }
    },
  } as unknown as AgentTool;

  const navigate = (kind: 'definition' | 'references'): AgentTool =>
    ({
      name: 'code_' + kind,
      label: kind === 'definition' ? 'Find code definition' : 'Find code references',
      description:
        kind === 'definition'
          ? 'Find the TypeScript or JavaScript definition at a file position.'
          : 'Find TypeScript or JavaScript references at a file position.',
      parameters: PositionParams,
      executionMode: 'parallel',
      execute: async (_id: string, params: Static<typeof PositionParams>) => {
        const target = expectSourceFile(root, params.path);
        const { service, ts, byName } = await createLanguageService(root);
        try {
          const source = byName.get(target);
          if (!source) throw new Error('Source file not found.');
          const parsed = ts.createSourceFile(target, source.text, ts.ScriptTarget.Latest, true);
          const position = parsed.getPositionOfLineAndCharacter(params.line - 1, params.column - 1);
          const raw =
            kind === 'definition'
              ? service.getDefinitionAtPosition(target, position)
              : service.getReferencesAtPosition(target, position);
          const result = (raw ?? [])
            .map((item) => spanInfo(root, ts, byName, item))
            .filter(Boolean)
            .slice(0, params.maxResults ?? 50);
          return jsonResult(result, { count: result.length });
        } finally {
          service.dispose();
        }
      },
    }) as unknown as AgentTool;

  const diagnostics: AgentTool = {
    name: 'code_diagnostics',
    label: 'Read code diagnostics',
    description:
      'Return TypeScript/JavaScript syntax, type and suggestion diagnostics for one workspace source file. Use after edits and before claiming a change is correct.',
    parameters: DiagnosticsParams,
    executionMode: 'parallel',
    execute: async (_id: string, params: Static<typeof DiagnosticsParams>) => {
      const target = expectSourceFile(root, params.path);
      const ctx = await createLanguageService(root);
      try {
        const { mapped } = collectDiagnostics(ctx, root, target);
        const limit = params.maxDiagnostics ?? 50;
        const diagnosticsList = mapped.slice(0, limit).map(toPublicDiagnostic);
        return jsonResult(
          {
            path: relative(root, target),
            total: mapped.length,
            truncated: mapped.length > limit,
            diagnostics: diagnosticsList,
          },
          { total: mapped.length, returned: diagnosticsList.length },
        );
      } finally {
        ctx.service.dispose();
      }
    },
  } as unknown as AgentTool;

  const actions: AgentTool = {
    name: 'code_actions',
    label: 'List code fixes',
    description:
      'List TypeScript language-service code actions (quick fixes) at a source file position. This is read-only; use code_apply_fix with the returned fixIndex to apply one.',
    parameters: ActionsParams,
    executionMode: 'parallel',
    execute: async (_id: string, params: Static<typeof ActionsParams>) => {
      const target = expectSourceFile(root, params.path);
      const ctx = await createLanguageService(root);
      try {
        const fixes = computeCodeActions(ctx, root, target, params.line, params.column);
        const limit = params.maxActions ?? 10;
        const list = fixes.slice(0, limit).map(publicAction);
        return jsonResult(
          {
            path: relative(root, target),
            line: params.line,
            column: params.column,
            total: fixes.length,
            actions: list,
          },
          { total: fixes.length, returned: list.length },
        );
      } finally {
        ctx.service.dispose();
      }
    },
  } as unknown as AgentTool;

  const applyFix: AgentTool = {
    name: 'code_apply_fix',
    label: 'Apply code fix',
    description:
      'Apply one TypeScript code action listed by code_actions at the same file position. Verifies workspace paths and overlapping edits before writing.',
    parameters: ApplyFixParams,
    execute: async (_id: string, params: Static<typeof ApplyFixParams>) => {
      const target = expectSourceFile(root, params.path);
      const ctx = await createLanguageService(root);
      try {
        const fixes = computeCodeActions(ctx, root, target, params.line, params.column);
        const index = params.fixIndex ?? 0;
        const chosen = fixes[index];
        if (!chosen) {
          return {
            content: [
              {
                type: 'text' as const,
                text: JSON.stringify({
                  applied: false,
                  reason: 'No code action at index ' + index + '.',
                  available: fixes.length,
                }),
              },
            ],
            details: { applied: false, available: fixes.length },
            isError: true,
          };
        }
        const { changedFiles, editCount } = await applyFileChanges(chosen.changes);
        return jsonResult(
          {
            applied: true,
            description: chosen.description,
            fixName: chosen.fixName,
            changedFiles,
            editCount,
          },
          { applied: true, changedFiles, editCount },
        );
      } finally {
        ctx.service.dispose();
      }
    },
  } as unknown as AgentTool;

  const rename: AgentTool = {
    name: 'code_rename',
    label: 'Rename code symbol',
    description:
      'Plan or apply a TypeScript/JavaScript symbol rename across the workspace using the language service. Preview by default; set apply: true to write all edits atomically after validating paths and overlaps.',
    parameters: RenameParams,
    execute: async (_id: string, params: Static<typeof RenameParams>) => {
      const target = expectSourceFile(root, params.path);
      const ctx = await createLanguageService(root);
      try {
        const { ts, service, byName } = ctx;
        const source = byName.get(target);
        if (!source) throw new Error('Source file not found.');
        if (!isValidIdentifierName(params.newName)) {
          throw new Error('newName must be a valid TypeScript/JavaScript identifier.');
        }
        const parsed = ts.createSourceFile(target, source.text, ts.ScriptTarget.Latest, true);
        const lineCount = source.text.split(/\r?\n/).length;
        if (params.line < 1 || params.line > lineCount)
          throw new Error('Line is outside the file.');
        const position = parsed.getPositionOfLineAndCharacter(
          params.line - 1,
          Math.max(0, params.column - 1),
        );
        const locations =
          service.findRenameLocations(target, position, false, false, {
            providePrefixAndSuffixTextForRename: true,
          }) ?? [];
        if (locations.length === 0) {
          return jsonResult(
            {
              applied: false,
              newName: params.newName,
              totalFiles: 0,
              totalEdits: 0,
              edits: [],
              note: 'No renameable symbol at this position.',
            },
            { applied: false, totalEdits: 0 },
          );
        }
        const grouped = new Map<string, RawFileChange>();
        let totalEdits = 0;
        for (const location of locations) {
          const { filePath, relativePath } = resolveChangeFile(root, location.fileName, false);
          const file =
            byName.get(path.resolve(filePath)) ?? byName.get(path.resolve(location.fileName));
          if (!file) throw new Error('Rename target file is not loaded: ' + relativePath);
          let group = grouped.get(filePath);
          if (!group) {
            group = { filePath, relativePath, isNewFile: false, expectedText: file.text, edits: [] };
            grouped.set(filePath, group);
          }
          const start = Math.max(0, Math.min(location.textSpan.start, file.text.length));
          const length = Math.max(0, Math.min(location.textSpan.length, file.text.length - start));
          const newText =
            (location.prefixText ?? '') + params.newName + (location.suffixText ?? '');
          const fileSource = ts.createSourceFile(filePath, file.text, ts.ScriptTarget.Latest, true);
          const begin = fileSource.getLineAndCharacterOfPosition(start);
          const end = fileSource.getLineAndCharacterOfPosition(start + length);
          group.edits.push({
            start,
            length,
            newText,
            preview: {
              path: relativePath,
              start: { line: begin.line + 1, column: begin.character + 1 },
              end: { line: end.line + 1, column: end.character + 1 },
              oldText: file.text.slice(start, start + length),
              newText,
            },
          });
          totalEdits += 1;
        }
        const maxFiles = params.maxFiles ?? 200;
        if (grouped.size > maxFiles) {
          throw new Error(
            'Rename touches ' + grouped.size + ' files, above maxFiles=' + maxFiles + '.',
          );
        }
        const changes = [...grouped.values()];
        for (const change of changes) {
          checkOverlaps(change.edits.map((edit) => ({ start: edit.start, length: edit.length })));
        }
        const editsPreview = changes.flatMap((change) => change.edits.map((edit) => edit.preview));
        if (params.apply !== true) {
          return jsonResult(
            {
              applied: false,
              newName: params.newName,
              totalFiles: changes.length,
              totalEdits,
              files: changes.map((change) => change.relativePath),
              edits: editsPreview.slice(0, 200),
            },
            { applied: false, totalFiles: changes.length, totalEdits },
          );
        }
        const { changedFiles, editCount: appliedEdits } = await applyFileChanges(changes);
        return jsonResult(
          {
            applied: true,
            newName: params.newName,
            totalFiles: changedFiles.length,
            totalEdits: appliedEdits,
            changedFiles,
          },
          { applied: true, totalFiles: changedFiles.length, totalEdits: appliedEdits },
        );
      } finally {
        ctx.service.dispose();
      }
    },
  } as unknown as AgentTool;

  return [
    defineToolContract(symbols, {
      readOnly: true,
      destructive: false,
      sideEffectScope: 'none',
      permission: {
        reason: 'Search TypeScript symbols across the workspace',
        riskLevel: 'low',
        needsApproval: false,
      },
      timeoutMs: 60_000,
      cancellation: 'supported',
      resultBudget: {
        maxInlineBytes: 32_000,
        maxModelBytes: 64_000,
        strategy: 'artifact',
        previewBytes: 12_000,
      },
    }) as unknown as AgentTool,
    defineToolContract(navigate('definition'), {
      readOnly: true,
      destructive: false,
      sideEffectScope: 'none',
      permission: {
        reason: 'Find a TypeScript definition',
        riskLevel: 'low',
        needsApproval: false,
      },
      timeoutMs: 60_000,
      cancellation: 'supported',
    }) as unknown as AgentTool,
    defineToolContract(navigate('references'), {
      readOnly: true,
      destructive: false,
      sideEffectScope: 'none',
      permission: {
        reason: 'Find TypeScript references',
        riskLevel: 'low',
        needsApproval: false,
      },
      timeoutMs: 60_000,
      cancellation: 'supported',
      resultBudget: {
        maxInlineBytes: 32_000,
        maxModelBytes: 64_000,
        strategy: 'artifact',
        previewBytes: 12_000,
      },
    }) as unknown as AgentTool,
    defineToolContract(diagnostics, {
      readOnly: true,
      destructive: false,
      sideEffectScope: 'none',
      permission: {
        reason: 'Read TypeScript diagnostics for a workspace file',
        riskLevel: 'low',
        needsApproval: false,
      },
      timeoutMs: 60_000,
      cancellation: 'supported',
      resultBudget: {
        maxInlineBytes: 32_000,
        maxModelBytes: 64_000,
        strategy: 'artifact',
        previewBytes: 12_000,
      },
    }) as unknown as AgentTool,
    defineToolContract(actions, {
      readOnly: true,
      destructive: false,
      sideEffectScope: 'none',
      permission: {
        reason: 'List TypeScript quick fixes at a code position',
        riskLevel: 'low',
        needsApproval: false,
      },
      timeoutMs: 60_000,
      cancellation: 'supported',
      resultBudget: {
        maxInlineBytes: 32_000,
        maxModelBytes: 64_000,
        strategy: 'artifact',
        previewBytes: 12_000,
      },
    }) as unknown as AgentTool,
    defineToolContract(applyFix, {
      readOnly: false,
      destructive: false,
      sideEffectScope: 'workspace',
      permission: {
        reason: 'Apply a TypeScript quick fix to workspace files',
        riskLevel: 'medium',
        needsApproval: false,
      },
      timeoutMs: 60_000,
      cancellation: 'supported',
    }) as unknown as AgentTool,
    defineToolContract(rename, {
      readOnly: false,
      destructive: false,
      sideEffectScope: 'workspace',
      permission: {
        reason: 'Rename a TypeScript symbol across workspace files',
        riskLevel: 'medium',
        needsApproval: false,
      },
      timeoutMs: 60_000,
      cancellation: 'supported',
    }) as unknown as AgentTool,
  ];
}

export function workspaceLanguagePromptBlock(): string {
  return 'Use code_symbols for cross-file symbol discovery, then code_definition or code_references with the returned file position. Use code_diagnostics after edits, code_actions / code_apply_fix for quick fixes and code_rename for symbol renames (preview by default, apply: true writes files). These tools analyze TypeScript and JavaScript source only. Preview rename/code_actions results before applying, and read files before editing manually.';
}
