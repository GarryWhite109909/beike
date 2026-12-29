import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { buildWorkspaceGitTools, parseUnifiedDiff } from '@/lib/server/agent-runtime/workspace-git';

let root: string | undefined;

afterEach(() => {
  if (root) rmSync(root, { recursive: true, force: true });
  root = undefined;
});

function git(cwd: string, ...args: string[]) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
}

function initRepo(cwd: string) {
  git(cwd, 'init', '-q');
  git(cwd, 'config', 'user.email', 'test@example.com');
  git(cwd, 'config', 'user.name', 'Test');
  writeFileSync(path.join(cwd, 'app.ts'), 'const a = 1;\nconst b = 2;\n');
  git(cwd, 'add', '.');
  git(cwd, 'commit', '-q', '-m', 'init');
}

describe('parseUnifiedDiff', () => {
  it('parses hunks, additions/deletions, renames and binary files', () => {
    const sample = [
      'diff --git a/src/a.ts b/src/a.ts',
      'index 1111111..2222222 100644',
      '--- a/src/a.ts',
      '+++ b/src/a.ts',
      '@@ -1,3 +1,4 @@ function main() {',
      ' const a = 1;',
      '-const b = 2;',
      '+const b = 3;',
      '+const c = 4;',
      '}',
      'diff --git a/old.ts b/new.ts',
      'similarity index 100%',
      'rename from old.ts',
      'rename to new.ts',
      'diff --git a/bin.dat b/bin.dat',
      'Binary files a/bin.dat and b/bin.dat differ',
    ].join('\n');
    const files = parseUnifiedDiff(sample);
    expect(files).toHaveLength(3);
    expect(files[0]).toMatchObject({
      path: 'src/a.ts',
      status: 'modified',
      additions: 2,
      deletions: 1,
    });
    expect(files[0]!.hunks[0]).toMatchObject({
      id: 'f1-h1',
      oldStart: 1,
      oldLines: 3,
      newStart: 1,
      newLines: 4,
      section: 'function main() {',
      additions: 2,
      deletions: 1,
    });
    expect(files[1]).toMatchObject({ path: 'new.ts', oldPath: 'old.ts', status: 'renamed' });
    expect(files[2]).toMatchObject({ path: 'bin.dat', status: 'binary', binary: true });
  });
});

describe('git_review tool', () => {
  it('reviews unstaged changes with hunks, untracked files and totals', async () => {
    root = mkdtempSync(path.join(tmpdir(), 'zhixu-git-review-'));
    initRepo(root);
    writeFileSync(path.join(root, 'app.ts'), 'const a = 1;\nconst b = 20;\nconst extra = true;\n');
    writeFileSync(path.join(root, 'new-file.ts'), 'export const fresh = 1;\n');
    const tool = buildWorkspaceGitTools(root).find((candidate) => candidate.name === 'git_review');
    expect(tool).toBeDefined();
    const result = (await (
      tool as unknown as { execute: (id: string, params: unknown) => Promise<unknown> }
    ).execute('1', {})) as { content: Array<{ text: string }> };
    const summary = JSON.parse(result.content[0]!.text) as {
      totals: { files: number; additions: number; deletions: number };
      files: Array<{
        path: string;
        additions: number;
        deletions: number;
        hunks: Array<{ id: string }>;
      }>;
      untracked: string[];
      riskNotes: string[];
    };
    expect(summary.totals).toEqual({ files: 1, additions: 2, deletions: 1 });
    expect(summary.files[0]).toMatchObject({
      path: 'app.ts',
      additions: 2,
      deletions: 1,
    });
    expect(summary.files[0]!.hunks[0]!.id).toBe('f1-h1');
    expect(summary.untracked).toContain('new-file.ts');
    expect(Array.isArray(summary.riskNotes)).toBe(true);
  });
});
