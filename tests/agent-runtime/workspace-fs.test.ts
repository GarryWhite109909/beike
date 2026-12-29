import { mkdirSync, mkdtempSync, rmSync, writeFileSync, symlinkSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  buildWorkspaceFsTools,
  resolveWorkspacePath,
} from '@/lib/server/agent-runtime/workspace-fs';

let root: string | undefined;
afterEach(() => {
  if (root) rmSync(root, { recursive: true, force: true });
  root = undefined;
});

function makeTools() {
  root = mkdtempSync(join(tmpdir(), 'zhixu-ws-'));
  const tools = buildWorkspaceFsTools({ sessionId: 's1', workspaceRoot: root });
  const byName = new Map(tools.map((tool) => [tool.name, tool]));
  const run = async (name: string, params: unknown) => {
    const tool = byName.get(name!);
    if (!tool) throw new Error('missing tool ' + name);
    return (
      tool as unknown as {
        execute: (
          id: string,
          p: unknown,
          s?: AbortSignal,
        ) => Promise<{ content: { text: string }[]; details: unknown; isError?: boolean }>;
      }
    ).execute('call', params);
  };
  return { root, tools, byName, run };
}

const textOf = (result: { content: { text: string }[] }) => result.content[0]!.text;

describe('workspace file tools', () => {
  it('reads long lines without repeating a cursor, dropping Unicode or changing hash anchors', async () => {
    const { root, run } = makeTools();
    const line = 'a'.repeat(29_987) + '🥝' + '汉'.repeat(45_000);
    writeFileSync(join(root, 'long.txt'), line + '\nend');
    let cursor: { offset: number; column?: number } | undefined = { offset: 1 };
    let joined = '';
    const anchors = new Set<string>();
    for (let turn = 0; cursor && turn < 8; turn++) {
      const result = await run('fs_read', { path: 'long.txt', hashline: true, ...cursor });
      const body = textOf(result);
      expect(Buffer.byteLength(body)).toBeLessThan(64_000);
      const row = /^1\|([a-f0-9]+)\| (.*)$/m.exec(body);
      if (row) {
        anchors.add(row[1]!);
        expect(row[2]).not.toMatch(/[\uD800-\uDBFF]$/);
        joined += row[2];
      }
      cursor = (result.details as { next?: typeof cursor }).next;
      if (!cursor) expect(body).toContain('| end');
    }
    expect(cursor).toBeUndefined();
    expect(joined).toBe(line);
    expect(anchors.size).toBe(1);
  });

  it('returns syntax locations for the saved version and accepts a repair without rereading', async () => {
    const { run } = makeTools();
    const path = 'scene.html';
    const written = await run('fs_write', { path, content: '<body>\n<script>const v = ;</script></body>' });
    expect(textOf(written)).toContain('line 2, column 19');
    expect(written.isError).toBeFalsy();
    const fixed = await run('fs_edit', { path, oldText: 'v = ;', newText: 'v = 2;' });
    expect(textOf(fixed)).not.toContain('Syntax check');
    const read = await run('fs_read', { path, hashline: true });
    const startHash = /2\|([a-f0-9]+)\|/.exec(textOf(read))![1];
    const edited = await run('fs_edit_hashline', { path, startLine: 2, startHash, newText: '<script>let x = ;</script>' });
    expect(textOf(edited)).toContain('line 2');
  });

  it('uses a larger read window on large-context models while keeping the normal cap', async () => {
    root = mkdtempSync(join(tmpdir(), 'zhixu-ws-'));
    writeFileSync(
      join(root, 'big.txt'),
      Array.from({ length: 1200 }, (_, i) => `line ${i + 1}`).join('\n'),
    );
    const read = async (largeContext: boolean, params: Record<string, unknown> = {}) => {
      const tools = buildWorkspaceFsTools({
        sessionId: 's1',
        workspaceRoot: root!,
        ...(largeContext ? { largeContext: true } : {}),
      });
      const tool = tools.find((item) => item.name === 'fs_read')!;
      return (await tool.execute('call', { path: 'big.txt', ...params })) as unknown as {
        details: { lines: number; truncated: boolean };
      };
    };
    expect((await read(false)).details).toMatchObject({ lines: 300, truncated: true });
    expect((await read(false, { limit: 2000 })).details).toMatchObject({
      lines: 1000,
      truncated: true,
    });
    expect((await read(true)).details).toMatchObject({ lines: 600, truncated: true });
    expect((await read(true, { limit: 2000 })).details).toMatchObject({
      lines: 1200,
      truncated: false,
    });
  });

  it('shares write locks across agents without sharing read versions and inserts dollar signs literally', async () => {
    const { root } = makeTools();
    const deps = {
      sessionId: 'same',
      workspaceRoot: root,
      writeQueues: new Map<string, Promise<void>>(),
    };
    const agent = () => {
      const tools = buildWorkspaceFsTools(deps);
      return (name: string, args: Record<string, string>, signal?: AbortSignal) =>
        tools.find((t) => t.name === name)!.execute('call', args, signal);
    };
    const parent = agent(),
      child = agent();
    const path = 'totals.js';
    await parent('fs_write', { path, content: 'answer' });
    await expect(child('fs_write', { path, content: 'replacement' })).rejects.toThrow(/fs_read/);
    await child('fs_read', { path });
    const edit = parent('fs_edit', { path, oldText: 'answer', newText: '$& $$' });
    expect(deps.writeQueues.size).toBe(1);
    const replace = child('fs_write', { path, content: 'replacement' });
    const [first, second] = await Promise.allSettled([edit, replace]);
    expect(first.status).toBe('fulfilled');
    expect(second).toMatchObject({
      status: 'rejected',
      reason: expect.objectContaining({
        message: expect.stringContaining('changed after it was read'),
      }),
    });
    expect(JSON.stringify(await parent('fs_read', { path }))).toContain('$& $$');
    await expect(
      child('fs_write', { path: 'stopped.txt', content: 'later' }, AbortSignal.abort()),
    ).rejects.toThrow();
    expect(existsSync(join(root, 'stopped.txt'))).toBe(false);
    expect(deps.writeQueues.size).toBe(0);
  });
  it('writes, reads with line numbers and pages long files', async () => {
    const { run, root } = makeTools();
    const saved = await run('fs_write', { path: 'src/app.js', content: 'line1\nline2\nline3\n' });
    expect(textOf(saved)).toContain('Saved src/app.js');
    expect(existsSync(join(root!, 'src', 'app.js'))).toBe(true);
    const read = await run('fs_read', { path: 'src/app.js', offset: 2, limit: 1 });
    expect(textOf(read)).toContain('2| line2');
    expect(textOf(read)).toContain('continue with offset=3');
    expect((read.details as { totalLines: number }).totalLines).toBe(4);
  });

  it('edits exact text, rejects ambiguous matches, and supports replaceAll', async () => {
    const { run } = makeTools();
    await run('fs_write', { path: 'a.txt', content: 'hello world hello' });
    await run('fs_read', { path: 'a.txt' });
    await expect(
      run('fs_edit', { path: 'a.txt', oldText: 'hello', newText: 'hi' }),
    ).rejects.toThrow(/matched 2 times/);
    await run('fs_edit', { path: 'a.txt', oldText: 'hello', newText: 'hi', replaceAll: true });
    const read = await run('fs_read', { path: 'a.txt' });
    expect(textOf(read)).toContain('1| hi world hi');
    await expect(
      run('fs_edit', { path: 'a.txt', oldText: 'missing', newText: 'x' }),
    ).rejects.toThrow(/not found/);
  });

  it('lists directories, searches literal text and matches globs while skipping dependency folders', async () => {
    const { run } = makeTools();
    await run('fs_write', {
      path: 'src/main.js',
      content: 'const Magic = 1;\nconsole.log(Magic);',
    });
    await run('fs_write', { path: 'README.md', content: '# readme\nmagic here' });
    await run('fs_write', { path: 'node_modules/pkg/index.js', content: 'magic' });
    const list = await run('fs_list', {});
    expect(textOf(list)).toContain('README.md');
    expect(textOf(list)).not.toContain('node_modules');
    const grep = await run('fs_grep', { pattern: 'magic', ignoreCase: true, glob: '**/*.md' });
    expect(textOf(grep)).toContain('README.md:2: magic here');
    expect(textOf(grep)).not.toContain('node_modules');
    const glob = await run('fs_glob', { pattern: '**/*.js' });
    expect(textOf(glob)).toContain('src/main.js');
    expect(textOf(glob)).not.toContain('node_modules');
  });

  it('respects root and nested .gitignore rules in grep and glob while keeping negations', async () => {
    const { root, run } = makeTools();
    writeFileSync(
      join(root!, '.gitignore'),
      ['ignored.txt', '*.log', '!keep.log', 'ignored-dir/', 'build/**'].join('\n'),
    );
    writeFileSync(join(root!, 'kept.txt'), 'needle kept');
    writeFileSync(join(root!, 'ignored.txt'), 'needle ignored');
    writeFileSync(join(root!, 'debug.log'), 'needle log');
    writeFileSync(join(root!, 'keep.log'), 'needle keep-log');
    mkdirSync(join(root!, 'ignored-dir'), { recursive: true });
    writeFileSync(join(root!, 'ignored-dir', 'inside.txt'), 'needle inside ignored dir');
    mkdirSync(join(root!, 'build', 'out'), { recursive: true });
    writeFileSync(join(root!, 'build', 'out', 'bundle.js'), 'needle build artifact');
    mkdirSync(join(root!, 'src', 'nested'), { recursive: true });
    writeFileSync(join(root!, 'src', 'nested', '.gitignore'), 'local.txt\n');
    writeFileSync(join(root!, 'src', 'nested', 'local.txt'), 'needle nested ignored');
    writeFileSync(join(root!, 'src', 'nested', 'kept.js'), 'needle nested kept');

    const grep = await run('fs_grep', { pattern: 'needle' });
    const grepText = textOf(grep);
    expect(grepText).toContain('kept.txt:1: needle kept');
    expect(grepText).toContain('keep.log:1: needle keep-log');
    expect(grepText).toContain('src/nested/kept.js:1: needle nested kept');
    expect(grepText).not.toContain('ignored.txt');
    expect(grepText).not.toContain('debug.log');
    expect(grepText).not.toContain('ignored-dir');
    expect(grepText).not.toContain('bundle.js');
    expect(grepText).not.toContain('local.txt');

    const glob = await run('fs_glob', { pattern: '**/*' });
    const globText = textOf(glob);
    expect(globText).toContain('kept.txt');
    expect(globText).toContain('keep.log');
    expect(globText).toContain('src/nested/kept.js');
    expect(globText).not.toContain('ignored.txt');
    expect(globText).not.toContain('ignored-dir/inside.txt');
    expect(globText).not.toContain('build/out/bundle.js');
    expect(globText).not.toContain('src/nested/local.txt');
  });

  it('rejects paths escaping the workspace and symlink escapes', async () => {
    const { root } = makeTools();
    expect(() => resolveWorkspacePath(root!, '../outside.txt')).toThrow(/escapes/);
    expect(() => resolveWorkspacePath(root!, 'C:/Windows/win.ini')).toThrow(/relative/);
    const outside = mkdtempSync(join(tmpdir(), 'zhixu-out-'));
    try {
      writeFileSync(join(outside, 'secret.txt'), 'x');
      const link = join(root!, 'link');
      try {
        symlinkSync(outside, link, 'junction');
      } catch {
        return;
      }
      expect(() => resolveWorkspacePath(root!, 'link/secret.txt')).toThrow(/escapes/);
    } finally {
      rmSync(outside, { recursive: true, force: true });
    }
  });

  it('rejects binary reads and reports missing targets clearly', async () => {
    const { run, root } = makeTools();
    writeFileSync(join(root!, 'bin.dat'), Buffer.from([0, 1, 2, 3]));
    await expect(run('fs_read', { path: 'bin.dat' })).rejects.toThrow(/Binary file/);
    await expect(
      run('fs_edit', { path: 'missing.txt', oldText: 'a', newText: 'b' }),
    ).rejects.toThrow();
  });

  it('requires a fresh read before overwriting and rejects stale edits', async () => {
    const { run, root } = makeTools();
    writeFileSync(join(root!, 'existing.txt'), 'original');
    await expect(run('fs_write', { path: 'existing.txt', content: 'replacement' })).rejects.toThrow(
      /fs_read before/,
    );

    await run('fs_read', { path: 'existing.txt' });
    writeFileSync(join(root!, 'existing.txt'), 'changed externally');
    await expect(
      run('fs_edit', { path: 'existing.txt', oldText: 'changed', newText: 'edited' }),
    ).rejects.toThrow(/changed after it was read/);
  });

  it('excludes common credentials and private keys from reads and searches', async () => {
    const { run, root } = makeTools();
    writeFileSync(join(root!, '.env.local'), 'API_TOKEN=secret-value');
    writeFileSync(join(root!, 'private.pem'), 'private-key-material');
    writeFileSync(join(root!, 'safe.txt'), 'ordinary-value');
    const listing = textOf(await run('fs_list', {}));
    expect(listing).toContain('safe.txt');
    expect(listing).not.toContain('.env.local');
    expect(listing).not.toContain('private.pem');
    await expect(run('fs_read', { path: '.env.local' })).rejects.toThrow(/excluded/);
    await expect(run('fs_read', { path: 'private.pem' })).rejects.toThrow(/excluded/);
    const grep = await run('fs_grep', { pattern: 'secret-value' });
    expect(textOf(grep)).toBe('No matches.');
    const glob = await run('fs_glob', { pattern: '**/*' });
    expect(textOf(glob)).not.toContain('.env.local');
    expect(textOf(glob)).not.toContain('private.pem');
  });
});
