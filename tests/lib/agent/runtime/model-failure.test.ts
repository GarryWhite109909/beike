import { RetryError } from 'ai';
import { describe, expect, it } from 'vitest';
import {
  classifyModelFailure,
  computeRetryDelayMs,
  createRetryBudget,
  parseRetryAfterMs,
  readRetryAfterMs,
  resolveModelRetryPolicy,
} from '@/lib/agent/runtime/model-failure';

describe('model failure classification', () => {
  it('recognizes the runtime idle timeout marker as retryable', () => {
    const verdict = classifyModelFailure({
      errorMessage: '[MODEL_REQUEST_IDLE_TIMEOUT] Model request received no upstream response.',
    });
    expect(verdict).toMatchObject({ kind: 'idle_timeout', retryable: true });
  });

  it('recognizes an empty reply passed by the recovery layer', () => {
    const verdict = classifyModelFailure({ emptyReply: true, errorMessage: 'empty' });
    expect(verdict).toMatchObject({ kind: 'empty_reply', retryable: true });
  });

  it('classifies rate limits with Retry-After headers', () => {
    const verdict = classifyModelFailure({
      error: {
        statusCode: 429,
        isRetryable: true,
        message: 'Too many requests',
        responseHeaders: { 'Retry-After': '7' },
      },
      errorMessage: 'Too many requests',
      nowMs: 1_000_000,
    });
    expect(verdict).toMatchObject({
      kind: 'rate_limited',
      retryable: true,
      statusCode: 429,
      retryAfterMs: 7000,
    });
  });

  it('classifies auth, bad request and context overflow as non-retryable', () => {
    expect(
      classifyModelFailure({ error: { statusCode: 401 }, errorMessage: 'Unauthorized' }),
    ).toMatchObject({ kind: 'auth', retryable: false });
    expect(
      classifyModelFailure({ error: { statusCode: 400 }, errorMessage: 'Bad request' }),
    ).toMatchObject({ kind: 'bad_request', retryable: false });
    expect(
      classifyModelFailure({
        error: { statusCode: 400 },
        errorMessage: "This model's maximum context length is 128000 tokens",
      }),
    ).toMatchObject({ kind: 'context_overflow', retryable: false });
    expect(
      classifyModelFailure({ errorMessage: 'LLM stream finished with content-filter' }),
    ).toMatchObject({ kind: 'content_filter', retryable: false });
  });

  it('classifies explicit quota refusals as non-retryable', () => {
    const verdict = classifyModelFailure({
      error: {
        statusCode: 429,
        isRetryable: true,
        message: 'Quota exceeded',
        responseBody: JSON.stringify({ error: { code: 'insufficient_quota' } }),
      },
      errorMessage: 'Quota exceeded',
    });
    expect(verdict).toMatchObject({ kind: 'quota_exhausted', retryable: false });
  });

  it('classifies network, premature stream end and unknown failures', () => {
    expect(
      classifyModelFailure({ errorMessage: 'Cannot connect to API: connect ECONNRESET' }),
    ).toMatchObject({ kind: 'network', retryable: true });
    expect(
      classifyModelFailure({ errorMessage: 'LLM stream ended without a terminal event' }),
    ).toMatchObject({ kind: 'stream_interrupted', retryable: true });
    expect(classifyModelFailure({ errorMessage: 'something unexpected' })).toMatchObject({
      kind: 'unknown',
      retryable: false,
    });
  });

  it('marks an AI SDK exhausted retry chain and keeps the nested cause', () => {
    const exhausted = new RetryError({
      message: 'Failed after 3 attempts',
      reason: 'maxRetriesExceeded',
      errors: [
        Object.assign(new Error('overloaded'), { statusCode: 529, isRetryable: true }),
        Object.assign(new Error('overloaded'), { statusCode: 529, isRetryable: true }),
        Object.assign(new Error('overloaded'), { statusCode: 529, isRetryable: true }),
      ],
    });
    const verdict = classifyModelFailure({
      error: exhausted,
      errorMessage: exhausted.message,
    });
    expect(verdict).toMatchObject({
      kind: 'overloaded',
      retryable: true,
      statusCode: 529,
      transportRetriesExhausted: true,
    });
  });
});

describe('Retry-After parsing', () => {
  it('parses delta seconds and HTTP dates', () => {
    expect(parseRetryAfterMs('3')).toBe(3000);
    expect(parseRetryAfterMs('1.5')).toBe(1500);
    expect(parseRetryAfterMs('not-a-date')).toBeUndefined();
    const now = Date.UTC(2026, 11, 18, 10, 0, 0);
    expect(parseRetryAfterMs(new Date(now + 5000).toUTCString(), now)).toBe(5000);
  });

  it('prefers retry-after-ms and reads Headers objects', () => {
    expect(
      readRetryAfterMs({ responseHeaders: { 'retry-after-ms': '250', 'retry-after': '9' } }),
    ).toBe(250);
    expect(readRetryAfterMs({ responseHeaders: new Headers({ 'retry-after': '4' }) })).toBe(4000);
    expect(readRetryAfterMs({ retryAfterMs: 1200 })).toBe(1200);
    expect(readRetryAfterMs(new Error('no headers'))).toBeUndefined();
  });
});

describe('retry policy and budget', () => {
  it('clamps policy values and shares a retry counter across calls', () => {
    const policy = resolveModelRetryPolicy({ maxRetries: 2, baseDelayMs: 500, maxDelayMs: 100 });
    expect(policy.baseDelayMs).toBe(100);
    const budget = createRetryBudget({ maxRetries: 2 });
    expect(budget.tryConsume()).toBe(true);
    expect(budget.tryConsume()).toBe(true);
    expect(budget.tryConsume()).toBe(false);
    expect(budget.snapshot()).toEqual({ used: 2, maxRetries: 2, remaining: 0 });
  });

  it('computes equal-jitter exponential delays with a Retry-After floor', () => {
    const policy = resolveModelRetryPolicy({
      maxRetries: 5,
      baseDelayMs: 1000,
      maxDelayMs: 3000,
      maxRetryElapsedMs: 60_000,
    });
    expect(computeRetryDelayMs({ retryNumber: 1, policy, random: () => 0 })).toBe(500);
    expect(computeRetryDelayMs({ retryNumber: 1, policy, random: () => 1 })).toBe(1000);
    expect(computeRetryDelayMs({ retryNumber: 2, policy, random: () => 0 })).toBe(1000);
    expect(computeRetryDelayMs({ retryNumber: 4, policy, random: () => 1 })).toBe(3000);
    expect(
      computeRetryDelayMs({ retryNumber: 1, policy, retryAfterMs: 7000, random: () => 1 }),
    ).toBe(7000);
  });
});
