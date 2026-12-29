/**
 * MAIC Agent — agent runtime construction.
 *
 * Stands up a pi `Agent` with:
 * - injected StreamFn (-> OpenMAIC connector),
 * - request-scoped tools supplied by the route,
 * - a caller-supplied `beforeToolCall` allowlist gate (which also blocks calls
 *   whose arguments were not valid JSON),
 * - a `afterToolCall` quota hook (v0 stub: unlimited).
 */
import {
  Agent,
  type AfterToolCallContext,
  type AfterToolCallResult,
  type AgentMessage,
  type AgentOptions,
  type AgentTool,
  type BeforeToolCallContext,
  type PrepareNextTurnContext,
  type StreamFn,
} from '@earendil-works/pi-agent-core';
import type { Api, Model } from '@earendil-works/pi-ai';
import { makeAllowlistGate } from './allowlist';
import {
  TOOL_SEARCH_NAME,
  createDeferredToolSearchTool,
  deferredToolCatalogEntry,
} from './deferred-tool-search';
import { bindNestedTools, nestedTools, type Orchestrator } from './nested-tools';
import { createLoopGuard, type LoopGuardOptions } from './loop-guard';
import { applyToolConcurrencyPolicy } from './tool-concurrency';
import { makeQuotaHook } from './quota';
import { hasLengthToolCallProvenance } from './stream-fn';
import { toolArgumentsError } from './tool-call-arguments';
import { withAgentToolTimeout } from './tool-timeout';
import { createToolObserver, type AgentStepKey, type ToolObserverConfig } from './tool-observer';
import {
  createToolTraceId,
  getToolContract,
  normalizeToolContract,
  runWithToolTraceId,
  summarizeToolInput,
  withToolReceipt,
  type ContractedAgentTool,
  type ToolPermissionBroker,
} from './tool-contract';
import { evaluateProfileConstraint, type ExecutionProfile } from './execution-profile';
import { applyToolResultBudget, type ToolArtifactSink } from './tool-result-budget';

// pi needs *a* model object on state; the injected StreamFn ignores it and uses
// OpenMAIC's resolved model, so this is a metadata stub (high contextWindow so
// the harness never tries to compact).
const STUB_MODEL = {
  id: 'maic-connector',
  name: 'maic-connector',
  api: 'unknown',
  provider: 'unknown',
  baseUrl: '',
  reasoning: false,
  input: [],
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
  contextWindow: 1_000_000,
  maxTokens: 8192,
} as unknown as Model<Api>;

export interface BuildAgentOptions {
  streamFn: StreamFn;
  systemPrompt: string;
  tools: AgentTool[];
  /**
   * Tools in `tools` that start hidden and become callable after tool_search
   * activates them. A generated tool_search is added while any exist.
   */
  deferredTools?: {
    names: Iterable<string>;
    categories?: Readonly<Record<string, string>>;
    /** Names already activated earlier in this session (kept callable on start). */
    initialActive?: Iterable<string>;
    /** Called with newly activated names so callers can persist them per session. */
    onActivated?: (names: readonly string[]) => void;
  };
  /**
   * Optional pi model for the agent's initial state. Defaults to the connector
   * metadata stub; the injected StreamFn resolves the real model itself.
   */
  model?: Model<Api>;
  /** Tool names allowed for this agent. Callers must declare their boundary. */
  allowedToolNames: ReadonlySet<string>;
  /** Zero disables elapsed-time limits while retaining caller cancellation. */
  toolTimeoutMs?: number;
  /** Prior conversation turns to seed the agent with, so it has multi-turn memory. */
  history?: AgentMessage[];
  /** Optional Pi context transform, used by the Director's native compaction path. */
  transformContext?: (
    messages: AgentMessage[],
    signal?: AbortSignal,
    stepKey?: AgentStepKey,
  ) => Promise<AgentMessage[]>;
  /** Optional observer for run, step and tool events. */
  toolObserver?: ToolObserverConfig;
  /** Optional Pi message conversion, required when a context transform emits custom roles. */
  convertToLlm?: AgentOptions['convertToLlm'];
  /** Request-specific prerequisites run after the shared permission and JSON checks. */
  beforeToolCall?: AgentOptions['beforeToolCall'];
  /**
   * Loop guard: one reminder per run when the same call, the same failure or
   * the same unchanged result repeats. `false` turns it off for an agent whose
   * repetition is legitimate by design.
   */
  loopGuard?: false | LoopGuardOptions;
  /** Shared execution boundary. Tools without an explicit contract receive a conservative default. */
  executionProfile?: ExecutionProfile;
  /** Optional request-scoped permission broker for approval-required contracts. */
  permissionBroker?: ToolPermissionBroker;
  /** Optional artifact sink that persists oversized tool output before truncation. */
  artifactStore?: ToolArtifactSink;
  /** Optional request-scoped hook composed with the shared quota hook. */
  afterToolCall?: (
    context: AfterToolCallContext,
    signal?: AbortSignal,
  ) => Promise<AfterToolCallResult | undefined> | AfterToolCallResult | undefined;
}

export function buildAgent(opts: BuildAgentOptions): Agent {
  const quotaHook = makeQuotaHook({ remaining: () => Number.MAX_SAFE_INTEGER });
  const defaultTimeoutMs = opts.toolTimeoutMs ?? opts.executionProfile?.defaultToolTimeoutMs;
  const deferredNames = new Set<string>();
  if (opts.deferredTools && !opts.tools.some((tool) => tool.name === TOOL_SEARCH_NAME)) {
    const provided = new Set(opts.tools.map((tool) => tool.name));
    for (const name of opts.deferredTools.names) {
      if (provided.has(name)) deferredNames.add(name);
    }
  }
  const deferredEntries = opts.tools
    .filter((tool) => deferredNames.has(tool.name))
    .map((tool) => deferredToolCatalogEntry(tool, opts.deferredTools?.categories?.[tool.name]));
  const deferredOrder = deferredEntries.map((entry) => entry.name);
  const catalogEnabled = deferredEntries.length > 0;
  if (!catalogEnabled) deferredNames.clear();
  const activatedDeferred = new Set<string>();
  if (catalogEnabled && opts.deferredTools?.initialActive) {
    for (const name of opts.deferredTools.initialActive) {
      if (deferredNames.has(name)) activatedDeferred.add(name);
    }
  }
  let activeToolsSnapshot: () => AgentTool[] = () => [];
  const agentHolder: { current?: Agent } = {};
  const activateDeferred = (names: string[]): void => {
    const newlyActivated: string[] = [];
    for (const name of names) {
      if (!deferredNames.has(name) || activatedDeferred.has(name)) continue;
      activatedDeferred.add(name);
      newlyActivated.push(name);
    }
    if (agentHolder.current) agentHolder.current.state.tools = activeToolsSnapshot();
    if (newlyActivated.length > 0) opts.deferredTools?.onActivated?.(newlyActivated);
  };
  const toolSearchRaw = catalogEnabled
    ? createDeferredToolSearchTool({ entries: deferredEntries, activate: activateDeferred })
    : undefined;
  const effectiveAllowedToolNames = catalogEnabled
    ? new Set([...opts.allowedToolNames, TOOL_SEARCH_NAME])
    : opts.allowedToolNames;
  const allowlistGate = makeAllowlistGate(effectiveAllowedToolNames);
  const observer = opts.toolObserver ? createToolObserver(opts.toolObserver) : undefined;
  const loopGuard = opts.loopGuard === false ? undefined : createLoopGuard(opts.loopGuard ?? {});
  let preparedStep: AgentStepKey | undefined;
  const pendingNestedContexts = new Map<string, BeforeToolCallContext>();
  const transformContext = opts.transformContext;
  const wrappedTools = applyToolConcurrencyPolicy(
    (toolSearchRaw ? [...opts.tools, toolSearchRaw] : opts.tools).map((tool) =>
      normalizeToolContract(tool, { defaultTimeoutMs }),
    ),
  ).map((tool): ContractedAgentTool => {
    const bind = (tool as Orchestrator)[bindNestedTools];
    let executable = tool;
    if (bind) {
      executable = {
        ...tool,
        execute: (toolCallId, args, signal, onUpdate) => {
          const parent = pendingNestedContexts.get(toolCallId);
          pendingNestedContexts.delete(toolCallId);
          if (!parent) throw new Error('Nested tool execution context is unavailable.');
          return bind(
            nestedTools({
              parent,
              allowed: effectiveAllowedToolNames,
              before: runBeforeToolCall,
              after: runAfterToolCall,
              observer,
            }),
          )(toolCallId, args, signal, onUpdate);
        },
      };
    }
    // The orchestrator itself must share the same deadline as ordinary tools.
    const contracted = normalizeToolContract(executable, { defaultTimeoutMs });
    const bounded = withAgentToolTimeout(contracted, opts.toolTimeoutMs);
    const execute = bounded.execute.bind(bounded);
    return {
      ...bounded,
      contract: contracted.contract,
      execute: async (toolCallId, ...args) => {
        const traceId = createToolTraceId(toolCallId);
        return runWithToolTraceId(traceId, async () => {
          const result = observer
            ? await observer.runToolExecution(toolCallId, bounded.name, () =>
                execute(toolCallId, ...args),
              )
            : await execute(toolCallId, ...args);
          const budgeted = await applyToolResultBudget(result, {
            contract: contracted.contract,
            traceId,
            toolName: bounded.name,
            artifactStore: opts.artifactStore,
          });
          return withToolReceipt(budgeted, {
            traceId,
            toolName: bounded.name,
            contract: contracted.contract,
          });
        });
      },
    };
  });
  const eagerWrappedTools: AgentTool[] = [];
  const deferredWrappedTools = new Map<string, AgentTool>();
  for (const tool of wrappedTools) {
    if (catalogEnabled && deferredNames.has(tool.name)) {
      deferredWrappedTools.set(tool.name, tool);
    } else {
      eagerWrappedTools.push(tool);
    }
  }
  activeToolsSnapshot = () => [
    ...eagerWrappedTools,
    ...deferredOrder
      .filter((name) => activatedDeferred.has(name))
      .map((name) => deferredWrappedTools.get(name))
      .filter((tool): tool is AgentTool => tool !== undefined),
  ];
  const initialTools = activeToolsSnapshot();
  const agent = new Agent({
    streamFn: observer
      ? (...args) => {
          const stepKey = preparedStep ?? observer.nextStep();
          preparedStep = undefined;
          return observer.runStep(stepKey, () => opts.streamFn(...args));
        }
      : opts.streamFn,
    transformContext:
      observer && transformContext
        ? (messages, signal) => {
            preparedStep = observer.nextStep();
            return transformContext(messages, signal, preparedStep);
          }
        : transformContext,
    convertToLlm: opts.convertToLlm,
    // Read-only batches overlap; every other tool is pinned to sequential by
    // `applyToolConcurrencyPolicy`, and a batch containing one runs in order.
    toolExecution: 'parallel',
    ...(catalogEnabled
      ? {
          prepareNextTurnWithContext: (turnContext: PrepareNextTurnContext) => {
            const nextTools = activeToolsSnapshot();
            const currentTools = turnContext.context.tools ?? [];
            const unchanged =
              currentTools.length === nextTools.length &&
              currentTools.every((tool, index) => tool === nextTools[index]);
            if (unchanged) return undefined;
            return { context: { ...turnContext.context, tools: nextTools } };
          },
        }
      : {}),
    initialState: {
      systemPrompt: opts.systemPrompt,
      model: opts.model ?? STUB_MODEL,
      // Caller cancellation always applies; V3 opts out of elapsed-time bounds.
      tools: initialTools,
      // Seed prior turns so `agent.prompt(newMessage)` runs with the full
      // conversation in context — without this the agent is stateless per turn.
      ...(opts.history && opts.history.length > 0 ? { messages: opts.history } : {}),
    },
    beforeToolCall: runBeforeToolCall,
    afterToolCall: runAfterToolCall,
  });
  agentHolder.current = agent;

  async function runBeforeToolCall(context: BeforeToolCallContext, signal?: AbortSignal) {
    const blocked = await allowlistGate(context);
    if (signal?.aborted) return blocked;
    if (blocked?.block) {
      observer?.block(context.toolCall.id, blocked.reason ?? 'Tool execution was blocked');
      return blocked;
    }
    // Arguments that were not valid JSON never reach a tool: when schema
    // validation passed anyway (all-optional parameters), fail with the
    // parse diagnosis instead of running with defaults.
    const argumentsError = toolArgumentsError(context.toolCall.arguments);
    if (argumentsError) {
      observer?.block(context.toolCall.id, argumentsError);
      return { block: true, reason: argumentsError };
    }
    const registeredTool = context.context.tools?.find(
      (candidate) => candidate.name === context.toolCall.name,
    );
    const contract = registeredTool ? getToolContract(registeredTool) : undefined;
    if (contract) {
      const constraint = evaluateProfileConstraint(opts.executionProfile, contract, {
        toolName: context.toolCall.name,
        input: context.toolCall.arguments,
      });
      if (!constraint.allowed) {
        const reason =
          constraint.reason ??
          `Execution profile ${opts.executionProfile?.id} cannot run ${context.toolCall.name}.`;
        observer?.block(context.toolCall.id, reason);
        return { block: true, reason };
      }
    }
    if (contract && opts.permissionBroker) {
      try {
        const request = {
          requestId: context.toolCall.id,
          toolCallId: context.toolCall.id,
          toolName: context.toolCall.name,
          input: summarizeToolInput(context.toolCall.arguments),
          contract,
        } satisfies Parameters<ToolPermissionBroker['request']>[0];
        const permission = await opts.permissionBroker.request(request, signal);
        if (permission.decision !== 'allow') {
          const reason =
            permission.reason ??
            (permission.decision === 'ask'
              ? `Permission for ${context.toolCall.name} requires confirmation before it can run.`
              : `Permission denied for ${context.toolCall.name}.`);
          observer?.block(context.toolCall.id, reason);
          return { block: true, reason };
        }
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        observer?.block(context.toolCall.id, reason);
        return { block: true, reason };
      }
    }
    const prerequisite = await opts.beforeToolCall?.(context, signal);
    if (prerequisite?.block && !signal?.aborted) {
      observer?.block(context.toolCall.id, prerequisite.reason ?? 'Tool execution was blocked');
      pendingNestedContexts.delete(context.toolCall.id);
    } else if (
      (context.context.tools ?? []).some(
        (tool) =>
          tool.name === context.toolCall.name && Boolean((tool as Orchestrator)[bindNestedTools]),
      )
    ) {
      pendingNestedContexts.set(context.toolCall.id, context);
    }
    return prerequisite;
  }

  async function runAfterToolCall(context: AfterToolCallContext, signal?: AbortSignal) {
    pendingNestedContexts.delete(context.toolCall.id);
    const markerIsError =
      typeof context.result === 'object' &&
      context.result !== null &&
      Object.prototype.hasOwnProperty.call(context.result, 'isError') &&
      (context.result as { isError?: unknown }).isError === true;
    const baseIsError = context.isError || markerIsError;
    const normalizedContext = baseIsError ? { ...context, isError: true } : context;
    const quotaResult = await quotaHook(normalizedContext);
    const requestResult = await opts.afterToolCall?.(normalizedContext, signal);
    // The loop guard speaks through the result the model is about to read,
    // never as a user turn: a steered reminder reads like the user said it.
    const loopNote = loopGuard?.observe({
      toolName: context.toolCall.name,
      args: context.args,
      isError: baseIsError,
      result: context.result,
    });
    const settledContent =
      requestResult?.content ?? quotaResult?.content ?? context.result?.content;
    const content =
      loopNote && settledContent
        ? [...settledContent, { type: 'text' as const, text: loopNote.text }]
        : undefined;
    if (!quotaResult && !requestResult && !baseIsError && !content) return undefined;
    return {
      ...quotaResult,
      ...requestResult,
      ...(content ? { content } : {}),
      isError: baseIsError || quotaResult?.isError === true || requestResult?.isError === true,
      terminate: quotaResult?.terminate === true || requestResult?.terminate === true,
    };
  }

  let terminalBarrierActive = false;
  agent.subscribe((event, signal) => {
    observer?.onAgentEvent(event, signal);
    if (event.type === 'agent_start' || event.type === 'agent_end') loopGuard?.reset();
    if (event.type === 'turn_end' || event.type === 'agent_end') preparedStep = undefined;
    if (
      event.type === 'turn_end' &&
      event.message.role === 'assistant' &&
      event.message.stopReason === 'length' &&
      hasLengthToolCallProvenance(event.message)
    ) {
      terminalBarrierActive = true;
      agent.clearAllQueues();
    } else if (event.type === 'agent_end') {
      terminalBarrierActive = false;
    }
  });

  const steer = agent.steer.bind(agent);
  agent.steer = (message) => {
    if (!terminalBarrierActive) steer(message);
  };
  const followUp = agent.followUp.bind(agent);
  agent.followUp = (message) => {
    if (!terminalBarrierActive) followUp(message);
  };

  return agent;
}
