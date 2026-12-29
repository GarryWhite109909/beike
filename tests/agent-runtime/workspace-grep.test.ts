import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { buildWorkspaceFsTools } from '@/lib/server/agent-runtime/workspace-fs';

let root: string | undefined;
afterEach(() => {
  if (root) rmSync(root, { recursive: true, force: true });
  root = undefined;
});

function makeRun() {
  root = mkdtempSync(join(tmpdir(), 'zhixu-ws-grep-'));
  mkdirSync(join(root, 'src'), { recursive: true });
  writeFileSync(
    join(root, 'src', 'a.ts'),
    'const alpha = 1;\nfunction beta() {\n  return alpha;\n}\n',
    'utf8',
  );
  writeFileSync(join(root, 'notes.md'), 'Alpha notes\n', 'utf8');
  const tools = buildWorkspaceFsTools({ sessionId: 's1', workspaceRoot: root });
  return async (name: string, params: unknown) =>
    (
      tools.find((tool) => tool.name === name) as unknown as {
        execute: (
          id: string,
          p: unknown,
        ) => Promise<{
          content: Array<{ text?: string }>;
          details?: unknown;
          isError?: boolean;
        }>;
      }
    ).execute('call', params);
}

describe('workspace fs_grep regex mode', () => {
  it('keeps literal matching by default and enables JavaScript regex with regex: true', async () => {
    const run = makeRun();
    const literalMeta = await run('fs_grep', { pattern: 'const [A-Za-z]+' });
    expect(literalMeta.content[0]!.text).toBe('No matches.');

    const regex = await run('fs_grep', { pattern: 'const[ ]+[A-Za-z]+', regex: true });
    expect(regex.content[0]!.text).toContain('src/a.ts:1: const alpha = 1;');

    const anchored = await run('fs_grep', { pattern: '^function[ ]+[a-z]+', regex: true });
    expect(anchored.content[0]!.text).toContain('src/a.ts:2: function beta() {');
    expect(anchored.details).toMatchObject({ matches: 1 });

    const insensitive = await run('fs_grep', {
      pattern: 'BETA\\s*\\(|ALPHA NOTES',
      regex: true,
      ignoreCase: true,
    });
    expect(insensitive.content[0]!.text).toContain('src/a.ts:2: function beta() {');
    expect(insensitive.content[0]!.text).toContain('notes.md:1: Alpha notes');
  });

  it('rejects an invalid regular expression with a clear error', async () => {
    const run = makeRun();
    await expect(run('fs_grep', { pattern: '[', regex: true })).rejects.toThrow(
      /Invalid regular expression/,
    );
  });

  it('combines regex with path and glob filters', async () => {
    const run = makeRun();
    const scoped = await run('fs_grep', {
      pattern: 'alpha',
      regex: true,
      path: 'src',
      glob: '*.ts',
    });
    expect(scoped.content[0]!.text).toContain('src/a.ts:1:');
    expect(scoped.content[0]!.text).toContain('src/a.ts:3:');
    expect(scoped.content[0]!.text).not.toContain('notes.md');
  });
});
