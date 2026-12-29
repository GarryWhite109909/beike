import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Type } from 'typebox';
import type { AgentTool } from '@earendil-works/pi-agent-core';
import { buildRunCodeTool, runCodePromptBlock } from '@/lib/server/agent-runtime/ptc-tools';
import {
  bindNestedTools,
  type NestedTools,
  type Orchestrator,
} from '@/lib/agent/runtime/nested-tools';

let ws: string | undefined;
afterEach(() => {
  if (ws) rmSync(ws, { recursive: true, force: true });
  ws = undefined;
});

const fakeTool = (
  name: string,
  fn: (args: Record<string, unknown>) => Promise<unknown> | unknown,
) =>
  ({
    name,
    label: name,
    description: name,
    execute: async (_id: string, args: unknown) => {
      const value = await fn(args as Record<string, unknown>);
      return {
        content: [
          { type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value) },
        ],
      };
    },
  }) as unknown as AgentTool;

function executeBoundRunCode(runCode: AgentTool, tools: AgentTool[]) {
  const callable = tools.filter((tool) => !['run_code', 'ask_user'].includes(tool.name));
  const nested: NestedTools = {
    names: callable.map((tool) => tool.name),
    call: async (name, args, signal) => {
      const target = callable.find((tool) => tool.name === name);
      if (!target) {
        return {
          content: [{ type: 'text' as const, text: `Unknown or unavailable tool: ${name}` }],
          details: {},
          isError: true,
        };
      }
      try {
        return (await target.execute(`test_${name}`, args as never, signal)) as Awaited<
          ReturnType<NestedTools['call']>
        >;
      } catch (error) {
        return {
          content: [
            { type: 'text' as const, text: error instanceof Error ? error.message : String(error) },
          ],
          details: {},
          isError: true,
        };
      }
    },
  };
  const bind = (runCode as Orchestrator)[bindNestedTools];
  if (!bind) throw new Error('Missing nested-tool binder.');
  return bind(nested);
}

describe('run_code PTC tool', () => {
  it('works before other tools have created the session directory', async () => {
    ws = mkdtempSync(join(tmpdir(), 'zhixu-ptc-test-'));
    const tool = buildRunCodeTool({ workspaceRoot: join(ws, 'new-session') });
    const execute = executeBoundRunCode(tool, [fakeTool('count', () => 42)]);
    const out = await execute('first', { code: "return await tools.call('count', {});" });
    expect(out.details).toMatchObject({ ok: true, toolCalls: 1 });
  });

  it('orchestrates tools via tools.call and returns logs and result', async () => {
    ws = mkdtempSync(join(tmpdir(), 'zhixu-ptc-test-'));
    const tools = [
      fakeTool('add', (args) => Number(args.a) + Number(args.b)),
      fakeTool('echo', (args) => 'echo:' + String(args.text)),
      fakeTool('ask_user', () => 'should not be available'),
    ];
    const runCode = buildRunCodeTool({
      workspaceRoot: ws,
    });
    const execute = executeBoundRunCode(runCode, tools) as unknown as (
      id: string,
      p: unknown,
      s?: AbortSignal,
    ) => Promise<{ content: { text: string }[]; details: unknown; isError?: boolean }>;
    const out = await execute('c1', {
      code: `
        const names = tools.names;
        const sum = await tools.call('add', { a: 2, b: 3 });
        const echoed = await tools.call('echo', { text: 'val=' + sum });
        console.log('names:', names.join(','));
        return { sum, echoed };
      `,
    });
    expect(out.isError).toBeUndefined();
    expect(out.content[0]!.text).toContain('run_code completed');
    expect(out.content[0]!.text).toContain('names: add,echo');
    expect(out.content[0]!.text).toContain('"sum":"5"');
    expect(out.details).toMatchObject({ ok: true, toolCalls: 2 });
    expect(runCodePromptBlock()).toContain('tools.call');
  });

  it('persists bounded session state across run_code invocations', async () => {
    ws = mkdtempSync(join(tmpdir(), 'zhixu-ptc-test-'));
    const runCode = buildRunCodeTool({ workspaceRoot: ws });
    const execute = executeBoundRunCode(runCode, []) as unknown as (
      id: string,
      p: unknown,
    ) => Promise<{ content: { text: string }[]; isError?: boolean }>;
    const saved = await execute('save', {
      code: "await tools.store('findings', { passed: 3, next: 'test' }); return 'saved';",
    });
    expect(saved.isError).toBeUndefined();
    const loaded = await execute('load', {
      code: "return await tools.load('findings');",
    });
    expect(loaded.isError).toBeUndefined();
    expect(loaded.content[0]!.text).toContain('"passed":3');
    expect(existsSync(join(ws, '.zhixu', 'ptc-store.json'))).toBe(true);
    expect(JSON.parse(readFileSync(join(ws, '.zhixu', 'ptc-store.json'), 'utf8'))).toMatchObject({
      findings: { passed: 3 },
    });
  });

  it('reports script errors and unavailable tools without crashing', async () => {
    ws = mkdtempSync(join(tmpdir(), 'zhixu-ptc-test-'));
    const runCode = buildRunCodeTool({
      workspaceRoot: ws,
    });
    const execute = executeBoundRunCode(runCode, [fakeTool('ok', () => 'fine')]) as unknown as (
      id: string,
      p: unknown,
    ) => Promise<{ content: { text: string }[]; isError?: boolean }>;
    const blocked = await execute('c1', {
      code: "return await tools.call('ask_user', {});",
    });
    expect(blocked.isError).toBe(true);
    expect(blocked.content[0]!.text).toContain('Unknown or unavailable tool');
    const thrown = await execute('c2', { code: "throw new Error('boom');" });
    expect(thrown.isError).toBe(true);
    expect(thrown.content[0]!.text).toContain('boom');
  });

  it('forwards bounded nested images when the model supports vision', async () => {
    ws = mkdtempSync(join(tmpdir(), 'zhixu-ptc-test-'));
    const imageTool = {
      name: 'image_tool',
      label: 'image_tool',
      description: 'image_tool',
      parameters: Type.Object({}),
      execute: async () => ({
        content: [{ type: 'image' as const, data: 'YWJj', mimeType: 'image/png' }],
        details: {},
      }),
    } as unknown as AgentTool;
    const runCode = buildRunCodeTool({ workspaceRoot: ws, supportsVision: true });
    const execute = executeBoundRunCode(runCode, [imageTool]) as unknown as (
      id: string,
      p: unknown,
    ) => Promise<{ content: Array<{ type: string; data?: string }> }>;
    const out = await execute('c1', { code: "await tools.call('image_tool', {}); return 'done';" });
    expect(out.content.filter((part) => part.type === 'image')).toEqual([
      { type: 'image', data: 'YWJj', mimeType: 'image/png' },
    ]);
  });

  it('cancels nested work left running after the script exits', async () => {
    ws = mkdtempSync(join(tmpdir(), 'zhixu-ptc-test-'));
    const aborted = vi.fn();
    const slowTool = {
      name: 'slow_tool',
      label: 'slow_tool',
      description: 'slow_tool',
      parameters: Type.Object({}),
      execute: async (_id: string, _args: unknown, signal?: AbortSignal) =>
        new Promise((resolve) => {
          signal?.addEventListener(
            'abort',
            () => {
              aborted();
              resolve({ content: [{ type: 'text' as const, text: 'cancelled' }], details: {} });
            },
            { once: true },
          );
        }),
    } as unknown as AgentTool;
    const runCode = buildRunCodeTool({ workspaceRoot: ws });
    const execute = executeBoundRunCode(runCode, [slowTool]) as unknown as (
      id: string,
      p: unknown,
    ) => Promise<{ content: Array<{ type: string; text?: string }> }>;
    const out = await execute('c1', { code: "tools.call('slow_tool', {}); return 'done';" });
    expect(out.content[0]?.text).toContain('run_code completed');
    expect(aborted).toHaveBeenCalledOnce();
  });
});
