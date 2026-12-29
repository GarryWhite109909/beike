import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { AgentTool } from '@earendil-works/pi-agent-core';
import { Type } from 'typebox';
import { afterEach, describe, expect, it } from 'vitest';
import {
  applyToolResultBudget,
  createWorkspaceArtifactStore,
} from '@/lib/agent/runtime/tool-result-budget';
import {
  defineToolContract,
  normalizeToolContract,
  type ToolContract,
} from '@/lib/agent/runtime/tool-contract';

let root: string | undefined;

afterEach(() => {
  if (root) rmSync(root, { recursive: true, force: true });
  root = undefined;
});

function contract(overrides: Record<string, unknown> = {}): ToolContract {
  const tool = {
    name: 'demo_tool',
    label: 'demo',
    description: 'demo',
    parameters: Type.Object({}),
    execute: async () => ({ content: [], details: {} }),
    contract: overrides,
  } as unknown as AgentTool;
  return normalizeToolContract(tool).contract;
}

const byteLength = (value: string) => Buffer.byteLength(value, 'utf8');

describe('workspace artifact store', () => {
  it('stores oversized text under .zhixu/artifacts and caps stored bytes', async () => {
    root = mkdtempSync(path.join(tmpdir(), 'zhixu-artifacts-'));
    const store = createWorkspaceArtifactStore(root, { maxStoredBytes: 100 });
    const text = '你好'.repeat(50);
    const saved = await store.save({ traceId: 'tool_call-1_abc', toolName: 'fs_read', text });
    expect(saved).toBeDefined();
    expect(saved!.ref).toBe('.zhixu/artifacts/tool_call-1_abc-fs_read.txt');
    expect(saved!.bytes).toBe(byteLength(text));
    expect(saved!.truncated).toBe(true);
    expect(saved!.storedBytes).toBeLessThanOrEqual(100);
    const file = path.join(root, saved!.ref);
    expect(existsSync(file)).toBe(true);
    const stored = readFileSync(file, 'utf8');
    expect(byteLength(stored)).toBeLessThanOrEqual(100);
    expect(stored).not.toContain('\uFFFD');
    expect(text.startsWith(stored)).toBe(true);
  });
});

describe('applyToolResultBudget', () => {
  it('leaves results within budget unchanged and preserves non-text parts', async () => {
    const contractValue = contract({
      resultBudget: { maxInlineBytes: 100, maxModelBytes: 100, strategy: 'truncate' },
    });
    const original = {
      content: [
        { type: 'text' as const, text: 'small' },
        { type: 'image' as const, data: 'abc', mimeType: 'image/png' },
      ],
      details: { ok: true },
    };
    const result = await applyToolResultBudget(original, {
      contract: contractValue,
      traceId: 't1',
      toolName: 'demo_tool',
    });
    expect(result).toBe(original);
  });

  it('truncates oversized text by bytes with an explicit notice', async () => {
    const contractValue = contract({
      resultBudget: { maxInlineBytes: 100, maxModelBytes: 100, strategy: 'truncate' },
    });
    const result = await applyToolResultBudget(
      { content: [{ type: 'text' as const, text: '你'.repeat(100) }], details: {} },
      { contract: contractValue, traceId: 't2', toolName: 'demo_tool' },
    );
    const text = (result.content[0] as { type: 'text'; text: string }).text;
    expect(byteLength(text)).toBeLessThanOrEqual(100);
    expect(text).toContain('[tool output truncated');
    expect(text).not.toContain('\uFFFD');
    expect(result.artifactRefs).toBeUndefined();
  });

  it('spills the full output to the artifact store and returns a bounded preview', async () => {
    root = mkdtempSync(path.join(tmpdir(), 'zhixu-artifacts-'));
    const store = createWorkspaceArtifactStore(root);
    const contractValue = contract({
      resultBudget: {
        maxInlineBytes: 100,
        maxModelBytes: 400,
        strategy: 'artifact',
        previewBytes: 120,
      },
    });
    const full = 'line\n'.repeat(1000);
    const result = await applyToolResultBudget(
      { content: [{ type: 'text' as const, text: full }], details: { source: 'test' } },
      {
        contract: contractValue,
        traceId: 'tool_trace_42',
        toolName: 'fs_read',
        artifactStore: store,
      },
    );
    const text = (result.content[0] as { type: 'text'; text: string }).text;
    expect(byteLength(text)).toBeLessThanOrEqual(400);
    expect(text).toContain('.zhixu/artifacts/tool_trace_42-fs_read.txt');
    expect(text).toContain('read it with fs_read');
    expect(result.artifactRefs).toEqual(['.zhixu/artifacts/tool_trace_42-fs_read.txt']);
    expect(result.details).toEqual({ source: 'test' });
    expect(readFileSync(path.join(root, result.artifactRefs![0]!), 'utf8')).toBe(full);
  });

  it('falls back to truncation when the artifact sink fails or strategy is truncate', async () => {
    const contractValue = contract({
      resultBudget: {
        maxInlineBytes: 100,
        maxModelBytes: 150,
        strategy: 'artifact',
        previewBytes: 60,
      },
    });
    const failingSink = {
      save: async () => {
        throw new Error('disk full');
      },
    };
    const result = await applyToolResultBudget(
      { content: [{ type: 'text' as const, text: 'x'.repeat(500) }], details: {} },
      { contract: contractValue, traceId: 't3', toolName: 'demo_tool', artifactStore: failingSink },
    );
    const text = (result.content[0] as { type: 'text'; text: string }).text;
    expect(byteLength(text)).toBeLessThanOrEqual(150);
    expect(text).toContain('[tool output truncated');
    expect(result.artifactRefs).toBeUndefined();

    const truncateContract = defineToolContract(
      {
        name: 'demo_tool',
        label: 'demo',
        description: 'demo',
        parameters: Type.Object({}),
        execute: async () => ({ content: [], details: {} }),
      } as unknown as AgentTool,
      { resultBudget: { maxModelBytes: 120, strategy: 'truncate' } },
    ).contract;
    const truncated = await applyToolResultBudget(
      { content: [{ type: 'text' as const, text: 'x'.repeat(500) }], details: {} },
      {
        contract: truncateContract,
        traceId: 't4',
        toolName: 'demo_tool',
        artifactStore: failingSink,
      },
    );
    expect(truncated.artifactRefs).toBeUndefined();
    expect(
      byteLength((truncated.content[0] as { type: 'text'; text: string }).text),
    ).toBeLessThanOrEqual(120);
  });
});
