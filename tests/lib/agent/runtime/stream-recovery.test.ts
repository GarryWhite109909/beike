import {
  createAssistantMessageEventStream,
  type AssistantMessage,
  type AssistantMessageEvent,
  type AssistantMessageEventStream,
} from '@earendil-works/pi-ai';
import type { StreamFn } from '@earendil-works/pi-agent-core';
import { describe, expect, it } from 'vitest';
import { createRetryBudget, resolveModelRetryPolicy } from '@/lib/agent/runtime/model-failure';
import { withStreamRecovery } from '@/lib/agent/runtime/stream-recovery';

const EMPTY_USAGE = {
  input: 0,
  output: 0,
  cacheRead: 0,
  cacheWrite: 0,
  totalTokens: 0,
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
};

function assistant(
  content: AssistantMessage['content'],
  stopReason: AssistantMessage['stopReason'] = 'stop',
  extra: Partial<AssistantMessage> = {},
): AssistantMessage {
  return {
    role: 'assistant',
    content,
    api: 'unknown',
    provider: 'unknown',
    model: 'maic-connector',
    usage: { ...EMPTY_USAGE },
    stopReason,
    timestamp: 0,
    ...extra,
  };
}

function textMessage(text: string) {
  return assistant([{ type: 'text', text }]);
}

function errorMessage(errorMessage: string, extra: Partial<AssistantMessage> = {}) {
  return assistant([], 'error', { errorMessage, ...extra });
}

function start(message: AssistantMessage): AssistantMessageEvent {
  return { type: 'start', partial: message };
}

function textEvents(message: AssistantMessage): AssistantMessageEvent[] {
  const text = message.content.find((part) => part.type === 'text');
  const value = text && text.type === 'text' ? text.text : '';
  return [
    start(message),
    { type: 'text_start', contentIndex: 0, partial: message },
    { type: 'text_delta', contentIndex: 0, delta: value, partial: message },
    { type: 'text_end', contentIndex: 0, content: value, partial: message },
    { type: 'done', reason: 'stop', message },
  ];
}

function errorEvents(
  message: AssistantMessage,
  reason: 'error' | 'aborted' = 'error',
): AssistantMessageEvent[] {
  return [start(message), { type: 'error', reason, error: message }];
}

type Step =
  | AssistantMessageEvent[]
  | Error
  | ((stream: AssistantMessageEventStream) => void | Promise<void>);

function scripted(scripts: Step[]): { streamFn: StreamFn; calls: () => number } {
  const queue = [...scripts];
  let callCount = 0;
  const streamFn = ((_model, _context) => {
    callCount += 1;
    const next = queue.shift();
    if (next instanceof Error) throw next;
    const stream = createAssistantMessageEventStream();
    if (Array.isArray(next)) {
      queueMicrotask(() => {
        for (const event of next) stream.push(event);
      });
    } else if (next) {
      queueMicrotask(() => {
        void Promise.resolve(next(stream)).catch((error: unknown) => {
          const message = errorMessage(error instanceof Error ? error.message : String(error));
          stream.push({ type: 'error', reason: 'error', error: message });
        });
      });
    } else {
      queueMicrotask(() => {
        stream.push({
          type: 'error',
          reason: 'error',
          error: errorMessage('unexpected transport'),
        });
      });
    }
    return stream;
  }) as StreamFn;
  return { streamFn, calls: () => callCount };
}

async function collect(streamFn: StreamFn, signal?: AbortSignal) {
  const stream = await streamFn(
    {} as never,
    { messages: [], tools: [] },
    signal ? { signal } : undefined,
  );
  const events: AssistantMessageEvent[] = [];
  for await (const event of stream) events.push(event);
  return { events, message: await stream.result() };
}

const policy = resolveModelRetryPolicy({
  maxRetries: 4,
  baseDelayMs: 100,
  maxDelayMs: 1000,
  maxRetryElapsedMs: 60_000,
  emptyReplyRetries: 1,
});

describe('withStreamRecovery', () => {
  it('retries an error before content and forwards only one start event', async () => {
    const failed = errorMessage('LLM stream ended without a terminal event');
    const ok = textMessage('recovered');
    const { streamFn, calls } = scripted([errorEvents(failed), textEvents(ok)]);
    const sleeps: number[] = [];
    const observed: string[] = [];
    const wrapped = withStreamRecovery(streamFn, {
      policy,
      sleep: async (ms) => {
        sleeps.push(ms);
        return true;
      },
      random: () => 0,
      onEvent: (event) => observed.push(event.type),
    });

    const { events, message } = await collect(wrapped);

    expect(calls()).toBe(2);
    expect(sleeps).toEqual([50]);
    expect(observed).toEqual(['retry', 'recovered']);
    expect(events.filter((event) => event.type === 'start')).toHaveLength(1);
    expect(events.map((event) => event.type)).toEqual([
      'start',
      'text_start',
      'text_delta',
      'text_end',
      'done',
    ]);
    expect(message.content).toEqual([{ type: 'text', text: 'recovered' }]);
  });

  it('calls the inner stream function synchronously before returning', () => {
    const ok = textMessage('hi');
    const { streamFn, calls } = scripted([textEvents(ok)]);
    const wrapped = withStreamRecovery(streamFn, { policy });
    void wrapped({} as never, { messages: [], tools: [] });
    expect(calls()).toBe(1);
  });

  it('retries the runtime idle timeout marker', async () => {
    const failed = errorMessage(
      '[MODEL_REQUEST_IDLE_TIMEOUT] Model request received no upstream response within the idle window. Retry to continue.',
    );
    const ok = textMessage('after idle');
    const { streamFn, calls } = scripted([errorEvents(failed), textEvents(ok)]);
    const wrapped = withStreamRecovery(streamFn, {
      policy,
      sleep: async () => true,
      random: () => 0,
    });
    const { message, events } = await collect(wrapped);
    expect(calls()).toBe(2);
    expect(message.stopReason).toBe('stop');
    expect(events.at(-1)?.type).toBe('done');
  });

  it('retries a stream that ends without a terminal event', async () => {
    const partial = textMessage('incomplete');
    const complete = textMessage('complete');
    let calls = 0;
    const streamFn = ((_model: unknown, _context: unknown) => {
      calls += 1;
      if (calls === 1) {
        return {
          async *[Symbol.asyncIterator]() {
            yield start(partial);
          },
          result: async () => partial,
        } as unknown as AssistantMessageEventStream;
      }
      const stream = createAssistantMessageEventStream();
      queueMicrotask(() => {
        for (const event of textEvents(complete)) stream.push(event);
      });
      return stream;
    }) as StreamFn;
    const wrapped = withStreamRecovery(streamFn, {
      policy,
      sleep: async () => true,
      random: () => 0,
    });
    const { message } = await collect(wrapped);
    expect(calls).toBe(2);
    expect(message.content).toEqual([{ type: 'text', text: 'complete' }]);
  });

  it('does not retry once text was forwarded', async () => {
    const partial = textMessage('visible');
    const { streamFn, calls } = scripted([
      (stream) => {
        stream.push(start(partial));
        stream.push({ type: 'text_start', contentIndex: 0, partial });
        stream.push({ type: 'text_delta', contentIndex: 0, delta: 'visible', partial });
        stream.push({
          type: 'error',
          reason: 'error',
          error: errorMessage('LLM stream ended without a terminal event'),
        });
      },
    ]);
    const exhausted: Array<{ reason?: string }> = [];
    const wrapped = withStreamRecovery(streamFn, {
      policy,
      sleep: async () => true,
      onEvent: (event) => {
        if (event.type === 'exhausted') exhausted.push(event);
      },
    });
    const { events, message } = await collect(wrapped);
    expect(calls()).toBe(1);
    expect(exhausted.map((event) => event.reason)).toEqual(['committed']);
    expect(events.filter((event) => event.type === 'text_delta')).toHaveLength(1);
    expect(message.stopReason).toBe('error');
  });

  it('does not retry a non-retryable refusal', async () => {
    const failed = errorMessage('Quota exceeded: insufficient_quota');
    const { streamFn, calls } = scripted([errorEvents(failed)]);
    const exhausted: Array<{ reason?: string }> = [];
    const wrapped = withStreamRecovery(streamFn, {
      policy,
      sleep: async () => true,
      onEvent: (event) => {
        if (event.type === 'exhausted') exhausted.push(event);
      },
    });
    const { message } = await collect(wrapped);
    expect(calls()).toBe(1);
    expect(exhausted.map((event) => event.reason)).toEqual(['non_retryable']);
    expect(message).toMatchObject({
      stopReason: 'error',
      errorMessage: 'Quota exceeded: insufficient_quota',
    });
  });

  it('does not amplify an AI SDK exhausted transport retry chain', async () => {
    const cause = {
      message: 'Failed after 3 attempts',
      reason: 'maxRetriesExceeded',
      errors: [{ statusCode: 503, isRetryable: true }],
    };
    const message = errorMessage('Failed after 3 attempts');
    const { attachModelFailureCause } = await import('@/lib/agent/runtime/model-failure');
    attachModelFailureCause(message, cause);
    const { streamFn, calls } = scripted([
      [start(message), { type: 'error', reason: 'error', error: message }],
    ]);
    const exhausted: Array<{ reason?: string }> = [];
    const wrapped = withStreamRecovery(streamFn, {
      policy,
      sleep: async () => true,
      onEvent: (event) => {
        if (event.type === 'exhausted') exhausted.push(event);
      },
    });
    const result = await collect(wrapped);
    expect(calls()).toBe(1);
    expect(exhausted.map((event) => event.reason)).toEqual(['transport_exhausted']);
    expect(result.message.stopReason).toBe('error');
  });

  it('honors Retry-After from the raw failure cause', async () => {
    const message = errorMessage('Too many requests');
    const cause = { statusCode: 429, responseHeaders: { 'retry-after': '7' } };
    const { attachModelFailureCause } = await import('@/lib/agent/runtime/model-failure');
    attachModelFailureCause(message, cause);
    const ok = textMessage('later');
    const { streamFn } = scripted([
      [start(message), { type: 'error', reason: 'error', error: message }],
      textEvents(ok),
    ]);
    const sleeps: number[] = [];
    const wrapped = withStreamRecovery(streamFn, {
      policy,
      sleep: async (ms) => {
        sleeps.push(ms);
        return true;
      },
      random: () => 0,
    });
    await collect(wrapped);
    expect(sleeps).toEqual([7000]);
  });

  it('shares one retry budget across logical calls', async () => {
    const budget = createRetryBudget({ ...policy, maxRetries: 1 });
    const failed = errorMessage('LLM stream ended without a terminal event');
    const { streamFn, calls } = scripted([
      errorEvents(failed),
      errorEvents(failed),
      errorEvents(failed),
    ]);
    const exhausted: Array<{ reason?: string }> = [];
    const wrapped = withStreamRecovery(streamFn, {
      budget,
      sleep: async () => true,
      random: () => 0,
      onEvent: (event) => {
        if (event.type === 'exhausted') exhausted.push(event);
      },
    });
    const first = await collect(wrapped);
    const second = await collect(wrapped);
    expect(calls()).toBe(3);
    expect(first.message.stopReason).toBe('error');
    expect(second.message.stopReason).toBe('error');
    expect(exhausted.map((event) => event.reason)).toEqual(['budget', 'budget']);
    expect(budget.snapshot()).toEqual({ used: 1, maxRetries: 1, remaining: 0 });
  });

  it('stops waiting when the run aborts during backoff', async () => {
    const failed = errorMessage('LLM stream ended without a terminal event');
    const controller = new AbortController();
    let startedSleep!: () => void;
    const sleepStarted = new Promise<void>((resolve) => {
      startedSleep = resolve;
    });
    let releaseSleep!: (value: boolean) => void;
    const { streamFn, calls } = scripted([errorEvents(failed), textEvents(textMessage('never'))]);
    const wrapped = withStreamRecovery(streamFn, {
      policy,
      sleep: (_ms, signal) =>
        new Promise<boolean>((resolve) => {
          releaseSleep = resolve;
          startedSleep();
          signal?.addEventListener('abort', () => resolve(false), { once: true });
        }),
    });
    const stream = await wrapped(
      {} as never,
      { messages: [], tools: [] },
      { signal: controller.signal },
    );
    const events: AssistantMessageEvent[] = [];
    const runner = (async () => {
      for await (const event of stream) events.push(event);
    })();
    await sleepStarted;
    controller.abort('user cancelled');
    releaseSleep(false);
    await runner;
    expect(calls()).toBe(1);
    expect(events.filter((event) => event.type === 'error')).toHaveLength(1);
    expect((await stream.result()).stopReason).toBe('aborted');
  });

  it('retries an empty stop reply once, then delivers it if still empty', async () => {
    const empty = assistant([]);
    const ok = textMessage('filled');
    const { streamFn, calls } = scripted([
      [start(empty), { type: 'done', reason: 'stop', message: empty }],
      textEvents(ok),
    ]);
    const wrapped = withStreamRecovery(streamFn, {
      policy,
      sleep: async () => true,
      random: () => 0,
    });
    const first = await collect(wrapped);
    expect(calls()).toBe(2);
    expect(first.message.content).toEqual([{ type: 'text', text: 'filled' }]);

    const secondSet = scripted([
      [start(empty), { type: 'done', reason: 'stop', message: empty }],
      [start(empty), { type: 'done', reason: 'stop', message: empty }],
    ]);
    const wrappedAgain = withStreamRecovery(secondSet.streamFn, {
      policy,
      sleep: async () => true,
      random: () => 0,
    });
    const second = await collect(wrappedAgain);
    expect(secondSet.calls()).toBe(2);
    expect(second.message.stopReason).toBe('stop');
    expect(second.message.content).toEqual([]);
  });

  it('retries a thrown stream function call and a malformed tool-call finish is not committed', async () => {
    const ok = textMessage('ok');
    const { streamFn, calls } = scripted([
      new Error('LLM stream ended without a terminal event'),
      textEvents(ok),
    ]);
    const wrapped = withStreamRecovery(streamFn, {
      policy,
      sleep: async () => true,
      random: () => 0,
    });
    const result = await collect(wrapped);
    expect(calls()).toBe(2);
    expect(result.message.content).toEqual([{ type: 'text', text: 'ok' }]);
  });

  it('does not retry after tool call events were forwarded', async () => {
    const partial = assistant(
      [{ type: 'toolCall', id: 'call-1', name: 'demo', arguments: { value: 1 } }],
      'toolUse',
    );
    const { streamFn, calls } = scripted([
      (stream) => {
        stream.push(start(partial));
        stream.push({ type: 'toolcall_start', contentIndex: 0, partial });
        stream.push({
          type: 'toolcall_end',
          contentIndex: 0,
          toolCall: partial.content[0] as never,
          partial,
        });
        stream.push({
          type: 'error',
          reason: 'error',
          error: errorMessage('LLM stream ended without a terminal event'),
        });
      },
    ]);
    const wrapped = withStreamRecovery(streamFn, {
      policy,
      sleep: async () => true,
      random: () => 0,
    });
    const result = await collect(wrapped);
    expect(calls()).toBe(1);
    expect(result.message.stopReason).toBe('error');
  });
});
