import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import type { AgentEvent, AgentMessage, AgentToolResult } from '@earendil-works/pi-agent-core';
import { createLogger } from '@/lib/logger';
import { getLengthToolCallCount } from './stream-fn';

const log = createLogger('AgentToolObserver');

export interface AgentStepKey {
  readonly runId: string;
  readonly stepSeq: number;
}

const stepContext = new AsyncLocalStorage<AgentStepKey>();

/** The current agent model step, available in its injected transport and tools. */
export function getAgentStepKey(): AgentStepKey | undefined {
  return stepContext.getStore();
}

export interface AgentToolAttemptKey extends AgentStepKey {
  readonly toolCallId: string;
  readonly attemptSeq: number;
  readonly toolName: string;
}

const toolContext = new AsyncLocalStorage<{ key: AgentToolAttemptKey; active: boolean }>();

/** The current tool attempt, available for the duration of its execution. */
export function getAgentToolAttemptKey(): AgentToolAttemptKey | undefined {
  const context = toolContext.getStore();
  return context?.active ? context.key : undefined;
}

export type ToolActor =
  | { readonly actor: 'director'; readonly agentId?: never; readonly messageId?: never }
  | { readonly actor: 'child'; readonly agentId: string; readonly messageId: string }
  | { readonly actor: 'workbench'; readonly agentId?: never; readonly messageId?: never }
  | { readonly actor: 'pbl'; readonly agentId?: string; readonly messageId?: never };

type ToolAttemptMetadata = {
  stepKey: AgentStepKey;
  toolCallId: string;
  /** Distinguishes repeated provider IDs within one model step. */
  attemptSeq: number;
  toolName: string;
};

type ToolAttempt = ToolActor &
  ToolAttemptMetadata & {
    args: unknown;
    startedAt: number;
  };

type PendingToolAttempt = ToolAttemptMetadata & {
  started: number;
  event?: ToolAttempt;
};

export type AgentToolEvent =
  | (ToolAttempt & { type: 'tool_start' })
  | (ToolAttempt & { type: 'tool_blocked'; reason: string; durationMs: number })
  | {
      type: 'tool_end';
      stepKey: AgentStepKey;
      toolCallId: string;
      attemptSeq: number;
      outcome: 'ok' | 'error';
      isError: boolean;
      result: Pick<AgentToolResult<unknown>, 'content' | 'details'>;
      durationMs: number;
    };

/** Observes an attempt before validation and its settlement. An interrupted attempt may have no settlement. */
export type ToolEventObserver = (event: AgentToolEvent) => void | Promise<void>;

export type AgentRunOutcome = 'completed' | 'aborted' | 'error' | 'length_truncated';

export interface AgentUsageSummary {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  totalTokens: number;
}

export interface AgentToolSummary {
  calls: number;
  successes: number;
  errors: number;
  blocked: number;
  aborted: number;
  durationMs: number;
}

/** Stable, provider-neutral summary for one agent cycle. */
export interface AgentRunSummary {
  version: 1;
  runId: string;
  actor: ToolActor['actor'];
  agentId?: string;
  messageId?: string;
  parentAttempt?: AgentToolAttemptKey;
  startedAt: number;
  endedAt: number;
  outcome: AgentRunOutcome;
  stopReason?: string;
  errorMessage?: string;
  durationMs: number;
  stepCount: number;
  modelStepCount: number;
  localStepCount: number;
  toolCallCount: number;
  successfulToolCallCount: number;
  failedToolCallCount: number;
  blockedToolCallCount: number;
  abortedToolCallCount: number;
  retryCount: number;
  continuationCount: number;
  usage: AgentUsageSummary;
  tools: Record<string, AgentToolSummary>;
}

export type AgentLifecycleEvent =
  | (ToolActor & {
      type: 'run_start';
      runId: string;
      parentAttempt?: AgentToolAttemptKey;
      startedAt: number;
    })
  | {
      type: 'step_end';
      stepKey: AgentStepKey;
      stopReason?: string;
      errorMessage?: string;
      toolCallCount: number;
      /** True when the turn settled locally without invoking the model stream transport. */
      localOnly: boolean;
      usage?: AgentUsageSummary;
      durationMs: number;
      endedAt: number;
    }
  | {
      type: 'tool_aborted';
      stepKey: AgentStepKey;
      toolCallId: string;
      attemptSeq: number;
      toolName: string;
      durationMs: number;
      endedAt: number;
    }
  | (ToolActor & {
      type: 'run_end';
      runId: string;
      parentAttempt?: AgentToolAttemptKey;
      outcome: AgentRunOutcome;
      stopReason?: string;
      errorMessage?: string;
      stepCount: number;
      durationMs: number;
      endedAt: number;
    });

export type AgentLifecycleObserver = (event: AgentLifecycleEvent) => void | Promise<void>;

export interface ToolObserverConfig {
  identity: ToolActor;
  /** Run ID for the first cycle. Defaults to the factory or a random UUID. */
  runId?: string;
  /** Generates a run ID whenever the agent starts a cycle without a supplied ID. */
  createRunId?: () => string;
  /** The tool attempt that spawned this agent. */
  parentAttempt?: AgentToolAttemptKey;
  onEvent?: ToolEventObserver;
  onLifecycleEvent?: AgentLifecycleObserver;
  /** Called once for every completed run with an aggregate, durable-safe summary. */
  onRunSummary?: (summary: AgentRunSummary) => void | Promise<void>;
}

function usageFromMessage(message: AgentMessage | undefined): AgentUsageSummary | undefined {
  if (message?.role !== 'assistant') return undefined;
  const usage = (message as AgentMessage & { usage?: Partial<AgentUsageSummary> }).usage;
  if (!usage) return undefined;
  const value = (key: keyof AgentUsageSummary) => {
    const candidate = usage[key];
    return typeof candidate === 'number' && Number.isFinite(candidate) ? candidate : 0;
  };
  return {
    input: value('input'),
    output: value('output'),
    cacheRead: value('cacheRead'),
    cacheWrite: value('cacheWrite'),
    totalTokens: value('totalTokens'),
  };
}

function emptyUsage(): AgentUsageSummary {
  return { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0 };
}

function addUsage(target: AgentUsageSummary, value: AgentUsageSummary | undefined): void {
  if (!value) return;
  target.input += value.input;
  target.output += value.output;
  target.cacheRead += value.cacheRead;
  target.cacheWrite += value.cacheWrite;
  target.totalTokens += value.totalTokens;
}

function emit<T>(
  observer: ((event: T) => void | Promise<void>) | undefined,
  event: T,
  warning: string,
) {
  if (!observer) return;
  const warn = () => log.warn(warning);
  try {
    void Promise.resolve(observer(structuredClone(event))).catch(warn);
  } catch {
    warn();
  }
}

function assistantStatus(message: AgentMessage | undefined) {
  if (message?.role !== 'assistant') return {};
  const { stopReason, errorMessage } = message;
  return {
    ...(stopReason === undefined ? {} : { stopReason }),
    ...(errorMessage === undefined ? {} : { errorMessage }),
  };
}

function lifecycleActor(identity: ToolActor): ToolActor {
  const { actor, agentId, messageId } = identity;
  if (actor === 'child') return { actor, agentId, messageId };
  if (actor === 'pbl' && agentId !== undefined) return { actor, agentId };
  return { actor };
}

function runOutcome(
  signal: AbortSignal,
  stopReason: string | undefined,
  errorMessage: string | undefined,
): AgentRunOutcome {
  if (signal.aborted || stopReason === 'aborted') return 'aborted';
  if (stopReason === 'length') return 'length_truncated';
  if (stopReason === 'error' || errorMessage) return 'error';
  return 'completed';
}

export function createToolObserver(config: ToolObserverConfig): ReturnType<typeof makeToolObserver>;
export function createToolObserver(
  actor: ToolActor,
  onEvent: ToolEventObserver,
): ReturnType<typeof makeToolObserver>;
export function createToolObserver(
  config: ToolObserverConfig | ToolActor,
  onEvent?: ToolEventObserver,
) {
  return makeToolObserver('identity' in config ? config : { identity: config, onEvent });
}

function makeToolObserver(config: ToolObserverConfig) {
  const {
    identity,
    createRunId,
    parentAttempt,
    onEvent,
    onLifecycleEvent,
    onRunSummary,
  } = config;
  const runIdentity = lifecycleActor(identity);
  const parent = parentAttempt && {
    runId: parentAttempt.runId,
    stepSeq: parentAttempt.stepSeq,
    toolCallId: parentAttempt.toolCallId,
    attemptSeq: parentAttempt.attemptSeq,
    toolName: parentAttempt.toolName,
  };
  const runMetadata = { ...runIdentity, ...(parent ? { parentAttempt: parent } : {}) };
  let firstRunId = config.runId;
  let run: { id: string; started: number } | undefined;
  let stepSeq = 0;
  let attemptSeq = 0;
  let step:
    | {
        key: AgentStepKey;
        started: number;
        transportInvoked: boolean;
        ended: boolean;
      }
    | undefined;
  // Concurrent attempts are the norm once a read-only batch runs in parallel,
  // and a tool call id is not guaranteed unique within one step, so each id
  // owns a queue instead of a slot.
  const pending = new Map<string, PendingToolAttempt[]>();
  let summary: AgentRunSummary | undefined;

  function toolSummary(toolName: string): AgentToolSummary {
    const existing = summary?.tools[toolName];
    if (existing) return existing;
    const created: AgentToolSummary = {
      calls: 0,
      successes: 0,
      errors: 0,
      blocked: 0,
      aborted: 0,
      durationMs: 0,
    };
    if (summary) summary.tools[toolName] = created;
    return created;
  }

  function emitTool(event: AgentToolEvent) {
    emit(onEvent, event, 'Tool execution observer failed');
  }

  function emitLifecycle(event: AgentLifecycleEvent) {
    emit(onLifecycleEvent, event, 'Agent lifecycle observer failed');
  }

  function startRun() {
    if (run) return run;
    run = { id: firstRunId ?? createRunId?.() ?? randomUUID(), started: performance.now() };
    firstRunId = undefined;
    summary = {
      version: 1,
      runId: run.id,
      actor: identity.actor,
      ...(identity.actor === 'child'
        ? { agentId: identity.agentId, messageId: identity.messageId }
        : {}),
      ...(parent ? { parentAttempt: parent } : {}),
      startedAt: Date.now(),
      endedAt: 0,
      outcome: 'completed',
      durationMs: 0,
      stepCount: 0,
      modelStepCount: 0,
      localStepCount: 0,
      toolCallCount: 0,
      successfulToolCallCount: 0,
      failedToolCallCount: 0,
      blockedToolCallCount: 0,
      abortedToolCallCount: 0,
      retryCount: 0,
      continuationCount: 0,
      usage: emptyUsage(),
      tools: {},
    };
    if (onLifecycleEvent) {
      emitLifecycle({ type: 'run_start', ...runMetadata, runId: run.id, startedAt: Date.now() });
    }
    return run;
  }

  function startStep(key = Object.freeze({ runId: startRun().id, stepSeq: ++stepSeq })) {
    step = { key, started: performance.now(), transportInvoked: false, ended: false };
    attemptSeq = 0;
    return step;
  }

  function endStep(message: AgentMessage, toolCallCount: number) {
    const current = step ?? startStep();
    if (current.ended) return;
    current.ended = true;
    if (summary) {
      summary.stepCount += 1;
      if (current.transportInvoked) summary.modelStepCount += 1;
      else summary.localStepCount += 1;
      summary.toolCallCount += toolCallCount;
      addUsage(summary.usage, usageFromMessage(message));
    }
    emitLifecycle({
      type: 'step_end',
      stepKey: current.key,
      ...assistantStatus(message),
      toolCallCount,
      localOnly: !current.transportInvoked,
      ...(usageFromMessage(message) ? { usage: usageFromMessage(message) } : {}),
      durationMs: performance.now() - current.started,
      endedAt: Date.now(),
    });
  }

  function emitAborted(attempt: PendingToolAttempt) {
    if (!onLifecycleEvent) return;
    const { stepKey, toolCallId, attemptSeq, toolName, started } = attempt;
    emitLifecycle({
      type: 'tool_aborted',
      stepKey,
      toolCallId,
      attemptSeq,
      toolName,
      durationMs: performance.now() - started,
      endedAt: Date.now(),
    });
  }

  /** The oldest unsettled attempt for this id, if any. */
  function settleAttempt(toolCallId: string) {
    const queue = pending.get(toolCallId);
    const attempt = queue?.shift();
    if (!attempt) return;
    if (queue?.length === 0) pending.delete(toolCallId);
    return attempt;
  }

  return {
    nextStep: (): AgentStepKey => startStep().key,
    runStep<T>(key: AgentStepKey, run: () => T): T {
      const current = step?.key === key ? step : startStep(key);
      current.transportInvoked = true;
      return stepContext.run(key, run);
    },
    async runToolExecution<T>(
      toolCallId: string,
      toolName: string,
      execute: () => Promise<T>,
    ): Promise<T> {
      const attempt = pending.get(toolCallId)?.find((entry) => entry.toolName === toolName);
      if (!attempt) return execute();
      const key = Object.freeze({
        ...attempt.stepKey,
        toolCallId,
        attemptSeq: attempt.attemptSeq,
        toolName,
      });
      const context = { key, active: true };
      try {
        return await stepContext.run(attempt.stepKey, () => toolContext.run(context, execute));
      } finally {
        context.active = false;
      }
    },
    block(toolCallId: string, reason: string) {
      const settled = settleAttempt(toolCallId);
      if (settled?.event) {
        if (summary) {
          summary.blockedToolCallCount += 1;
          const item = toolSummary(settled.event.toolName);
          item.calls += 1;
          item.blocked += 1;
          item.durationMs += performance.now() - settled.started;
        }
        emitTool({
          type: 'tool_blocked',
          ...settled.event,
          durationMs: performance.now() - settled.started,
          reason,
        });
      }
    },
    onAgentEvent(event: AgentEvent, signal: AbortSignal) {
      if (event.type === 'agent_start') {
        startRun();
      } else if (
        event.type === 'message_end' &&
        onLifecycleEvent &&
        event.message.role === 'assistant'
      ) {
        // Pi settles the model response before launching tools. Close the model step here
        // for tool batches; turn_end arrives only after those tools have settled.
        const { message } = event;
        if (message.stopReason !== 'aborted' && message.stopReason !== 'error') {
          const count = message.content.filter((part) => part.type === 'toolCall').length;
          if (count > 0) endStep(message, count);
        }
      } else if (event.type === 'turn_end') {
        if (onLifecycleEvent && !step?.ended) {
          const { message } = event;
          const count =
            message.role === 'assistant'
              ? (getLengthToolCallCount(message) ??
                message.content.filter((part) => part.type === 'toolCall').length)
              : (event.toolResults?.length ?? 0);
          endStep(message, count);
        }
        // The legacy observer keeps the last transported step until the next one starts.
        if (onLifecycleEvent) step = undefined;
      } else if (
        event.type === 'tool_execution_start' &&
        step?.transportInvoked &&
        !signal.aborted
      ) {
        const attempt: ToolAttemptMetadata = {
          stepKey: step.key,
          toolCallId: event.toolCallId,
          attemptSeq: ++attemptSeq,
          toolName: event.toolName,
        };
        const started: PendingToolAttempt = { ...attempt, started: performance.now() };
        pending.set(event.toolCallId, [...(pending.get(event.toolCallId) ?? []), started]);
        if (onEvent) {
          started.event = { ...identity, ...attempt, args: event.args, startedAt: Date.now() };
          emitTool({ type: 'tool_start', ...started.event });
        }
      } else if (event.type === 'tool_execution_end') {
        const settled = settleAttempt(event.toolCallId);
        if (!settled) return;
        // Pi emits an error result even when execution stopped on cancellation.
        // Keep the start unpaired in that case so a consumer can see interruption.
        if (signal.aborted && event.isError) {
          if (summary) {
            summary.abortedToolCallCount += 1;
            const item = toolSummary(settled.event?.toolName ?? event.toolName);
            item.calls += 1;
            item.aborted += 1;
            item.durationMs += performance.now() - settled.started;
          }
          emitAborted(settled);
          return;
        }
        if (summary) {
          const item = toolSummary(settled.event?.toolName ?? event.toolName);
          item.calls += 1;
          item.durationMs += performance.now() - settled.started;
          if (event.isError) {
            summary.failedToolCallCount += 1;
            item.errors += 1;
          } else {
            summary.successfulToolCallCount += 1;
            item.successes += 1;
          }
        }
        if (!onEvent) return;
        const { content, details } = event.result as AgentToolResult<unknown>;
        emitTool({
          type: 'tool_end',
          stepKey: settled.stepKey,
          toolCallId: event.toolCallId,
          attemptSeq: settled.attemptSeq,
          outcome: event.isError ? 'error' : 'ok',
          isError: event.isError,
          result: { content, details },
          durationMs: performance.now() - settled.started,
        });
      } else if (event.type === 'agent_end') {
        for (const queue of pending.values()) for (const attempt of queue) emitAborted(attempt);
        if (onLifecycleEvent) {
          const activeRun = startRun();
          const status = assistantStatus(
            event.messages.findLast((message) => message.role === 'assistant'),
          );
          emitLifecycle({
            type: 'run_end',
            ...runMetadata,
            runId: activeRun.id,
            outcome: runOutcome(signal, status.stopReason, status.errorMessage),
            ...status,
            stepCount: stepSeq,
            durationMs: performance.now() - activeRun.started,
            endedAt: Date.now(),
          });
        }
        if (summary) {
          const activeRun = startRun();
          const status = assistantStatus(
            event.messages.findLast((message) => message.role === 'assistant'),
          );
          summary.endedAt = Date.now();
          summary.outcome = runOutcome(signal, status.stopReason, status.errorMessage);
          summary.stopReason = status.stopReason;
          summary.errorMessage = status.errorMessage;
          summary.durationMs = performance.now() - activeRun.started;
          const finished = summary;
          try {
            void Promise.resolve(onRunSummary?.(structuredClone(finished))).catch(() =>
              log.warn('Agent run summary observer failed'),
            );
          } catch {
            log.warn('Agent run summary observer failed');
          }
        }
        pending.clear();
        step = undefined;
        stepSeq = 0;
        run = undefined;
        summary = undefined;
      }
    },
  };
}
