import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  createIsolatedWorktree,
  hasGitWorkspace,
  isGitRepository,
  mergeWorktree,
  removeWorktree,
} from '@/lib/server/agent-runtime/workspace-worktree';

let root: string | undefined;

afterEach(() => {
  try {
    if (root) rmSync(root, { recursive: true, force: true });
  } catch {
    // Windows can briefly lock git worktree files under parallel test load.
  }
  root = undefined;
});

function git(cwd: string, ...args: string[]) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
}

function initRepo(cwd: string) {
  git(cwd, 'init', '-q');
  git(cwd, 'config', 'user.email', 'test@example.com');
  git(cwd, 'config', 'user.name', 'Test');
  writeFileSync(path.join(cwd, 'app.ts'), 'export const value = 1;\nexport const keep = true;\n');
  git(cwd, 'add', '.');
  git(cwd, 'commit', '-q', '-m', 'init');
}

describe('isolated worktrees', () => {
  it('creates a worktree, merges changed and new files back, and removes it cleanly', async () => {
    root = mkdtempSync(path.join(tmpdir(), 'zhixu-worktree-'));
    initRepo(root);
    expect(await isGitRepository(root)).toBe(true);
    const worktree = await createIsolatedWorktree(root, 'task-abc');
    expect(existsSync(worktree.root)).toBe(true);
    expect(worktree.branch).toBe('zhixu/task-abc');
    expect(worktree.root.startsWith(path.join(root, '.zhixu', 'worktrees'))).toBe(true);

    writeFileSync(
      path.join(worktree.root, 'app.ts'),
      'export const value = 2;\nexport const keep = true;\n',
    );
    writeFileSync(path.join(worktree.root, 'new.ts'), 'export const added = 5;\n');
    const merged = await mergeWorktree(worktree);
    expect(merged.applied).toBe(true);
    expect(merged.conflicts).toEqual([]);
    expect([...merged.changedFiles].sort()).toEqual(['app.ts', 'new.ts']);
    expect(readFileSync(path.join(root, 'app.ts'), 'utf8')).toContain('value = 2');
    expect(readFileSync(path.join(root, 'new.ts'), 'utf8')).toContain('added = 5');
    const status = git(root, 'status', '--porcelain');
    expect(status).toContain('app.ts');
    expect(status).not.toContain('.zhixu');

    await removeWorktree(worktree, { deleteBranch: true });
    expect(existsSync(worktree.root)).toBe(false);
    expect(git(root, 'branch', '--list', worktree.branch).trim()).toBe('');
  }, 30_000);

  it('refuses to merge conflicted changes and leaves the parent workspace untouched', async () => {
    root = mkdtempSync(path.join(tmpdir(), 'zhixu-worktree-'));
    initRepo(root);
    const worktree = await createIsolatedWorktree(root, 'task-conflict');
    writeFileSync(
      path.join(worktree.root, 'app.ts'),
      'export const value = 200;\nexport const keep = true;\n',
    );
    writeFileSync(
      path.join(root, 'app.ts'),
      'export const value = 100;\nexport const keep = true;\n',
    );
    const merged = await mergeWorktree(worktree);
    expect(merged.applied).toBe(false);
    expect(merged.conflicts).toContain('app.ts');
    expect(readFileSync(path.join(root, 'app.ts'), 'utf8')).toContain('value = 100');
    expect(existsSync(worktree.root)).toBe(true);
    await removeWorktree(worktree, { deleteBranch: true });
  }, 30_000);

  it('isolates concurrent workers on the live files and preserves the parent index', async () => {
    root = mkdtempSync(path.join(tmpdir(), 'zhixu-worktree-'));
    initRepo(root);
    writeFileSync(path.join(root, 'old.ts'), 'obsolete\n');
    git(root, 'add', 'old.ts');
    git(root, 'commit', '-qm', 'old');
    rmSync(path.join(root, 'old.ts'));
    writeFileSync(path.join(root, 'app.ts'), 'staged\n');
    git(root, 'add', 'app.ts');
    writeFileSync(path.join(root, 'app.ts'), 'latest\n');
    writeFileSync(path.join(root, '新 文件.bin'), Buffer.from([0, 255, 7]));
    writeFileSync(path.join(root, '.gitignore'), 'ignored.txt\n');
    writeFileSync(path.join(root, 'ignored.txt'), 'local');
    writeFileSync(path.join(root, '.env'), 'local');
    mkdirSync(path.join(root, '.agent'));
    writeFileSync(path.join(root, '.agent', 'tasks.json'), 'private');
    const staged = git(root, 'diff', '--cached');
    const first = await createIsolatedWorktree(root, 'first');
    const second = await createIsolatedWorktree(root, 'second');
    for (const worker of [first, second]) {
      expect(readFileSync(path.join(worker.root, 'app.ts'), 'utf8').trim()).toBe('latest');
      expect(readFileSync(path.join(worker.root, '新 文件.bin'))).toEqual(Buffer.from([0, 255, 7]));
      for (const file of ['old.ts', 'ignored.txt', '.env', '.agent', '.zhixu']) {
        expect(existsSync(path.join(worker.root, file))).toBe(false);
      }
    }
    expect((await mergeWorktree(first)).changedFiles).toEqual([]);
    writeFileSync(path.join(first.root, 'app.ts'), 'worker\n');
    git(first.root, 'commit', '-qam', 'worker changes');
    expect(await mergeWorktree(first)).toMatchObject({ applied: true, changedFiles: ['app.ts'] });
    writeFileSync(path.join(second.root, '新 文件.bin'), Buffer.from([0, 254]));
    const legacy = Buffer.from([0x63, 0x61, 0x66, 0xe9, 0x0a]);
    writeFileSync(path.join(second.root, 'legacy.txt'), legacy);
    expect(await mergeWorktree(second)).toMatchObject({
      applied: true, changedFiles: ['legacy.txt', '新 文件.bin'],
    });
    expect(readFileSync(path.join(root, 'legacy.txt')).toString('hex').replace('0d0a', '0a'))
      .toBe(legacy.toString('hex'));
    expect(readFileSync(path.join(root, '新 文件.bin'))).toEqual(Buffer.from([0, 254]));
    expect(readFileSync(path.join(root, 'app.ts'), 'utf8').trim()).toBe('worker');
    expect(git(root, 'diff', '--cached')).toBe(staged);
    expect(existsSync(path.join(root, 'old.ts'))).toBe(false);
  }, 30_000);

  it('distinguishes a broken repository from a plain folder', async () => {
    root = mkdtempSync(path.join(tmpdir(), 'zhixu-worktree-'));
    writeFileSync(path.join(root, '.git'), 'invalid');
    expect(await hasGitWorkspace(root)).toBe(true);
    await expect(createIsolatedWorktree(root, 'broken')).rejects.toThrow();
  });

  it('reports non-git workspaces without creating files', async () => {
    root = mkdtempSync(path.join(tmpdir(), 'zhixu-worktree-'));
    expect(await isGitRepository(root)).toBe(false);
    expect(await hasGitWorkspace(root)).toBe(false);
    await expect(createIsolatedWorktree(root, 'task-x')).rejects.toThrow(/not a git repository/);
    expect(existsSync(path.join(root, '.zhixu'))).toBe(false);
  });
});
