/**
 * Isolated git worktrees for delegated worker subagents.
 *
 * Each worker gets its own checkout and branch rooted under .zhixu/worktrees,
 * so concurrent workers cannot overwrite each other or the parent workspace.
 * Changes return through a checked patch application; conflicts leave the
 * parent workspace untouched and report the conflicting paths.
 */
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { copyFile, lstat, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { existsSync, mkdirSync, readFileSync, appendFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import { isSensitivePath } from './workspace-fs';

const execFileAsync = promisify(execFile);
const GIT_TIMEOUT_MS = 30_000;
const MAX_BUFFER = 16 * 1024 * 1024;

export interface IsolatedWorktree {
  id: string;
  /** Absolute path of the isolated checkout. */
  root: string;
  mainRoot: string;
  branch: string;
  baseCommit: string;
  /** Git tree of the parent's working files at delegation time. */
  baseTree: string;
}

export interface WorktreeMergeResult {
  applied: boolean;
  changedFiles: string[];
  conflicts: string[];
  error?: string;
}

interface GitOutput {
  stdout: string;
  stderr: string;
  code: number;
}

function sanitizeId(taskId: string): string {
  const cleaned = taskId.replace(/[^A-Za-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '');
  return (cleaned || 'task').slice(0, 72);
}

const workspacePaths = ['--', '.', ':(exclude,top,glob).zhixu/**', ':(exclude,top,glob).agent/**'];

function gitEnvironment(index?: string) {
  const env = { ...process.env };
  for (const name of Object.keys(env)) {
    if (/^GIT_(DIR|WORK_TREE|COMMON_DIR|INDEX_FILE|OBJECT_DIRECTORY|ALTERNATE_OBJECT_DIRECTORIES)$/i.test(name)) {
      delete env[name];
    }
  }
  if (index) env.GIT_INDEX_FILE = index;
  return env;
}

async function git(root: string, args: string[], index?: string): Promise<GitOutput> {
  try {
    const result = await execFileAsync('git', args, {
      cwd: root,
      env: gitEnvironment(index),
      windowsHide: true,
      timeout: GIT_TIMEOUT_MS,
      maxBuffer: MAX_BUFFER,
      shell: false,
    });
    return { stdout: result.stdout ?? '', stderr: result.stderr ?? '', code: 0 };
  } catch (error) {
    const failure = error as { stdout?: string; stderr?: string; code?: number; message?: string };
    if (typeof failure.code === 'number' && failure.code !== null) {
      return {
        stdout: failure.stdout ?? '',
        stderr: failure.stderr ?? '',
        code: failure.code,
      };
    }
    return {
      stdout: failure.stdout ?? '',
      stderr: failure.stderr ?? failure.message ?? 'git command failed',
      code: 1,
    };
  }
}

function gitWithInput(
  root: string,
  args: string[],
  input: string | Buffer,
  index?: string,
): Promise<GitOutput> {
  return new Promise((resolve, reject) => {
    const child = spawn('git', args, {
      cwd: root,
      env: gitEnvironment(index),
      timeout: GIT_TIMEOUT_MS,
      windowsHide: true,
      shell: false,
    });
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
      stdout = (stdout + chunk).slice(-40_000);
    });
    child.stderr.setEncoding('utf8').on('data', (chunk: string) => {
      stderr = (stderr + chunk).slice(-40_000);
    });
    child.once('error', reject);
    child.once('close', (code) => resolve({ stdout, stderr, code: code ?? 1 }));
    child.stdin.on('error', () => {});
    child.stdin.end(input);
  });
}

async function checkedGit(root: string, args: string[], index?: string): Promise<string> {
  const result = await git(root, args, index);
  if (result.code !== 0) {
    throw new Error((result.stderr || result.stdout).trim() || 'Git ' + args[0] + ' failed.');
  }
  return result.stdout;
}

/** Only a workspace outside Git can use the shared desktop fallback. */
export async function hasGitWorkspace(root: string): Promise<boolean> {
  for (let dir = path.resolve(root); ; dir = path.dirname(dir)) {
    try {
      await lstat(path.join(dir, '.git'));
      return true;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
    if (path.dirname(dir) === dir) return false;
  }
}

export async function isGitRepository(root: string): Promise<boolean> {
  const resolvedRoot = path.resolve(root);
  const result = await git(resolvedRoot, ['rev-parse', '--show-toplevel']);
  if (result.code !== 0) return false;
  const repositoryRoot = path.resolve(result.stdout.trim());
  const normalize = (value: string) =>
    process.platform === 'win32' ? value.toLowerCase() : value;
  return normalize(repositoryRoot) === normalize(resolvedRoot);
}

export async function getHeadCommit(root: string): Promise<string> {
  const result = await git(path.resolve(root), ['rev-parse', '--verify', 'HEAD']);
  if (result.code !== 0) {
    throw new Error((result.stderr || result.stdout).trim() || 'Repository has no HEAD commit.');
  }
  return result.stdout.trim();
}

async function ensureRuntimeDirIgnored(root: string): Promise<void> {
  const excludeResult = await git(root, ['rev-parse', '--git-path', 'info/exclude']);
  if (excludeResult.code !== 0) return;
  const rawPath = excludeResult.stdout.trim();
  if (!rawPath) return;
  const excludePath = path.isAbsolute(rawPath) ? rawPath : path.resolve(root, rawPath);
  let content = '';
  try {
    content = readFileSync(excludePath, 'utf8');
  } catch {
    content = '';
  }
  if (content.split(/\r?\n/).some((line) => line.trim() === '.zhixu/')) return;
  try {
    mkdirSync(path.dirname(excludePath), { recursive: true });
    const prefix = content.length > 0 && !content.endsWith('\n') ? '\n' : '';
    appendFileSync(excludePath, prefix + '.zhixu/\n', 'utf8');
  } catch {
    // Ignoring runtime files is best-effort; the worktree still works.
  }
}

// Use a private copy so partially staged files and newly tracked files covered
// by ignore rules are read correctly without touching the parent's index.
async function snapshotWorkspace(root: string): Promise<string> {
  const directory = await mkdtemp(path.join(tmpdir(), 'zhixu-index-'));
  const index = path.join(directory, 'index');
  try {
    const source = (await checkedGit(root, ['rev-parse', '--git-path', 'index'])).trim();
    await copyFile(path.resolve(root, source), index);
    const files = await checkedGit(
      root,
      ['ls-files', '--cached', '--others', '--exclude-standard', '--deduplicate', '-z'],
      index,
    );
    const excluded: string[] = [];
    const included: string[] = [];
    for (const name of files.split('\0')) {
      if (!name) continue;
      if (/^\.(agent|zhixu)(\/|$)/i.test(name) || isSensitivePath(root, path.join(root, name))) {
        excluded.push(name);
      } else {
        included.push(name);
      }
    }
    const update = async (flags: string[], names: string[]) => {
      if (!names.length) return;
      const result = await gitWithInput(
        root,
        ['update-index', ...flags, '-z', '--stdin'],
        names.join('\0') + '\0',
        index,
      );
      if (result.code !== 0) throw new Error(result.stderr || 'Could not snapshot workspace.');
    };
    await update(['--force-remove'], excluded);
    await update(['--add', '--remove', '--replace'], included);
    return (await checkedGit(root, ['write-tree'], index)).trim();
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

/** Create a fresh worktree + branch for one task. Caller should handle non-git workspaces. */
export async function createIsolatedWorktree(
  workspaceRoot: string,
  taskId: string,
  options: { branchPrefix?: string } = {},
): Promise<IsolatedWorktree> {
  const mainRoot = path.resolve(workspaceRoot);
  if (!(await isGitRepository(mainRoot))) {
    throw new Error('Workspace is not a git repository.');
  }
  const baseCommit = await getHeadCommit(mainRoot);
  await ensureRuntimeDirIgnored(mainRoot);
  const id = sanitizeId(taskId);
  const branchPrefix = (options.branchPrefix ?? 'zhixu').replace(/[^A-Za-z0-9_/-]+/g, '');
  const branch = (branchPrefix || 'zhixu') + '/' + id;
  const worktreeRoot = path.join(mainRoot, '.zhixu', 'worktrees', id);
  if (existsSync(worktreeRoot)) {
    throw new Error('An isolated worktree already exists for ' + id + '.');
  }
  for (const dir of [path.join(mainRoot, '.zhixu'), path.dirname(worktreeRoot)]) {
    mkdirSync(dir, { recursive: true });
    if (!(await lstat(dir)).isDirectory()) {
      throw new Error('Expected a local worktree directory.');
    }
  }
  const baseTree = await snapshotWorkspace(mainRoot);
  const created = await git(mainRoot, [
    'worktree', 'add', '--no-checkout', '-b', branch, worktreeRoot, baseCommit,
  ]);
  if (created.code !== 0 || !existsSync(worktreeRoot)) {
    throw new Error(
      (created.stderr || created.stdout).trim() || 'Could not create isolated worktree.',
    );
  }
  const worktree = { id, root: worktreeRoot, mainRoot, branch, baseCommit, baseTree };
  try {
    await checkedGit(worktreeRoot, ['read-tree', '--reset', '-u', baseTree]);
    return worktree;
  } catch (error) {
    await removeWorktree(worktree, { deleteBranch: true });
    throw error;
  }
}

async function worktreePatch(
  worktree: IsolatedWorktree,
): Promise<{ patch: Buffer; changedFiles: string[] }> {
  if (!(await isGitRepository(worktree.root)) || !(await isGitRepository(worktree.mainRoot))) {
    throw new Error('The worker or parent checkout is no longer available.');
  }
  const finalTree = await snapshotWorkspace(worktree.root);
  const trees = [worktree.baseTree, finalTree, ...workspacePaths];
  // Even a text diff can contain non-UTF-8 bytes. Pass them to apply verbatim.
  const { stdout: patch } = await execFileAsync(
    'git',
    ['diff', '--binary', '--no-ext-diff', '--no-textconv', '--no-color', '--no-renames', ...trees],
    {
      cwd: worktree.root,
      env: gitEnvironment(),
      windowsHide: true,
      timeout: GIT_TIMEOUT_MS,
      maxBuffer: MAX_BUFFER,
      encoding: 'buffer',
    },
  );
  const names = await checkedGit(worktree.root, [
    'diff', '--name-only', '--no-renames', '-z', ...trees,
  ]);
  return { patch, changedFiles: names.split('\0').filter(Boolean) };
}

function parseConflicts(output: string, fallback: string[]): string[] {
  const conflicts = new Set<string>();
  for (const match of output.matchAll(/patch failed:\s*([^\s:]+)/g)) {
    if (match[1]) conflicts.add(match[1]);
  }
  for (const match of output.matchAll(/error:\s*([^:\r\n]+):/g)) {
    if (match[1] && !match[1].includes('patch')) conflicts.add(match[1].trim());
  }
  if (conflicts.size === 0) for (const file of fallback) conflicts.add(file);
  return [...conflicts].slice(0, 50);
}

/**
 * Apply a worktree's changes to the parent workspace as a patch.
 * The parent workspace is never modified unless the complete patch applies.
 */
export async function mergeWorktree(worktree: IsolatedWorktree): Promise<WorktreeMergeResult> {
  const { patch, changedFiles } = await worktreePatch(worktree);
  if (patch.length === 0) {
    return { applied: false, changedFiles: [], conflicts: [], error: 'No changes in worktree.' };
  }
  const check = await gitWithInput(
    worktree.mainRoot,
    ['apply', '--check', '--whitespace=nowarn', '-'],
    patch,
  );
  if (check.code !== 0) {
    const output = (check.stderr + '\n' + check.stdout).trim();
    return {
      applied: false,
      changedFiles: [],
      conflicts: parseConflicts(output, changedFiles),
      error: output.slice(0, 1200) || 'Patch does not apply to the parent workspace.',
    };
  }
  const applied = await gitWithInput(
    worktree.mainRoot,
    ['apply', '--whitespace=nowarn', '-'],
    patch,
  );
  if (applied.code !== 0) {
    const output = (applied.stderr + '\n' + applied.stdout).trim();
    return {
      applied: false,
      changedFiles: [],
      conflicts: parseConflicts(output, changedFiles),
      error: output.slice(0, 1200) || 'Patch application failed.',
    };
  }
  return { applied: true, changedFiles, conflicts: [] };
}

export async function removeWorktree(
  worktree: IsolatedWorktree,
  options: { deleteBranch?: boolean } = {},
): Promise<void> {
  const removed = await git(worktree.mainRoot, ['worktree', 'remove', '--force', worktree.root]);
  if (removed.code !== 0 && existsSync(worktree.root)) {
    try {
      rmSync(worktree.root, { recursive: true, force: true });
    } catch {
      // Cleanup is best-effort.
    }
  }
  await git(worktree.mainRoot, ['worktree', 'prune']);
  if (options.deleteBranch) {
    await git(worktree.mainRoot, ['branch', '-D', worktree.branch]);
  }
}
