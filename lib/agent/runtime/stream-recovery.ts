/**
 * StreamFn-level recovery for failures that the AI SDK transport cannot retry
 * on its own: idle timeouts, streams that end before a terminal event, error
 * events before any content was released, and empty stop replies.
 *
 * The wrapper only retries when nothing content-bearing has reached the pi
 * loop yet. Once text, reasoning or tool-call events were forwarded, a retry
 * could duplicate visible output or dispatch a tool twice, so the failure is
 * passed through unchanged.
 */
import {
  createAssistantMessageEventStream,
  type AssistantMessage,
  type AssistantMessageEvent,
  type AssistantMessageEventStream,
} from '@earendil-works/pi-ai';
import type { StreamFn } from '@earendil-works/pi-agent-core';
import {
  attachModelFailureCause,
  classifyModelFailure,
  computeRetryDelayMs,
  createRetryBudget,
  readModelFailureCause,
  type ModelFailureVerdict,
  type RetryBudget,
  type RetryBudgetSnapshot,
  type RetryPolicy,
} from './model-failure';

const EMPTY_USAGE = {
  input: 0,
  output: 0,
  cacheRead: 0,
  cacheWrite: 0,
  totalTokens: 0,
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
};

export type StreamRecoveryExhaustedReason =
  | 'non_retryable'
  | 'committed'
  | 'transport_exhausted'
  | 'budget'
  | 'window'
  | 'empty_reply_limit';

export interface StreamRecoveryEvent {
  type: 'retry' | 'recovered' | 'exhausted';
  /** Recovery retry ordinal of this logical call (0 for the initial request). */
  attempt: number;
  failure: ModelFailureVerdict;
  delayMs?: number;
  reason?: StreamRecoveryExhaustedReason;
  budget?: RetryBudgetSnapshot;
}

export type RecoverySleep = (ms: number, signal?: AbortSignal) => Promise<boolean>;

export interface StreamRecoveryOptions {
  /** Shared budget; when omitted one budget is created for this wrapper. */
  budget?: RetryBudget;
  /** Used only when no budget was supplied. */
  policy?: Partial<RetryPolicy>;
  onEvent?: (event: StreamRecoveryEvent) => void;
  /** Injectable delay for tests; resolves false when aborted before the delay ends. */
  sleep?: RecoverySleep;
  random?: () => number;
  now?: () => number;
}

function terminalMessage(stopReason: 'error' | 'aborted', message: string): AssistantMessage {
  return {
    role: 'assistant',
    content: [],
    api: 'unknown',
    provider: 'unknown',
    model: 'maic-connector',
    usage: { ...EMPTY_USAGE, cost: { ...EMPTY_USAGE.cost } },
    stopReason,
    errorMessage: message,
    timestamp: Date.now(),
  };
}

async function defaultSleep(ms: number, signal?: AbortSignal): Promise<boolean> {
  if (signal?.aborted) return false;
  if (ms <= 0) return true;
  return new Promise<boolean>((resolve) => {
    const onAbort = () => {
      clearTimeout(timer);
      resolve(false);
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve(true);
    }, ms);
    timer.unref?.();
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function isEmptyReply(message: AssistantMessage): boolean {
  return !message.content.some(
    (block) => block.type === 'toolCall' || (block.type === 'text' && block.text.trim().length > 0),
  );
}

interface FailureInfo {
  verdict: ModelFailureVerdict;
  aborted: boolean;
  errorEvent?: Extract<AssistantMessageEvent, { type: 'error' }>;
  cause?: unknown;
}

export function withStreamRecovery(
  streamFn: StreamFn,
  options: StreamRecoveryOptions = {},
): StreamFn {
  const budget = options.budget ?? createRetryBudget(options.policy);
  const policy = budget.policy;
  const sleep = options.sleep ?? defaultSleep;
  const random = options.random ?? Math.random;
  const now = options.now ?? Date.now;

  return ((model, context, streamOptions) => {
    const output = createAssistantMessageEventStream();
    const signal = streamOptions?.signal;

    const emitEvent = (event: StreamRecoveryEvent): void => {
      if (!options.onEvent) return;
      try {
        options.onEvent({ ...event, budget: budget.snapshot() });
      } catch {
        // Observers never change a model call.
      }
    };

    const pushAborted = (reason?: unknown): void => {
      const message = terminalMessage(
        'aborted',
        typeof reason === 'string' && reason.trim() ? reason : 'Operation aborted',
      );
      output.push({ type: 'error', reason: 'aborted', error: message });
    };

    const pushFailure = (failure: FailureInfo | undefined, aborted: boolean): void => {
      if (failure?.errorEvent) {
        output.push(failure.errorEvent);
        return;
      }
      const reason = aborted
        ? typeof signal?.reason === 'string' && signal.reason.trim()
          ? signal.reason
          : 'Operation aborted'
        : failure?.verdict.message || 'Model request failed';
      const message = terminalMessage(aborted ? 'aborted' : 'error', reason);
      if (failure?.cause !== undefined) attachModelFailureCause(message, failure.cause);
      output.push({ type: 'error', reason: aborted ? 'aborted' : 'error', error: message });
    };

    const classifyThrown = (error: unknown): FailureInfo => {
      const aborted =
        signal?.aborted === true ||
        (error instanceof Error && error.name === 'AbortError') ||
        (typeof error === 'object' &&
          error !== null &&
          (error as { name?: unknown }).name === 'AbortError');
      const errorMessage =
        error instanceof Error
          ? error.message
          : typeof error === 'string'
            ? error
            : 'Model request failed';
      return {
        verdict: classifyModelFailure({ error, errorMessage, aborted, nowMs: now() }),
        aborted,
        cause: error,
      };
    };

    const classifyErrorEvent = (
      event: Extract<AssistantMessageEvent, { type: 'error' }>,
    ): FailureInfo => {
      const message = event.error;
      const cause = readModelFailureCause(message);
      const aborted =
        event.reason === 'aborted' || message.stopReason === 'aborted' || signal?.aborted === true;
      const verdict = classifyModelFailure({
        ...(cause !== undefined ? { error: cause } : {}),
        errorMessage: message.errorMessage ?? '',
        aborted,
        nowMs: now(),
      });
      return {
        verdict,
        aborted,
        errorEvent: event,
        ...(cause !== undefined ? { cause } : {}),
      };
    };

    const run = async (): Promise<void> => {
      let startForwarded = false;
      let recoveryRetries = 0;
      let emptyRetries = 0;
      let episodeStartedAt: number | undefined;
      let lastFailure: ModelFailureVerdict | undefined;

      attemptLoop: for (;;) {
        if (signal?.aborted) {
          pushAborted(signal.reason);
          return;
        }

        let contentCommitted = false;
        let failure: FailureInfo | undefined;
        let emptyDoneEvent: Extract<AssistantMessageEvent, { type: 'done' }> | undefined;

        try {
          const inner = await streamFn(model, context, streamOptions);
          if (!inner || typeof inner[Symbol.asyncIterator] !== 'function') {
            throw new Error('LLM stream function returned no stream');
          }
          for await (const event of inner) {
            if (event.type === 'start') {
              // A failed attempt may already have emitted the single start
              // event pi needs; later attempts must not push a second partial.
              if (!startForwarded) {
                output.push(event);
                startForwarded = true;
              }
              continue;
            }
            if (event.type === 'error') {
              failure = classifyErrorEvent(event);
              break;
            }
            if (event.type === 'done') {
              if (!contentCommitted && event.reason === 'stop' && isEmptyReply(event.message)) {
                emptyDoneEvent = event;
                break;
              }
              output.push(event);
              if (recoveryRetries > 0 && lastFailure) {
                emitEvent({ type: 'recovered', attempt: recoveryRetries, failure: lastFailure });
              }
              return;
            }
            contentCommitted = true;
            output.push(event);
          }
        } catch (error) {
          if (!failure) failure = classifyThrown(error);
        }

        if (emptyDoneEvent) {
          if (signal?.aborted) {
            pushAborted(signal.reason);
            return;
          }
          const verdict = classifyModelFailure({
            emptyReply: true,
            errorMessage: 'LLM returned an empty stop reply',
            nowMs: now(),
          });
          if (emptyRetries >= policy.emptyReplyRetries) {
            emitEvent({
              type: 'exhausted',
              attempt: recoveryRetries,
              failure: verdict,
              reason: 'empty_reply_limit',
            });
            output.push(emptyDoneEvent);
            return;
          }
          const failureAt = now();
          const episodeStart = episodeStartedAt ?? failureAt;
          const delayMs = computeRetryDelayMs({
            retryNumber: recoveryRetries + 1,
            policy,
            random,
          });
          if (delayMs > policy.maxRetryElapsedMs - (failureAt - episodeStart)) {
            emitEvent({
              type: 'exhausted',
              attempt: recoveryRetries,
              failure: verdict,
              reason: 'window',
            });
            output.push(emptyDoneEvent);
            return;
          }
          if (!budget.tryConsume()) {
            emitEvent({
              type: 'exhausted',
              attempt: recoveryRetries,
              failure: verdict,
              reason: 'budget',
            });
            output.push(emptyDoneEvent);
            return;
          }
          episodeStartedAt = episodeStart;
          emptyRetries += 1;
          recoveryRetries += 1;
          lastFailure = verdict;
          emitEvent({ type: 'retry', attempt: recoveryRetries, failure: verdict, delayMs });
          const slept = await sleep(delayMs, signal);
          if (!slept || signal?.aborted) {
            pushAborted(signal?.reason);
            return;
          }
          continue attemptLoop;
        }

        if (!failure) {
          failure = classifyThrown(new Error('LLM stream ended without a terminal event'));
        }

        if (failure.aborted || signal?.aborted) {
          pushFailure(failure, true);
          return;
        }

        const verdict = failure.verdict;
        if (contentCommitted) {
          emitEvent({
            type: 'exhausted',
            attempt: recoveryRetries,
            failure: verdict,
            reason: 'committed',
          });
          pushFailure(failure, false);
          return;
        }
        if (!verdict.retryable) {
          emitEvent({
            type: 'exhausted',
            attempt: recoveryRetries,
            failure: verdict,
            reason: 'non_retryable',
          });
          pushFailure(failure, false);
          return;
        }
        if (verdict.transportRetriesExhausted) {
          emitEvent({
            type: 'exhausted',
            attempt: recoveryRetries,
            failure: verdict,
            reason: 'transport_exhausted',
          });
          pushFailure(failure, false);
          return;
        }

        const failureAt = now();
        const episodeStart = episodeStartedAt ?? failureAt;
        const delayMs = computeRetryDelayMs({
          retryNumber: recoveryRetries + 1,
          policy,
          ...(verdict.retryAfterMs !== undefined ? { retryAfterMs: verdict.retryAfterMs } : {}),
          random,
        });
        if (delayMs > policy.maxRetryElapsedMs - (failureAt - episodeStart)) {
          emitEvent({
            type: 'exhausted',
            attempt: recoveryRetries,
            failure: verdict,
            reason: 'window',
          });
          pushFailure(failure, false);
          return;
        }
        if (!budget.tryConsume()) {
          emitEvent({
            type: 'exhausted',
            attempt: recoveryRetries,
            failure: verdict,
            reason: 'budget',
          });
          pushFailure(failure, false);
          return;
        }
        episodeStartedAt = episodeStart;
        recoveryRetries += 1;
        lastFailure = verdict;
        emitEvent({ type: 'retry', attempt: recoveryRetries, failure: verdict, delayMs });
        const slept = await sleep(delayMs, signal);
        if (!slept || signal?.aborted) {
          pushAborted(signal?.reason);
          return;
        }
      }
    };

    void run().catch((error: unknown) => {
      const message = terminalMessage(
        'error',
        error instanceof Error && error.message ? error.message : 'Model stream recovery failed.',
      );
      attachModelFailureCause(message, error);
      output.push({ type: 'error', reason: 'error', error: message });
    });

    return output as AssistantMessageEventStream;
  }) as StreamFn;
}
