import type { AgentTool } from '@earendil-works/pi-agent-core';
import { Type } from 'typebox';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ streamLLM: vi.fn() }));
vi.mock('@/lib/ai/llm', () => ({ streamLLM: mocks.streamLLM }));

import {
  TOOL_SEARCH_NAME,
  TOOL_SEARCH_PROMPT_BLOCK,
  createDeferredToolSearchTool,
  deferredToolCatalogEntry,
} from '@/lib/agent/runtime/deferred-tool-search';
import { getToolContract } from '@/lib/agent/runtime/tool-contract';
import { buildAgent } from '@/lib/agent/runtime/build-agent';
import { createCallLlmStreamFn } from '@/lib/agent/runtime/stream-fn';

function fakeTool(
  name: string,
  description: string,
  parameters = Type.Object({ value: Type.Optional(Type.String()) }),
  execute = vi.fn(async () => ({
    content: [{ type: 'text' as const, text: `${name} ran` }],
    details: {},
  })),
): AgentTool {
  return { name, label: name, description, parameters, execute } as unknown as AgentTool;
}

const catalogTools = [
  fakeTool('generate_scene', 'Generate and persist one classroom page from a brief.'),
  fakeTool('create_stage', 'Create a new classroom stage with a title.'),
  fakeTool('set_roster', 'Write the classroom roster with one teacher and agents.'),
  fakeTool('list_voices', 'List available voices for roster binding.'),
  fakeTool('read_material', 'Read an uploaded session material attachment.'),
  fakeTool('verify_scene', 'Verify an interactive page in a real browser.'),
  fakeTool('clip_audio', 'Clip a clean voice sample for voice cloning.'),
];
const categories: Record<string, string> = {
  generate_scene: 'course',
  create_stage: 'curriculum',
  set_roster: 'roster',
  list_voices: 'roster',
  read_material: 'materials',
  verify_scene: 'scenes',
  clip_audio: 'voice',
};
const entries = catalogTools.map((tool) => deferredToolCatalogEntry(tool, categories[tool.name]));

function makeSearch(activate = vi.fn()) {
  const tool = createDeferredToolSearchTool({ entries, activate });
  return { tool, activate };
}

async function invoke(tool: AgentTool, args: Record<string, unknown>) {
  const result = (await tool.execute('search-1', args as never)) as {
    content: Array<{ type: string; text?: string }>;
    details?: Record<string, unknown>;
  };
  return {
    result,
    payload: JSON.parse(result.content[0]?.text ?? '{}') as Record<string, unknown>,
  };
}

describe('deferred tool search', () => {
  it('lists categories without activating tools when called without a query', async () => {
    const { tool, activate } = makeSearch();
    const { payload, result } = await invoke(tool, {});
    expect(activate).not.toHaveBeenCalled();
    expect(payload).toMatchObject({
      activated: [],
      totalDeferred: 7,
      categories: {
        course: ['generate_scene'],
        curriculum: ['create_stage'],
        materials: ['read_material'],
        roster: ['list_voices', 'set_roster'],
        scenes: ['verify_scene'],
        voice: ['clip_audio'],
      },
    });
    expect(result.details).toMatchObject({ activated: [], total: 7 });
  });

  it('matches task phrases and Chinese category words, activating matched tools with schemas', async () => {
    const { tool, activate } = makeSearch();
    const english = await invoke(tool, { query: 'classroom roster' });
    expect(activate).toHaveBeenLastCalledWith(
      expect.arrayContaining(['set_roster', 'list_voices']),
    );
    expect(
      (english.payload.tools as Array<{ name: string; parameters: unknown }>)[0],
    ).toMatchObject({
      name: 'set_roster',
      category: 'roster',
      parameters: { type: 'object' },
    });
    expect(english.payload).toMatchObject({ totalDeferred: 7 });
    expect(String(english.payload.note)).toContain('next turn');

    const chinese = await invoke(tool, { query: '花名册' });
    expect(chinese.payload.activated).toEqual(
      expect.arrayContaining(['set_roster', 'list_voices']),
    );
    const materials = await invoke(tool, { query: '材料 附件' });
    expect(materials.payload.activated).toEqual(['read_material']);
    const scenes = await invoke(tool, { query: '预览验收' });
    expect(scenes.payload.activated).toEqual(['verify_scene']);
    const roles = await invoke(tool, { query: 'assign roles' });
    expect(roles.payload.activated).toEqual(expect.arrayContaining(['set_roster', 'list_voices']));
  });

  it('activates exact requested names and reports missing names', async () => {
    const { tool, activate } = makeSearch();
    const { payload } = await invoke(tool, {
      names: ['clip_audio', 'not_a_tool'],
      limit: 1,
    });
    expect(payload.activated).toEqual(['clip_audio']);
    expect(payload.missing).toEqual(['not_a_tool']);
    expect(activate).toHaveBeenCalledWith(['clip_audio']);
  });

  it('marks the search tool as a read-only session contract', () => {
    const { tool } = makeSearch();
    expect(tool.name).toBe(TOOL_SEARCH_NAME);
    expect(getToolContract(tool)).toMatchObject({
      readOnly: true,
      destructive: false,
      sideEffectScope: 'session',
      permission: { riskLevel: 'low', needsApproval: false },
    });
    expect(TOOL_SEARCH_PROMPT_BLOCK).toContain('tool_search');
  });
});

const ZERO_USAGE = {
  inputTokens: 0,
  outputTokens: 0,
  inputTokenDetails: { cacheReadTokens: 0, cacheWriteTokens: 0 },
};

function finish(finishReason: string) {
  return { type: 'finish', finishReason, totalUsage: ZERO_USAGE };
}

function toolCallPart(toolCallId: string, toolName: string, input: unknown) {
  return { type: 'tool-call', toolCallId, toolName, input };
}

function resultFrom(parts: Array<Record<string, unknown>>) {
  return {
    fullStream: (async function* () {
      for (const part of parts) yield part;
    })(),
    usage: new Promise(() => {}),
  };
}

function useResponses(responses: Array<Array<Record<string, unknown>>>) {
  mocks.streamLLM.mockImplementation(() => resultFrom(responses.shift() ?? []));
}

function toolNamesAt(callIndex: number): string[] {
  const params = mocks.streamLLM.mock.calls[callIndex]?.[0] as
    | { tools?: Record<string, unknown> }
    | undefined;
  return Object.keys(params?.tools ?? {}).sort();
}

describe('buildAgent deferred tool activation', () => {
  beforeEach(() => mocks.streamLLM.mockReset());
  afterEach(() => mocks.streamLLM.mockReset());

  it('hides deferred tools initially and exposes them on the next turn after tool_search', async () => {
    const rosterExecute = vi.fn(async () => ({
      content: [{ type: 'text' as const, text: 'roster written' }],
      details: {},
    }));
    const rosterTool = fakeTool(
      'set_roster',
      'Write the classroom roster with one teacher and at least two agents.',
      Type.Object({ agents: Type.Array(Type.String()) }),
      rosterExecute,
    );
    const eagerTool = fakeTool('demo', 'A core tool that is always loaded.');
    const onActivated = vi.fn();
    useResponses([
      [toolCallPart('search-1', 'tool_search', { query: 'roster' }), finish('tool-calls')],
      [
        toolCallPart('roster-1', 'set_roster', { agents: ['teacher', 'student'] }),
        finish('tool-calls'),
      ],
      [{ type: 'text-delta', text: 'done' }, finish('stop')],
    ]);
    const agent = buildAgent({
      streamFn: createCallLlmStreamFn({ languageModel: {} as never }),
      systemPrompt: 'system',
      tools: [eagerTool, rosterTool],
      // tool_search is intentionally absent from the caller allowlist.
      allowedToolNames: new Set(['demo', 'set_roster']),
      deferredTools: {
        names: ['set_roster'],
        categories: { set_roster: 'roster' },
        onActivated,
      },
    });

    await agent.prompt('assign classroom roles');

    expect(mocks.streamLLM).toHaveBeenCalledTimes(3);
    expect(toolNamesAt(0)).toEqual(['demo', 'tool_search']);
    expect(toolNamesAt(1)).toEqual(['demo', 'set_roster', 'tool_search']);
    expect(toolNamesAt(2)).toEqual(['demo', 'set_roster', 'tool_search']);
    expect(rosterExecute).toHaveBeenCalledTimes(1);

    const secondCallMessages = (mocks.streamLLM.mock.calls[1]![0] as { messages: unknown[] })
      .messages;
    const toolMessage = secondCallMessages.find(
      (message) => (message as { role?: string }).role === 'tool',
    ) as { content: Array<{ output?: { value?: string } }> };
    expect(toolMessage.content[0]?.output?.value).toContain('"activated":["set_roster"]');
    expect(toolMessage.content[0]?.output?.value).toContain('Write the classroom roster');
    expect(agent.state.tools.map((tool) => tool.name).sort()).toEqual([
      'demo',
      'set_roster',
      'tool_search',
    ]);
    expect(onActivated).toHaveBeenCalledTimes(1);
    expect(onActivated).toHaveBeenCalledWith(['set_roster']);
  });

  it('keeps previously activated deferred tools callable and reports only newly activated names', async () => {
    const rosterExecute = vi.fn(async () => ({
      content: [{ type: 'text' as const, text: 'roster written' }],
      details: {},
    }));
    const rosterTool = fakeTool(
      'set_roster',
      'Write the classroom roster with one teacher and at least two agents.',
      Type.Object({ agents: Type.Array(Type.String()) }),
      rosterExecute,
    );
    const materialTool = fakeTool(
      'read_material',
      'Read an uploaded session material attachment.',
      Type.Object({ id: Type.String() }),
    );
    const eagerTool = fakeTool('demo', 'A core tool that is always loaded.');
    const onActivated = vi.fn();
    useResponses([
      [
        toolCallPart('roster-1', 'set_roster', { agents: ['teacher', 'student'] }),
        finish('tool-calls'),
      ],
      [toolCallPart('search-1', 'tool_search', { query: 'material' }), finish('tool-calls')],
      [{ type: 'text-delta', text: 'done' }, finish('stop')],
    ]);
    const agent = buildAgent({
      streamFn: createCallLlmStreamFn({ languageModel: {} as never }),
      systemPrompt: 'system',
      tools: [eagerTool, rosterTool, materialTool],
      allowedToolNames: new Set(['demo', 'set_roster', 'read_material']),
      deferredTools: {
        names: ['set_roster', 'read_material'],
        categories: { set_roster: 'roster', read_material: 'materials' },
        initialActive: ['set_roster', 'not_deferred'],
        onActivated,
      },
    });

    await agent.prompt('check materials');

    expect(toolNamesAt(0)).toEqual(['demo', 'set_roster', 'tool_search']);
    expect(toolNamesAt(1)).toEqual(['demo', 'set_roster', 'tool_search']);
    expect(toolNamesAt(2)).toEqual(['demo', 'read_material', 'set_roster', 'tool_search']);
    expect(rosterExecute).toHaveBeenCalledTimes(1);
    expect(onActivated).toHaveBeenCalledTimes(1);
    expect(onActivated).toHaveBeenCalledWith(['read_material']);
  });

  it('adds no tool_search when no deferred name matches an actual tool', async () => {
    useResponses([[{ type: 'text-delta', text: 'done' }, finish('stop')]]);
    const agent = buildAgent({
      streamFn: createCallLlmStreamFn({ languageModel: {} as never }),
      systemPrompt: 'system',
      tools: [fakeTool('demo', 'Core tool')],
      allowedToolNames: new Set(['demo']),
      deferredTools: { names: ['missing_tool'] },
    });
    await agent.prompt('hello');
    expect(toolNamesAt(0)).toEqual(['demo']);
    expect(agent.state.tools.map((tool) => tool.name)).toEqual(['demo']);
  });
});
