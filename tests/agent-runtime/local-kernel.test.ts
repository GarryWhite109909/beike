import { afterEach, describe, expect, it, vi } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { buildLocalKernelTool, resetLocalKernelsForTests } from '@/lib/server/agent-runtime/local-kernel';
import {
  grantLocalTerminalTrust,
  resetLocalTerminalTrust,
} from '@/lib/server/agent-runtime/local-terminal';

afterEach(async () => {
  await resetLocalKernelsForTests();
  resetLocalTerminalTrust();
  vi.unstubAllEnvs();
});

type KernelTool = {
  name: string;
  execute: (
    id: string,
    params: Record<string, unknown>,
  ) => Promise<{ content: Array<{ text?: string }>; isError?: boolean; details?: unknown }>;
};

function textOf(result: { content: Array<{ text?: string }> }): string {
  return result.content[0]?.text ?? '';
}

describe('local persistent kernel', () => {
  it('is only registered on the desktop runtime', () => {
    vi.stubEnv('BEIKE_DESKTOP_TOOLS', undefined);
    expect(buildLocalKernelTool('no-runtime')).toBeNull();
  });

  it.runIf(process.platform === 'win32')(
    'keeps Node state across calls, survives errors, supports top-level await and resets',
    async () => {
      const root = mkdtempSync(resolve(tmpdir(), 'kernel-node-'));
      try {
        mkdirSync(resolve(root, 'python'));
        writeFileSync(resolve(root, 'python', 'python.exe'), '');
        writeFileSync(resolve(root, 'ApproveCommand.exe'), '');
        vi.stubEnv('BEIKE_DESKTOP_TOOLS', root);
        vi.stubEnv('BEIKE_WORKSPACES', root);
        vi.stubEnv('OWNER_SINGLE_USER', 'true');
        vi.stubEnv('HOSTNAME', '127.0.0.1');
        grantLocalTerminalTrust('node-session');
        const tool = buildLocalKernelTool('node-session') as unknown as KernelTool;
        expect(tool.name).toBe('local_repl');
        const run = (params: Record<string, unknown>) => tool.execute('call', params);

        const first = await run({
          engine: 'node',
          purpose: '计算',
          code: 'const answer = 6 * 7; console.log("hello"); answer',
        });
        expect(first.isError).toBeUndefined();
        expect(textOf(first)).toContain('"stdout":"hello"');
        expect(textOf(first)).toContain('"result":"42"');

        const second = await run({ engine: 'node', purpose: '继续', code: 'answer + 1' });
        expect(textOf(second)).toContain('"result":"43"');

        const failed = await run({
          engine: 'node',
          purpose: '出错',
          code: 'throw new Error("boom")',
        });
        expect(failed.isError).toBe(true);
        expect(textOf(failed)).toContain('boom');

        const stillAlive = await run({ engine: 'node', purpose: '仍存活', code: 'answer' });
        expect(stillAlive.isError).toBeUndefined();
        expect(textOf(stillAlive)).toContain('"result":"42"');

        const awaited = await run({
          engine: 'node',
          purpose: '异步',
          code: 'await Promise.resolve(5 * 2)',
        });
        expect(textOf(awaited)).toContain('"result":"10"');

        const reset = await run({ engine: 'node', action: 'reset' });
        expect(reset.isError).toBeUndefined();
        expect(textOf(reset)).toContain('kernel reset');

        const fresh = await run({ engine: 'node', purpose: '新进程', code: 'typeof answer' });
        expect(textOf(fresh)).toContain('"result":"undefined"');
      } finally {
        await resetLocalKernelsForTests();
        rmSync(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
      }
    },
    30000,
  );

  const app = resolve('output/desktop-check/app');
  it.runIf(process.platform === 'win32' && existsSync(resolve(app, 'python', 'python.exe')))(
    'keeps Python state across calls with stdout capture and resets',
    async () => {
      const root = mkdtempSync(resolve(tmpdir(), 'kernel-python-'));
      try {
        vi.stubEnv('BEIKE_DESKTOP_TOOLS', app);
        vi.stubEnv('BEIKE_WORKSPACES', root);
        vi.stubEnv('OWNER_SINGLE_USER', 'true');
        vi.stubEnv('HOSTNAME', '127.0.0.1');
        grantLocalTerminalTrust('python-session');
        const tool = buildLocalKernelTool('python-session') as unknown as KernelTool;
        const run = (params: Record<string, unknown>) => tool.execute('call', params);

        const first = await run({
          engine: 'python',
          purpose: '计算',
          code: 'value = 40 + 2\nprint("hi")\nvalue',
        });
        expect(first.isError).toBeUndefined();
        expect(textOf(first)).toContain('"stdout":"hi');
        expect(textOf(first)).toContain('"result":"42"');

        const second = await run({ engine: 'python', purpose: '继续', code: 'value + 1' });
        expect(textOf(second)).toContain('"result":"43"');

        const failed = await run({
          engine: 'python',
          purpose: '出错',
          code: 'raise ValueError("boom")',
        });
        expect(failed.isError).toBe(true);
        expect(textOf(failed)).toContain('ValueError');
        expect(textOf(failed)).toContain('boom');

        const stillAlive = await run({ engine: 'python', purpose: '仍存活', code: 'value' });
        expect(textOf(stillAlive)).toContain('"result":"42"');

        await run({ engine: 'python', action: 'reset' });
        const fresh = await run({ engine: 'python', purpose: '新进程', code: '"value" in globals()' });
        expect(textOf(fresh)).toContain('"result":"False"');
      } finally {
        await resetLocalKernelsForTests();
        rmSync(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
      }
    },
    30000,
  );
});
