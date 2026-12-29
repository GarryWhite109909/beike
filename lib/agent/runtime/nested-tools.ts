import { randomUUID } from 'node:crypto';
import type {
  AgentTool,
  BeforeToolCallContext,
  BeforeToolCallResult,
  AfterToolCallContext,
  AfterToolCallResult,
} from '@earendil-works/pi-agent-core';
import { validateToolArguments } from '@earendil-works/pi-ai';
import type { createToolObserver } from './tool-observer';

type NestedResult = Awaited<ReturnType<AgentTool['execute']>> & { isError?: boolean };

export interface NestedTools {
  names: string[];
  call(name: string, args: unknown, signal: AbortSignal): Promise<NestedResult>;
}

export const bindNestedTools = Symbol('bindNestedTools');
export type Orchestrator = AgentTool & {
  [bindNestedTools]?: (tools: NestedTools) => AgentTool['execute'];
};

interface NestedToolOptions {
  parent: BeforeToolCallContext;
  allowed: ReadonlySet<string>;
  before: (
    context: BeforeToolCallContext,
    signal?: AbortSignal,
  ) => Promise<BeforeToolCallResult | undefined>;
  after: (
    context: AfterToolCallContext,
    signal?: AbortSignal,
  ) => Promise<AfterToolCallResult | undefined>;
  observer?: ReturnType<typeof createToolObserver>;
}

export function nestedTools({
  parent,
  allowed,
  before,
  after,
  observer,
}: NestedToolOptions): NestedTools {
  const targets = new Map<string, AgentTool>();
  for (const tool of parent.context.tools ?? []) {
    if (
      !allowed.has(tool.name) ||
      (tool as Orchestrator)[bindNestedTools] ||
      ['ask_user', 'cue_user', 'run_code'].includes(tool.name)
    )
      continue;
    if (!targets.has(tool.name)) targets.set(tool.name, tool);
  }

  const dispatch: NestedTools = {
    names: [...targets.keys()],
    async call(name, rawArgs, signal) {
      const id = `nested_${randomUUID()}`;
      observer?.onAgentEvent(
        { type: 'tool_execution_start', toolCallId: id, toolName: name, args: rawArgs },
        signal,
      );
      let result: NestedResult;
      let executionStarted = false;
      try {
        signal.throwIfAborted();
        const tool = targets.get(name);
        if (!tool) throw new Error(`Unknown or unavailable tool: ${name}`);
        if (!rawArgs || typeof rawArgs !== 'object' || Array.isArray(rawArgs)) {
          throw new Error('Tool arguments must be an object.');
        }
        const toolCall = {
          type: 'toolCall' as const,
          id,
          name,
          arguments: rawArgs as Record<string, unknown>,
        };
        const prepared = tool.prepareArguments
          ? { ...toolCall, arguments: tool.prepareArguments(toolCall.arguments) }
          : toolCall;
        const args = validateToolArguments(tool, prepared as never);
        const context: BeforeToolCallContext = { ...parent, toolCall, args };
        const decision = await before(context, signal);
        signal.throwIfAborted();
        if (decision?.block) throw new Error(decision.reason || 'Tool execution was blocked.');
        executionStarted = true;
        try {
          result = (await tool.execute(id, args, signal)) as NestedResult;
        } catch (error) {
          result = errorResult(error);
        }
        const override = await after(
          { ...context, result, isError: result.isError === true },
          signal,
        );
        if (override) {
          result = {
            ...result,
            content: override.content ?? result.content,
            details: override.details ?? result.details,
            isError: override.isError ?? result.isError,
            terminate: override.terminate ?? result.terminate,
          };
        }
      } catch (error) {
        result = errorResult(error);
        if (!executionStarted)
          observer?.block(
            id,
            result.content[0]?.type === 'text'
              ? result.content[0].text
              : 'Nested tool call blocked.',
          );
      }
      observer?.onAgentEvent(
        {
          type: 'tool_execution_end',
          toolCallId: id,
          toolName: name,
          result,
          isError: result.isError === true,
        },
        signal,
      );
      return result;
    },
  };

  // A script can submit many calls in one Promise.all. Only tools explicitly
  // marked parallel by the runtime may overlap, even across separate batches.
  let exclusive = Promise.resolve();
  const readers: Promise<void>[] = [];
  return {
    names: dispatch.names,
    call(name, args, signal) {
      const parallel = targets.get(name)?.executionMode === 'parallel';
      const ready = parallel ? exclusive : Promise.all([exclusive, ...readers]);
      const result = ready.then(() => dispatch.call(name, args, signal));
      const settled = result.then(
        () => {},
        () => {},
      );
      if (parallel) readers.push(settled);
      else {
        exclusive = settled;
        readers.length = 0;
      }
      return result;
    },
  };
}

function errorResult(error: unknown): NestedResult {
  return {
    content: [{ type: 'text', text: error instanceof Error ? error.message : String(error) }],
    details: {},
    isError: true,
  };
}
