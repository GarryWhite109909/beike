import type { AssistantMessageEvent, SimpleStreamOptions } from '@earendil-works/pi-ai';
import { afterEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ streamLLM: vi.fn() }));
vi.mock('@/lib/ai/llm', () => ({ streamLLM: mocks.streamLLM }));

import { createCallLlmStreamFn } from '@/lib/agent/runtime/stream-fn';
import { classifyModelFailure, readModelFailureCause } from '@/lib/agent/runtime/model-failure';

const ZERO_USAGE = {
  inputTokens: 0,
  outputTokens: 0,
  inputTokenDetails: { cacheReadTokens: 0, cacheWriteTokens: 0 },
};

function finish() {
  return { type: 'finish', finishReason: 'stop', totalUsage: ZERO_USAGE };
}

function resultFrom(parts: Array<Record<string, unknown>>) {
  return {
    fullStream: (async function* () {
      for (const part of parts) yield part;
    })(),
    usage: new Promise(() => {}),
  };
}

async function collect(options: { transportRetries?: number } = {}, signal?: AbortSignal) {
  const streamFn = createCallLlmStreamFn({
    languageModel: {} as never,
    ...options,
  });
  const stream = await streamFn(
    {} as never,
    { systemPrompt: 'system', messages: [], tools: [] },
    signal ? ({ signal } as SimpleStreamOptions) : undefined,
  );
  const events: AssistantMessageEvent[] = [];
  for await (const event of stream) events.push(event);
  return { events, message: await stream.result() };
}

afterEach(() => mocks.streamLLM.mockReset());

describe('stream-fn retry options and failure metadata', () => {
  it('passes transportRetries to streamLLM as maxRetries and leaves it omitted by default', async () => {
    mocks.streamLLM.mockReturnValue(resultFrom([finish()]));
    await collect({ transportRetries: 0 });
    expect(mocks.streamLLM.mock.calls[0][0]).toMatchObject({ maxRetries: 0 });

    mocks.streamLLM.mockReset();
    mocks.streamLLM.mockReturnValue(resultFrom([finish()]));
    await collect();
    expect(mocks.streamLLM.mock.calls[0][0]).not.toHaveProperty('maxRetries');
  });

  it('attaches the raw provider error to the pi error message for recovery classification', async () => {
    const providerError = {
      statusCode: 429,
      isRetryable: true,
      message: 'Too many requests',
      responseHeaders: { 'retry-after': '2' },
    };
    mocks.streamLLM.mockReturnValue({
      fullStream: (async function* () {
        throw providerError;
      })(),
      usage: new Promise(() => {}),
    });
    const { events, message } = await collect();
    expect(message.stopReason).toBe('error');
    expect(events.at(-1)?.type).toBe('error');
    const cause = readModelFailureCause(message);
    expect(cause).toBe(providerError);
    expect(
      classifyModelFailure({ error: cause, errorMessage: message.errorMessage, nowMs: 1_000_000 }),
    ).toMatchObject({ kind: 'rate_limited', retryable: true, retryAfterMs: 2000 });
  });
});
