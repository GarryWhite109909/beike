import { createHash } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
vi.mock('server-only', () => ({}));
import type { AgentTool } from '@earendil-works/pi-agent-core';
import { buildSandboxFsTools, sandboxFsPromptBlock } from '@/lib/server/sandbox/agent-fs-tools';
import { SandboxError } from '@/lib/sandbox/errors';
import { MAX_TEXT_FILE_BYTES } from '@/lib/sandbox/types';
import type { SandboxService } from '@/lib/server/sandbox/service';

const ENV = '11111111-1111-4111-8111-111111111111';

type Result = {
  content: Array<{ type: string; text?: string }>;
  details?: Record<string, unknown>;
  isError?: boolean;
};

class FakeSandbox {
  files = new Map<string, string>();
  getCalls = 0;
  writes: Array<{ path: string; text: string }> = [];
  compares: Array<{ path: string; text: string; expectedHash: string }> = [];
  conflictOnce = false;
  failNextRead: unknown = undefined;

  async get(_id: string) {
    this.getCalls += 1;
    return { state: 'running' };
  }

  async listFiles(_id: string) {
    return [...this.files.entries()].map(([path, text]) => ({
      path,
      bytes: Buffer.byteLength(text, 'utf8'),
    }));
  }

  async readText(_id: string, path: string) {
    if (this.failNextRead !== undefined) {
      const failure = this.failNextRead;
      this.failNextRead = undefined;
      throw failure;
    }
    const value = this.files.get(path);
    if (value === undefined) {
      throw new SandboxError('SANDBOX_FILE_NOT_FOUND', 404, 'Project file not found.');
    }
    return value;
  }

  async writeText(_id: string, path: string, text: string) {
    this.files.set(path, text);
    this.writes.push({ path, text });
  }

  async compareAndWriteText(_id: string, path: string, text: string, expectedHash: string) {
    this.compares.push({ path, text, expectedHash });
    if (this.conflictOnce) {
      this.conflictOnce = false;
      throw new SandboxError(
        'SANDBOX_CONFLICT',
        409,
        'The file changed since it was read. Reload before saving.',
      );
    }
    const current = this.files.get(path);
    if (current === undefined) {
      throw new SandboxError('SANDBOX_FILE_NOT_FOUND', 404, 'Project file not found.');
    }
    const hash = createHash('sha256').update(current).digest('hex');
    if (hash !== expectedHash) {
      throw new SandboxError(
        'SANDBOX_CONFLICT',
        409,
        'The file changed since it was read. Reload before saving.',
      );
    }
    if (current === text) return false;
    this.files.set(path, text);
    return true;
  }
}

function toolsFor(fake: FakeSandbox, allowWrites: boolean) {
  const service = fake as unknown as SandboxService;
  const tools = buildSandboxFsTools(
    {
      sessionId: 'session-a',
      environmentId: ENV,
      allowWrites,
      resolveService: async () => service,
    },
    { allowWrites },
  );
  return Object.fromEntries(tools.map((tool) => [tool.name, tool])) as Record<string, AgentTool>;
}

async function run(tool: AgentTool, params: unknown, signal?: AbortSignal): Promise<Result> {
  return (await tool.execute('call-1', params as never, signal)) as unknown as Result;
}

function unwrapped(result: Result): string {
  const text = result.content[0]?.text ?? '';
  if (!text.startsWith('<untrusted-sandbox-')) return text;
  return text.split('\n').slice(2, -1).join('\n');
}

let fake: FakeSandbox;
beforeEach(() => {
  fake = new FakeSandbox();
});

describe('sandbox fs toolset composition', () => {
  it('grants only read/search tools in read-only scope', () => {
    const tools = toolsFor(fake, false);
    expect(Object.keys(tools).sort()).toEqual(['fs_glob', 'fs_grep', 'fs_list', 'fs_read']);
  });

  it('adds fs_write and fs_edit with an explicit write grant', () => {
    const tools = toolsFor(fake, true);
    expect(Object.keys(tools).sort()).toEqual([
      'fs_edit',
      'fs_glob',
      'fs_grep',
      'fs_list',
      'fs_read',
      'fs_write',
    ]);
    expect(tools.fs_write!.executionMode).toBe('sequential');
    expect(tools.fs_edit!.executionMode).toBe('sequential');
    expect(tools.fs_read!.executionMode).toBe('parallel');
  });
});

describe('fs_list', () => {
  it('lists direct children with folders first and scopes to a subdirectory', async () => {
    fake.files.set('README.md', '# hi');
    fake.files.set('src/app.ts', 'a');
    fake.files.set('src/lib/util.ts', 'b');
    fake.files.set('src/lib/deep/n.ts', 'c');
    const tools = toolsFor(fake, false);
    const root = await run(tools.fs_list!, {});
    expect(root.isError).toBeUndefined();
    const rootBody = JSON.parse(unwrapped(root)) as {
      path: string;
      entries: Array<{ name: string; type: string }>;
    };
    expect(rootBody.path).toBe('.');
    expect(rootBody.entries.map((entry) => entry.name + ':' + entry.type)).toEqual([
      'src/:dir',
      'README.md:file',
    ]);
    const scoped = await run(tools.fs_list!, { path: 'src' });
    const scopedBody = JSON.parse(unwrapped(scoped)) as {
      entries: Array<{ name: string; type: string }>;
    };
    expect(scopedBody.entries.map((entry) => entry.name + ':' + entry.type)).toEqual([
      'lib/:dir',
      'app.ts:file',
    ]);
    expect(JSON.parse(unwrapped(root)).entries[0].name).toBe('src/');
  });

  it('rejects traversal paths before listing', async () => {
    const tools = toolsFor(fake, false);
    const result = await run(tools.fs_list!, { path: '../etc' });
    expect(result.isError).toBe(true);
  });
});

describe('fs_read', () => {
  it('can page through a minified file and repair a saved syntax error in place', async () => {
    const tools = toolsFor(fake, true);
    const path = 'demo.mjs';
    const content = ' '.repeat(34_000) + 'const n = ;';
    const saved = await run(tools.fs_write!, { path, content });
    expect(unwrapped(saved)).toContain('line 1, column 34011');
    const head = await run(tools.fs_read!, { path });
    expect(unwrapped(head)).toContain('offset=1, column=');
    const next = (head.details as { next: { offset: number; column: number } }).next;
    const tail = await run(tools.fs_read!, { path, ...next });
    expect(unwrapped(tail)).toContain('const n = ;');
    const fixed = await run(tools.fs_edit!, { path, oldText: '= ;', newText: '= 3;' });
    expect(unwrapped(fixed)).not.toContain('Syntax check');
    expect(fake.files.get(path)).toContain('const n = 3;');
  });

  it('pages with line numbers and records the version for later edits', async () => {
    fake.files.set('a.ts', 'one\ntwo\nthree');
    const tools = toolsFor(fake, true);
    const result = await run(tools.fs_read!, { path: 'a.ts', offset: 2, limit: 1 });
    expect(result.isError).toBeUndefined();
    const text = unwrapped(result);
    expect(text.startsWith('a.ts (3 lines, 13 bytes)')).toBe(true);
    expect(text).toContain('2| two');
    expect(text).toContain('[truncated; continue with offset=3]');
    expect(result.details).toMatchObject({ path: 'a.ts', offset: 2, lines: 1, truncated: true });
    const edit = await run(tools.fs_edit!, {
      path: 'a.ts',
      oldText: 'two',
      newText: 'TWO',
    });
    expect(edit.isError).toBeUndefined();
    expect(fake.files.get('a.ts')).toBe('one\nTWO\nthree');
  });

  it('renders notebook cells while keeping the raw file hash for edits', async () => {
    const notebook = {
      cells: [
        {
          cell_type: 'code',
          source: 'print(1)',
          outputs: [{ output_type: 'stream', text: '1' }],
        },
      ],
    };
    fake.files.set('demo.ipynb', JSON.stringify(notebook));
    const tools = toolsFor(fake, true);
    const result = await run(tools.fs_read!, { path: 'demo.ipynb' });
    const text = unwrapped(result);
    expect(text).toContain('# %% Cell 1 [code]');
    expect(text).toContain('print(1)');
    expect(text).toContain('1');
    expect(result.details).toMatchObject({ rendered: 'notebook' });
    const edit = await run(tools.fs_edit!, {
      path: 'demo.ipynb',
      oldText: 'print(1)',
      newText: 'print(2)',
    });
    expect(edit.isError).toBeUndefined();
    expect(fake.files.get('demo.ipynb')).toContain('print(2)');
  });

  it('returns a readable error for missing files', async () => {
    const tools = toolsFor(fake, false);
    const result = await run(tools.fs_read!, { path: 'missing.ts' });
    expect(result.isError).toBe(true);
    expect(result.content[0]!.text).toContain('File not found: missing.ts');
  });
});

describe('fs_write and fs_edit', () => {
  it('requires a read before overwriting an existing file and creates new files directly', async () => {
    fake.files.set('old.ts', 'hello');
    const tools = toolsFor(fake, true);
    const refused = await run(tools.fs_write!, { path: 'old.ts', content: 'new' });
    expect(refused.isError).toBe(true);
    expect(refused.content[0]!.text).toContain('before overwriting or editing');
    expect(fake.files.get('old.ts')).toBe('hello');

    const created = await run(tools.fs_write!, { path: 'src/new.ts', content: 'fresh' });
    expect(created.isError).toBeUndefined();
    expect(fake.files.get('src/new.ts')).toBe('fresh');
    expect(fake.writes).toEqual([{ path: 'src/new.ts', text: 'fresh' }]);
    expect(unwrapped(created)).toContain('Saved src/new.ts');

    const read = await run(tools.fs_read!, { path: 'old.ts' });
    expect(read.isError).toBeUndefined();
    const overwritten = await run(tools.fs_write!, { path: 'old.ts', content: 'new' });
    expect(overwritten.isError).toBeUndefined();
    expect(fake.files.get('old.ts')).toBe('new');
    expect(fake.compares).toHaveLength(1);
    expect(fake.compares[0]!.expectedHash).toBe(createHash('sha256').update('hello').digest('hex'));
  });

  it('edits after reading, requires unique matches and supports replaceAll', async () => {
    fake.files.set('a.ts', 'one two two three');
    const tools = toolsFor(fake, true);
    const noRead = await run(tools.fs_edit!, { path: 'a.ts', oldText: 'two', newText: 'TWO' });
    expect(noRead.isError).toBe(true);
    expect(noRead.content[0]!.text).toContain('before overwriting or editing');

    await run(tools.fs_read!, { path: 'a.ts' });
    const ambiguous = await run(tools.fs_edit!, { path: 'a.ts', oldText: 'two', newText: 'TWO' });
    expect(ambiguous.isError).toBe(true);
    expect(ambiguous.content[0]!.text).toContain('matched 2 times');
    expect(fake.files.get('a.ts')).toBe('one two two three');

    const replaced = await run(tools.fs_edit!, {
      path: 'a.ts',
      oldText: 'two',
      newText: 'TWO',
      replaceAll: true,
    });
    expect(replaced.isError).toBeUndefined();
    expect(fake.files.get('a.ts')).toBe('one TWO TWO three');
    expect(unwrapped(replaced)).toContain('replaced 2 occurrence(s)');

    const missing = await run(tools.fs_edit!, { path: 'a.ts', oldText: 'zzz', newText: 'x' });
    expect(missing.isError).toBe(true);
    expect(missing.content[0]!.text).toContain('oldText was not found');
  });

  it('rejects a stale read and clears the recorded version', async () => {
    fake.files.set('a.ts', 'alpha');
    const tools = toolsFor(fake, true);
    await run(tools.fs_read!, { path: 'a.ts' });
    fake.files.set('a.ts', 'alpha changed outside');
    const stale = await run(tools.fs_edit!, { path: 'a.ts', oldText: 'alpha', newText: 'A' });
    expect(stale.isError).toBe(true);
    expect(stale.content[0]!.text).toContain('changed after it was read');
    const retry = await run(tools.fs_edit!, { path: 'a.ts', oldText: 'alpha', newText: 'A' });
    expect(retry.isError).toBe(true);
    expect(retry.content[0]!.text).toContain('before overwriting or editing');
  });

  it('maps a compare-and-write race to a stale-read error', async () => {
    fake.files.set('a.ts', 'alpha');
    const tools = toolsFor(fake, true);
    await run(tools.fs_read!, { path: 'a.ts' });
    fake.conflictOnce = true;
    const conflict = await run(tools.fs_edit!, { path: 'a.ts', oldText: 'alpha', newText: 'A' });
    expect(conflict.isError).toBe(true);
    expect(conflict.content[0]!.text).toContain('changed after it was read');
    expect(fake.files.get('a.ts')).toBe('alpha');
    const after = await run(tools.fs_edit!, { path: 'a.ts', oldText: 'alpha', newText: 'A' });
    expect(after.isError).toBe(true);
    expect(after.content[0]!.text).toContain('before overwriting or editing');
  });

  it('rejects writes over the 1 MiB sandbox text limit', async () => {
    const tools = toolsFor(fake, true);
    const result = await run(tools.fs_write!, {
      path: 'big.txt',
      content: 'x'.repeat(MAX_TEXT_FILE_BYTES + 1),
    });
    expect(result.isError).toBe(true);
    expect(result.content[0]!.text).toContain('limited to 1 MiB');
    expect(fake.writes).toEqual([]);
  });

  it('keeps CRLF line endings when editing with LF oldText', async () => {
    fake.files.set('win.txt', 'a\r\nb\r\nc\r\n');
    const tools = toolsFor(fake, true);
    await run(tools.fs_read!, { path: 'win.txt' });
    const result = await run(tools.fs_edit!, {
      path: 'win.txt',
      oldText: 'a\nb',
      newText: 'A\nB',
    });
    expect(result.isError).toBeUndefined();
    expect(fake.files.get('win.txt')).toBe('A\r\nB\r\nc\r\n');
  });
});

describe('fs_grep and fs_glob', () => {
  beforeEach(() => {
    fake.files.set('src/a.ts', 'const alpha = 1;\nconst Beta = 2;');
    fake.files.set('src/b.ts', 'nothing here');
    fake.files.set('docs/c.md', 'alpha');
    fake.files.set('README.md', 'alpha');
  });

  it('finds literal matches with path, glob and case filters', async () => {
    const tools = toolsFor(fake, false);
    const all = await run(tools.fs_grep!, { pattern: 'alpha' });
    const text = unwrapped(all);
    expect(text).toContain('docs/c.md:1: alpha');
    expect(text).toContain('README.md:1: alpha');
    expect(text).toContain('src/a.ts:1: const alpha = 1;');
    expect(all.details).toMatchObject({ matches: 3, truncated: false });

    const caseInsensitive = await run(tools.fs_grep!, { pattern: 'beta', ignoreCase: true });
    expect(unwrapped(caseInsensitive)).toContain('src/a.ts:2: const Beta = 2;');

    const globbed = await run(tools.fs_grep!, { pattern: 'alpha', glob: '*.ts' });
    expect(unwrapped(globbed)).toContain('src/a.ts:1:');
    expect(unwrapped(globbed)).not.toContain('README.md');

    const scoped = await run(tools.fs_grep!, { pattern: 'alpha', path: 'docs' });
    expect(unwrapped(scoped)).toBe('docs/c.md:1: alpha');

    const none = await run(tools.fs_grep!, { pattern: 'zzz' });
    expect(unwrapped(none)).toBe('No matches.');
  });

  it('skips oversized files with an explicit note', async () => {
    fake.files.set('big.txt', 'alpha' + 'x'.repeat(MAX_TEXT_FILE_BYTES));
    const tools = toolsFor(fake, false);
    const result = await run(tools.fs_grep!, { pattern: 'alpha', path: 'big.txt' });
    expect(unwrapped(result)).toContain('No matches.');
    expect(unwrapped(result)).toContain('skipped 1 binary, oversized or unreadable file(s)');
    expect(result.details).toMatchObject({ skipped: 1 });
  });

  it('supports JavaScript regular expressions when regex is true', async () => {
    const tools = toolsFor(fake, false);
    const literal = await run(tools.fs_grep!, { pattern: 'const [A-Za-z]+' });
    expect(unwrapped(literal)).toBe('No matches.');
    const regex = await run(tools.fs_grep!, { pattern: 'const[ ]+[A-Za-z]+', regex: true });
    expect(unwrapped(regex)).toContain('src/a.ts:1: const alpha = 1;');
    const insensitive = await run(tools.fs_grep!, {
      pattern: 'BETA[ ]*=',
      regex: true,
      ignoreCase: true,
    });
    expect(unwrapped(insensitive)).toContain('src/a.ts:2: const Beta = 2;');
    const invalid = await run(tools.fs_grep!, { pattern: '[', regex: true });
    expect(invalid.isError).toBe(true);
    expect(invalid.content[0]!.text).toContain('Invalid regular expression');
  });

  it('matches globs by basename or full relative path', async () => {
    const tools = toolsFor(fake, false);
    const ts = await run(tools.fs_glob!, { pattern: '**/*.ts' });
    expect(unwrapped(ts).split('\n')).toEqual(['src/a.ts', 'src/b.ts']);
    const md = await run(tools.fs_glob!, { pattern: '*.md' });
    expect(unwrapped(md).split('\n')).toEqual(['README.md', 'docs/c.md']);
    const scoped = await run(tools.fs_glob!, { pattern: '**/*.ts', path: 'src' });
    expect(unwrapped(scoped).split('\n')).toEqual(['src/a.ts', 'src/b.ts']);
    const none = await run(tools.fs_glob!, { pattern: '*.py' });
    expect(unwrapped(none)).toBe('No files match.');
  });
});

describe('authorization and failures', () => {
  it('rechecks the environment on every call and surfaces grant errors', async () => {
    fake.files.set('a.ts', 'alpha');
    const service = fake as unknown as SandboxService;
    const tools = buildSandboxFsTools(
      {
        sessionId: 'session-a',
        environmentId: ENV,
        resolveService: async () => service,
      },
      { allowWrites: false },
    );
    const read = tools.find((tool) => tool.name === 'fs_read')!;
    await run(read, { path: 'a.ts' });
    await run(read, { path: 'a.ts' });
    expect(fake.getCalls).toBe(2);

    const expired = buildSandboxFsTools(
      {
        sessionId: 'session-a',
        environmentId: ENV,
        resolveService: async () => {
          throw new SandboxError(
            'SANDBOX_GRANT_EXPIRED',
            403,
            'Sandbox access expired or was revoked.',
          );
        },
      },
      { allowWrites: false },
    ).find((tool) => tool.name === 'fs_read')!;
    const result = await run(expired, { path: 'a.ts' });
    expect(result.isError).toBe(true);
    expect(result.content[0]!.text).toContain('expired or was revoked');
    expect(result.details).toMatchObject({ code: 'SANDBOX_GRANT_EXPIRED' });
  });

  it('does not leak unexpected error messages', async () => {
    fake.files.set('a.ts', 'alpha');
    fake.failNextRead = new Error('secret internal transport detail');
    const tools = toolsFor(fake, false);
    const result = await run(tools.fs_read!, { path: 'a.ts' });
    expect(result.isError).toBe(true);
    expect(result.content[0]!.text).toBe(
      'Sandbox file operation could not be completed. Check the environment state and retry.',
    );
    expect(result.content[0]!.text).not.toContain('secret');
  });
});

describe('sandboxFsPromptBlock', () => {
  it('describes only the granted capabilities', () => {
    const readOnly = sandboxFsPromptBlock({ allowWrites: false, allowCommands: false });
    expect(readOnly).toContain('fs_list, fs_read, fs_grep and fs_glob (read-only grant)');
    expect(readOnly).not.toContain('fs_write');
    expect(readOnly).not.toContain('sandbox_run');
    const full = sandboxFsPromptBlock({ allowWrites: true, allowCommands: true });
    expect(full).toContain('fs_write, fs_edit');
    expect(full).toContain('sandbox_run');
    expect(full).toContain('/home/user/project');
  });
});
