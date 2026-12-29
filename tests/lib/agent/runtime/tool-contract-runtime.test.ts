import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { AgentTool } from '@earendil-works/pi-agent-core';
import { Type } from 'typebox';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ streamLLM: vi.fn() }));
vi.mock('@/lib/ai/llm', () => ({ streamLLM: mocks.streamLLM }));

import { buildAgent } from '@/lib/agent/runtime/build-agent';
import { createCallLlmStreamFn } from '@/lib/agent/runtime/stream-fn';
import {
  createPermissionBroker,
  type PermissionDecisionRecord,
} from '@/lib/agent/runtime/permission-broker';
import { createWorkspaceArtifactStore } from '@/lib/agent/runtime/tool-result-budget';
import { defineToolContract } from '@/lib/agent/runtime/tool-contract';
import { EXECUTION_PROFILES } from '@/lib/agent/runtime/execution-profile';

const ZERO_USAGE = {
  inputTokens: 0,
  outputTokens: 0,
  inputTokenDetails: { cacheReadTokens: 0, cacheWriteTokens: 0 },
};

function finish(finishReason: string) {
  return { type: 'finish', finishReason, totalUsage: ZERO_USAGE };
}

function toolCall(args: unknown = { value: 1 }, toolName = 'demo') {
  return { type: 'tool-call', toolCallId: 'call-1', toolName, input: args };
}

function resultFrom(parts: Array<Record<string, unknown>>) {
  return {
    fullStream: (async function* () {
      for (const part of parts) yield part;
    })(),
    usage: new Promise(() => {}),
  };
}

function useToolOnce(name = 'demo', args: unknown = { value: 1 }) {
  mocks.streamLLM
    .mockImplementationOnce(() => resultFrom([toolCall(args, name), finish('tool-calls')]))
    .mockImplementationOnce(() =>
      resultFrom([{ type: 'text-delta', text: 'complete' }, finish('stop')]),
    );
}

function transportMessages(index: number) {
  const params = mocks.streamLLM.mock.calls[index]?.[0] as { messages?: unknown[] } | undefined;
  return params?.messages ?? [];
}

function toolMessageText(index: number): string {
  const messages = transportMessages(index) as Array<{
    role?: string;
    content?: Array<{ type?: string; output?: { type?: string; value?: string }; text?: string }>;
  }>;
  const toolMessage = messages.find((message) => message.role === 'tool');
  const first = toolMessage?.content?.[0];
  if (!first) return '';
  if (first.output && typeof first.output.value === 'string') return first.output.value;
  if (typeof first.text === 'string') return first.text;
  return JSON.stringify(toolMessage);
}

const Params = Type.Object({ value: Type.Optional(Type.Number()) });

function makeTool(
  name: string,
  execute: AgentTool['execute'],
  overrides?: Parameters<typeof defineToolContract>[1],
) {
  const raw = {
    name,
    label: name,
    description: name,
    parameters: Params,
    execute,
  } as unknown as AgentTool;
  return overrides ? defineToolContract(raw, overrides) : raw;
}

let root: string | undefined;
beforeEach(() => {
  mocks.streamLLM.mockReset();
});
afterEach(() => {
  if (root) rmSync(root, { recursive: true, force: true });
  root = undefined;
});

const streamFn = () => createCallLlmStreamFn({ languageModel: {} as never });

describe('buildAgent tool contract enforcement', () => {
  it('blocks non-read-only tools in the review profile before execution', async () => {
    const execute = vi.fn(async () => ({
      content: [{ type: 'text' as const, text: 'should not run' }],
      details: {},
    }));
    useToolOnce('demo');
    const agent = buildAgent({
      streamFn: streamFn(),
      systemPrompt: 'system',
      tools: [makeTool('demo', execute)],
      allowedToolNames: new Set(['demo']),
      executionProfile: EXECUTION_PROFILES.review,
    });
    await agent.prompt('start');
    expect(execute).not.toHaveBeenCalled();
    expect(toolMessageText(1)).toMatch(/read-only/);
  });

  it('blocks host system tools when the execution profile disallows local process execution', async () => {
    const execute = vi.fn(async () => ({
      content: [{ type: 'text' as const, text: 'should not run' }],
      details: {},
    }));
    useToolOnce('local_terminal');
    const agent = buildAgent({
      streamFn: streamFn(),
      systemPrompt: 'system',
      tools: [makeTool('local_terminal', execute)],
      allowedToolNames: new Set(['local_terminal']),
      executionProfile: EXECUTION_PROFILES.teaching,
    });
    await agent.prompt('start');
    expect(execute).not.toHaveBeenCalled();
    expect(toolMessageText(1)).toMatch(/does not allow local process/);
  });

  it('evaluates permission rules through the broker and records the audit decision', async () => {
    const execute = vi.fn(async () => ({
      content: [{ type: 'text' as const, text: 'should not run' }],
      details: {},
    }));
    const records: PermissionDecisionRecord[] = [];
    const broker = createPermissionBroker({
      profile: EXECUTION_PROFILES.teaching,
      rules: [
        { id: 'deny-demo', tool: 'demo', decision: 'deny', reason: 'demo blocked by test rule' },
      ],
      onDecision: (record) => records.push(record),
    });
    useToolOnce('demo');
    const agent = buildAgent({
      streamFn: streamFn(),
      systemPrompt: 'system',
      tools: [makeTool('demo', execute)],
      allowedToolNames: new Set(['demo']),
      executionProfile: EXECUTION_PROFILES.teaching,
      permissionBroker: broker,
    });
    await agent.prompt('start');
    expect(execute).not.toHaveBeenCalled();
    expect(toolMessageText(1)).toContain('demo blocked by test rule');
    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({
      toolName: 'demo',
      decision: 'deny',
      source: 'rule',
      ruleId: 'deny-demo',
      profileId: 'teaching',
    });
  });

  it('keeps native confirmation tools available in coding-local compatibility mode', async () => {
    const execute = vi.fn(async () => ({
      content: [{ type: 'text' as const, text: 'terminal ok' }],
      details: {},
    }));
    const broker = createPermissionBroker({
      profile: EXECUTION_PROFILES['coding-local'],
      compatibilityMode: true,
    });
    useToolOnce('local_terminal');
    const agent = buildAgent({
      streamFn: streamFn(),
      systemPrompt: 'system',
      tools: [makeTool('local_terminal', execute)],
      allowedToolNames: new Set(['local_terminal']),
      executionProfile: EXECUTION_PROFILES['coding-local'],
      permissionBroker: broker,
    });
    await agent.prompt('start');
    expect(execute).toHaveBeenCalledTimes(1);
    expect(toolMessageText(1)).toContain('terminal ok');
  });

  it('spills oversized tool output to the workspace artifact store and bounds the model text', async () => {
    root = mkdtempSync(path.join(tmpdir(), 'zhixu-runtime-artifacts-'));
    const full = 'row\n'.repeat(2000);
    const execute = vi.fn(async () => ({
      content: [{ type: 'text' as const, text: full }],
      details: { source: 'test' },
    }));
    const tool = makeTool('fs_read', execute, {
      readOnly: true,
      sideEffectScope: 'none',
      permission: { reason: 'read', riskLevel: 'low', needsApproval: false },
      resultBudget: {
        maxInlineBytes: 100,
        maxModelBytes: 500,
        strategy: 'artifact',
        previewBytes: 120,
      },
    });
    useToolOnce('fs_read');
    const agent = buildAgent({
      streamFn: streamFn(),
      systemPrompt: 'system',
      tools: [tool],
      allowedToolNames: new Set(['fs_read']),
      executionProfile: EXECUTION_PROFILES['coding-local'],
      artifactStore: createWorkspaceArtifactStore(root),
    });
    await agent.prompt('start');
    const text = toolMessageText(1);
    expect(Buffer.byteLength(text, 'utf8')).toBeLessThanOrEqual(500);
    expect(text).toContain('.zhixu/artifacts/');
    const dir = path.join(root, '.zhixu', 'artifacts');
    expect(existsSync(dir)).toBe(true);
    const files = readdirSync(dir);
    expect(files).toHaveLength(1);
    expect(files[0]).toMatch(/^tool_call-1_.*-fs_read\.txt$/);
    expect(readFileSync(path.join(dir, files[0]!), 'utf8')).toBe(full);
  });
});
