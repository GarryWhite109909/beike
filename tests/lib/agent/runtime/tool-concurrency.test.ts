import { describe, expect, it, vi } from 'vitest';
import { Type } from 'typebox';
import type { AgentTool } from '@earendil-works/pi-agent-core';

import {
  createToolObserver,
  getAgentToolAttemptKey,
  type AgentToolEvent,
} from '@/lib/agent/runtime/tool-observer';
import {
  applyToolConcurrencyPolicy,
  PARALLEL_SAFE_TOOL_NAMES,
} from '@/lib/agent/runtime/tool-concurrency';

const Params = Type.Object({});

const tool = (name: string, executionMode?: 'sequential' | 'parallel'): AgentTool => ({
  name,
  label: name,
  description: name,
  parameters: Params,
  ...(executionMode ? { executionMode } : {}),
  execute: async () => ({ content: [{ type: 'text' as const, text: 'ok' }], details: {} }),
});

describe('tool concurrency policy', () => {
  it('lets a vetted read overlap and pins everything else to sequential', () => {
    const [read, writer, unknown] = applyToolConcurrencyPolicy([
      tool('read_stage'),
      tool('generate_scene'),
      tool('some_future_tool'),
    ]);
    expect(read.executionMode).toBe('parallel');
    expect(writer.executionMode).toBe('sequential');
    expect(unknown.executionMode).toBe('sequential');
  });

  it('never overrides a mode the tool already declared', () => {
    const [declaredSequentialRead, declaredParallelWriter] = applyToolConcurrencyPolicy([
      tool('web_search', 'sequential'),
      tool('generate_scene', 'parallel'),
    ]);
    expect(declaredSequentialRead.executionMode).toBe('sequential');
    expect(declaredParallelWriter.executionMode).toBe('parallel');
  });

  it('lets read-only workspace file tools overlap while workspace writers stay sequential', () => {
    for (const name of ['fs_list', 'fs_read', 'fs_grep', 'fs_glob']) {
      expect(PARALLEL_SAFE_TOOL_NAMES.has(name), name).toBe(true);
    }
    const tools = applyToolConcurrencyPolicy([
      tool('fs_read'),
      tool('fs_grep'),
      tool('fs_glob'),
      tool('fs_list'),
      tool('fs_write'),
      tool('fs_edit'),
      tool('fs_edit_hashline'),
    ]);
    expect(tools.slice(0, 4).map((item) => item.executionMode)).toEqual([
      'parallel',
      'parallel',
      'parallel',
      'parallel',
    ]);
    expect(tools.slice(4).map((item) => item.executionMode)).toEqual([
      'sequential',
      'sequential',
      'sequential',
    ]);
  });

  it('keeps the render-service calls out of the parallel set', () => {
    for (const name of ['verify_scene', 'render_scene_preview', 'extract_material', 'ask_user']) {
      expect(PARALLEL_SAFE_TOOL_NAMES.has(name), name).toBe(false);
    }
  });
});

describe('tool observer under concurrent attempts', () => {
  const signal = new AbortController().signal;

  it('settles two overlapping attempts independently, in completion order', async () => {
    const events: AgentToolEvent[] = [];
    const observer = createToolObserver({
      identity: { actor: 'director' },
      onEvent: (event) => {
        events.push(event);
      },
    });
    const key = observer.nextStep();
    observer.runStep(key, () => undefined);
    observer.onAgentEvent({ type: 'agent_start' }, signal);
    observer.onAgentEvent(
      { type: 'tool_execution_start', toolCallId: 'a', toolName: 'read_stage', args: { id: 1 } },
      signal,
    );
    observer.onAgentEvent(
      { type: 'tool_execution_start', toolCallId: 'b', toolName: 'list_scenes', args: { id: 2 } },
      signal,
    );

    const seen: string[] = [];
    const run = (toolCallId: string, toolName: string, value: string) =>
      observer.runToolExecution(toolCallId, toolName, async () => {
        seen.push(`${toolCallId}:${getAgentToolAttemptKey()?.toolCallId ?? 'none'}`);
        return value;
      });
    const [first, second] = await Promise.all([
      run('a', 'read_stage', 'A'),
      run('b', 'list_scenes', 'B'),
    ]);
    expect([first, second]).toEqual(['A', 'B']);
    expect(seen.sort()).toEqual(['a:a', 'b:b']);

    // The second tool finishes first; the first must still settle as itself.
    observer.onAgentEvent(
      {
        type: 'tool_execution_end',
        toolCallId: 'b',
        toolName: 'list_scenes',
        result: { content: [], details: {} },
        isError: false,
      },
      signal,
    );
    observer.onAgentEvent(
      {
        type: 'tool_execution_end',
        toolCallId: 'a',
        toolName: 'read_stage',
        result: { content: [], details: {} },
        isError: false,
      },
      signal,
    );

    const ends = events.filter((event) => event.type === 'tool_end');
    expect(ends.map((event) => event.toolCallId)).toEqual(['b', 'a']);
    expect(events.filter((event) => event.type === 'tool_start')).toHaveLength(2);
  });

  it('reports every unsettled attempt when the run ends', () => {
    const aborted: string[] = [];
    const observer = createToolObserver({
      identity: { actor: 'director' },
      onLifecycleEvent: (event) => {
        if (event.type === 'tool_aborted') aborted.push(event.toolCallId);
      },
    });
    const key = observer.nextStep();
    observer.runStep(key, () => undefined);
    observer.onAgentEvent({ type: 'agent_start' }, signal);
    for (const toolCallId of ['a', 'b', 'c']) {
      observer.onAgentEvent(
        { type: 'tool_execution_start', toolCallId, toolName: 'read_stage', args: {} },
        signal,
      );
    }
    observer.onAgentEvent({ type: 'agent_end', messages: [] }, signal);
    expect(aborted.sort()).toEqual(['a', 'b', 'c']);
  });
});
