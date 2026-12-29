import { describe, expect, it } from 'vitest';
import type { AgentTool } from '@earendil-works/pi-agent-core';
import { Type } from 'typebox';
import {
  currentToolTraceId,
  defineToolContract,
  normalizeToolContract,
  runWithToolTraceId,
  truncateUtf8Bytes,
  withToolReceipt,
} from '@/lib/agent/runtime/tool-contract';

function makeTool(name: string, parameters = Type.Object({})): AgentTool {
  return {
    name,
    label: name,
    description: name,
    parameters,
    execute: async () => ({ content: [], details: {} }),
  } as unknown as AgentTool;
}

const bytes = (value: string) => Buffer.byteLength(value, 'utf8');

describe('tool contract normalization', () => {
  it('classifies execution, read-only, network and sandbox tools conservatively', () => {
    const terminal = normalizeToolContract(makeTool('local_terminal')).contract;
    expect(terminal.readOnly).toBe(false);
    expect(terminal.sideEffectScope).toBe('system');
    expect(terminal.permission.riskLevel).toBe('high');
    expect(terminal.permission.needsApproval).toBe(true);
    expect(terminal.permission.confirmationHandledByTool).toBe(true);

    const output = normalizeToolContract(makeTool('process_output')).contract;
    expect(output.readOnly).toBe(true);
    expect(output.sideEffectScope).toBe('none');
    expect(output.permission.needsApproval).toBe(false);

    const sandbox = normalizeToolContract(makeTool('sandbox_run')).contract;
    expect(sandbox.sideEffectScope).toBe('sandbox');
    expect(sandbox.permission.needsApproval).toBe(false);

    const mcp = normalizeToolContract(makeTool('mcp_call')).contract;
    expect(mcp.sideEffectScope).toBe('network');
    expect(mcp.readOnly).toBe(false);

    const search = normalizeToolContract(makeTool('image_search')).contract;
    expect(search.readOnly).toBe(true);
    expect(search.sideEffectScope).toBe('network');
    expect(search.permission.riskLevel).toBe('low');

    const publish = normalizeToolContract(makeTool('publish_file')).contract;
    expect(publish.sideEffectScope).toBe('network');
    expect(publish.destructive).toBe(true);
    expect(publish.permission.riskLevel).toBe('high');

    const fsRead = normalizeToolContract(makeTool('fs_read')).contract;
    expect(fsRead.readOnly).toBe(true);
    const fsWrite = normalizeToolContract(makeTool('fs_write')).contract;
    expect(fsWrite.sideEffectScope).toBe('workspace');
    expect(fsWrite.readOnly).toBe(false);
  });

  it('merges explicit overrides without losing defaults, schemas or trace requirements', () => {
    const parameters = Type.Object({ path: Type.String() });
    const base = makeTool('custom_tool', parameters);
    const defined = defineToolContract(base, {
      readOnly: true,
      sideEffectScope: 'none',
      permission: { reason: 'Read only custom', riskLevel: 'low', needsApproval: false },
      resultBudget: { maxModelBytes: 2048 },
    });
    expect(defined.contract.inputSchema).toBe(parameters);
    expect(defined.contract.outputSchema).toEqual({ type: 'object' });
    expect(defined.contract.readOnly).toBe(true);
    expect(defined.contract.sideEffectScope).toBe('none');
    expect(defined.contract.permission.reason).toBe('Read only custom');
    expect(defined.contract.permission.confirmationHandledByTool).toBeUndefined();
    expect(defined.contract.resultBudget.maxModelBytes).toBe(2048);
    expect(defined.contract.resultBudget.strategy).toBe('artifact');
    expect(defined.contract.trace.required).toBe(true);
  });
});

describe('utf8 result truncation', () => {
  it('never returns more bytes than the budget and never splits code points', () => {
    for (const max of [0, 1, 2, 3, 4, 5, 7, 11, 20]) {
      const result = truncateUtf8Bytes('你好世界🙂abc', max);
      expect(bytes(result.text)).toBeLessThanOrEqual(max);
      expect(result.text).not.toContain('\uFFFD');
    }
    expect(truncateUtf8Bytes('abcdef', 3).text).toBe('abc');
    expect(truncateUtf8Bytes('abcdef', 10)).toMatchObject({ text: 'abcdef', truncated: false });
  });

  it('bounds receipt text parts by bytes and preserves details and trace id', () => {
    const contract = defineToolContract(makeTool('big_tool'), {
      resultBudget: { maxModelBytes: 120, strategy: 'truncate' },
    }).contract;
    const original = {
      content: [
        { type: 'text' as const, text: '你'.repeat(200) },
        { type: 'image' as const, data: 'abc', mimeType: 'image/png' },
      ],
      details: { kept: true },
    };
    const receipt = withToolReceipt(original, {
      traceId: 'tool_call_1',
      toolName: 'big_tool',
      contract,
    }) as typeof original & { traceId: string };
    expect(receipt.traceId).toBe('tool_call_1');
    expect(receipt.details).toEqual({ kept: true });
    const textPart = receipt.content[0] as { type: 'text'; text: string };
    expect(bytes(textPart.text)).toBeLessThanOrEqual(120);
    expect(textPart.text).toContain('[tool output truncated');
    expect(textPart.text).not.toContain('\uFFFD');
    expect(receipt.content[1]).toEqual(original.content[1]);
  });

  it('exposes the trace id through async context during a tool execution', async () => {
    expect(currentToolTraceId()).toBeUndefined();
    const seen = await runWithToolTraceId('tool_trace_9', async () => currentToolTraceId());
    expect(seen).toBe('tool_trace_9');
    expect(currentToolTraceId()).toBeUndefined();
  });
});
