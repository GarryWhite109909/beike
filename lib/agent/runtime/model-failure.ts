/**
 * Provider-neutral failure classification, Retry-After parsing and retry
 * budget primitives for one model request. Kept free of runtime/UI state so
 * both the pi StreamFn adapter and tests can depend on it.
 */
import { RetryError } from 'ai';
import { MODEL_REQUEST_IDLE_TIMEOUT, modelRequestFailureCode } from './request-failure';

export type ModelFailureKind =
  | 'aborted'
  | 'idle_timeout'
  | 'rate_limited'
  | 'overloaded'
  | 'server_error'
  | 'transient'
  | 'network'
  | 'stream_interrupted'
  | 'empty_reply'
  | 'quota_exhausted'
  | 'auth'
  | 'bad_request'
  | 'content_filter'
  | 'context_overflow'
  | 'unknown';

export interface ModelFailureVerdict {
  kind: ModelFailureKind;
  retryable: boolean;
  message: string;
  statusCode?: number;
  retryAfterMs?: number;
  /** True when the SDK's own transport retries (+ fallback) already ran. */
  transportRetriesExhausted?: boolean;
}

export interface ModelFailureInput {
  error?: unknown;
  errorMessage?: string;
  aborted?: boolean;
  emptyReply?: boolean;
  nowMs?: number;
}

export interface RetryPolicy {
  /** Logical recovery retries shared by one run budget. */
  maxRetries: number;
  /** SDK-level connection retries per model call. */
  transportRetries: number;
  baseDelayMs: number;
  maxDelayMs: number;
  /** Longest wait budget for one failure episode, from its first failure. */
  maxRetryElapsedMs: number;
  /** Retries allowed for a stop reply that released no text or tool call. */
  emptyReplyRetries: number;
  /** Seamless continuations per assistant reply truncated by the output limit. */
  lengthContinuations: number;
}

export const DEFAULT_MODEL_RETRY_POLICY: Readonly<RetryPolicy> = {
  maxRetries: 8,
  transportRetries: 2,
  baseDelayMs: 2_000,
  maxDelayMs: 30_000,
  maxRetryElapsedMs: 180_000,
  emptyReplyRetries: 1,
  lengthContinuations: 2,
};

const MAX_POLICY_RETRIES = 32;
const MAX_EMPTY_REPLY_RETRIES = 5;
const MAX_LENGTH_CONTINUATIONS = 6;

function clampInt(value: unknown, fallback: number, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, Math.round(value)));
}

export function resolveModelRetryPolicy(input: Partial<RetryPolicy> | undefined = {}): RetryPolicy {
  const maxDelayMs = clampInt(
    input.maxDelayMs,
    DEFAULT_MODEL_RETRY_POLICY.maxDelayMs,
    0,
    15 * 60_000,
  );
  const baseDelayMs = Math.min(
    maxDelayMs,
    clampInt(input.baseDelayMs, DEFAULT_MODEL_RETRY_POLICY.baseDelayMs, 0, 10 * 60_000),
  );
  return {
    maxRetries: clampInt(
      input.maxRetries,
      DEFAULT_MODEL_RETRY_POLICY.maxRetries,
      0,
      MAX_POLICY_RETRIES,
    ),
    transportRetries: clampInt(
      input.transportRetries,
      DEFAULT_MODEL_RETRY_POLICY.transportRetries,
      0,
      10,
    ),
    baseDelayMs,
    maxDelayMs,
    maxRetryElapsedMs: clampInt(
      input.maxRetryElapsedMs,
      DEFAULT_MODEL_RETRY_POLICY.maxRetryElapsedMs,
      1,
      60 * 60_000,
    ),
    emptyReplyRetries: clampInt(
      input.emptyReplyRetries,
      DEFAULT_MODEL_RETRY_POLICY.emptyReplyRetries,
      0,
      MAX_EMPTY_REPLY_RETRIES,
    ),
    lengthContinuations: clampInt(
      input.lengthContinuations,
      DEFAULT_MODEL_RETRY_POLICY.lengthContinuations,
      0,
      MAX_LENGTH_CONTINUATIONS,
    ),
  };
}

export interface RetryBudgetSnapshot {
  used: number;
  maxRetries: number;
  remaining: number;
}

export interface RetryBudget {
  readonly policy: RetryPolicy;
  /** Consume one logical retry; false once the shared budget is spent. */
  tryConsume(): boolean;
  remaining(): number;
  snapshot(): RetryBudgetSnapshot;
}

/** A budget shared by every model request of one agent run (main + subagents). */
export function createRetryBudget(policyInput: Partial<RetryPolicy> = {}): RetryBudget {
  const policy = resolveModelRetryPolicy(policyInput);
  let used = 0;
  return {
    policy,
    tryConsume() {
      if (used >= policy.maxRetries) return false;
      used += 1;
      return true;
    },
    remaining() {
      return Math.max(0, policy.maxRetries - used);
    },
    snapshot() {
      return {
        used,
        maxRetries: policy.maxRetries,
        remaining: Math.max(0, policy.maxRetries - used),
      };
    },
  };
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object'
    ? (value as Record<string, unknown>)
    : undefined;
}

function collectErrorChain(error: unknown): unknown[] {
  const chain: unknown[] = [];
  const seen = new Set<unknown>();
  const pending: unknown[] = [error];
  while (pending.length > 0 && chain.length < 16) {
    const current = pending.shift();
    if (current === undefined || current === null) continue;
    if (typeof current === 'object') {
      if (seen.has(current)) continue;
      seen.add(current);
    }
    chain.push(current);
    const record = asRecord(current);
    if (!record) continue;
    if (record.lastError !== undefined) pending.push(record.lastError);
    if (record.cause !== undefined) pending.push(record.cause);
    if (Array.isArray(record.errors)) {
      for (const nested of record.errors) pending.push(nested);
    }
  }
  return chain;
}

function readStatusCode(chain: unknown[]): number | undefined {
  for (const entry of chain) {
    const record = asRecord(entry);
    if (!record) continue;
    for (const key of ['statusCode', 'status', 'status_code']) {
      const value = record[key];
      if (typeof value === 'number' && Number.isFinite(value) && value >= 100 && value <= 599) {
        return value;
      }
    }
  }
  return undefined;
}

function readHeader(headers: unknown, name: string): string | undefined {
  if (!headers) return undefined;
  const withGet = headers as { get?: (key: string) => unknown };
  if (typeof withGet.get === 'function') {
    try {
      const value = withGet.get(name);
      if (value !== null && value !== undefined) return String(value);
    } catch {
      // Fall through to plain object inspection.
    }
  }
  if (Array.isArray(headers)) {
    for (const entry of headers) {
      if (Array.isArray(entry) && String(entry[0]).toLowerCase() === name) return String(entry[1]);
    }
    return undefined;
  }
  const record = asRecord(headers);
  if (!record) return undefined;
  for (const [key, value] of Object.entries(record)) {
    if (key.toLowerCase() === name && value !== undefined && value !== null) return String(value);
  }
  return undefined;
}

/** Parse Retry-After (delta seconds or HTTP date) into milliseconds. */
export function parseRetryAfterMs(value: unknown, nowMs = Date.now()): number | undefined {
  if (typeof value === 'number') {
    return Number.isFinite(value) && value >= 0 ? Math.round(value) : undefined;
  }
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  const seconds = Number(trimmed);
  if (Number.isFinite(seconds)) {
    return seconds >= 0 ? Math.round(seconds * 1000) : undefined;
  }
  const timestamp = Date.parse(trimmed);
  if (!Number.isNaN(timestamp)) return Math.max(0, timestamp - nowMs);
  return undefined;
}

/** Read Retry-After headers (and explicit retryAfterMs fields) from an error chain. */
export function readRetryAfterMs(error: unknown, nowMs = Date.now()): number | undefined {
  for (const entry of collectErrorChain(error)) {
    const record = asRecord(entry);
    if (!record) continue;
    if (
      typeof record.retryAfterMs === 'number' &&
      Number.isFinite(record.retryAfterMs) &&
      record.retryAfterMs >= 0
    ) {
      return Math.round(record.retryAfterMs);
    }
    const headers = record.responseHeaders ?? record.headers;
    if (!headers) continue;
    const retryAfterMsHeader = readHeader(headers, 'retry-after-ms');
    if (retryAfterMsHeader !== undefined) {
      const parsed = Number(retryAfterMsHeader.trim());
      if (Number.isFinite(parsed) && parsed >= 0) return Math.round(parsed);
    }
    const retryAfter = parseRetryAfterMs(readHeader(headers, 'retry-after'), nowMs);
    if (retryAfter !== undefined) return retryAfter;
  }
  return undefined;
}

const QUOTA_CODES = new Set([
  'insufficient_quota',
  'credit_balance_exhausted',
  'organization_usage_limit_exceeded',
  'organization_spend_limit_exceeded',
  'project_spend_limit_exceeded',
]);

const QUOTA_MESSAGE_RE =
  /insufficient[_\s-]?quota|credit[_\s-]?balance[_\s-]?exhausted|exceeded your current quota|out of (?:credits|quota)|usage limit (?:has been )?reached/i;

const CONTEXT_OVERFLOW_RE =
  /context[_\s-]?(?:length|window)|maximum context length|prompt is too long|input is too long|too many tokens|exceeds? the (?:model'?s )?(?:maximum )?context|token limit exceeded/i;

const CONTENT_FILTER_RE =
  /content[_\s-]?filter|content[_\s-]?policy|safety[_\s-]?filter|response (?:was )?blocked|blocked by (?:content|safety)|finish(?:ed)? with content-filter/i;

const NETWORK_MESSAGE_RE =
  /cannot connect to api|failed to connect|fetch failed|econn(?:reset|refused|aborted)|enotfound|eai_again|etimedout|epipe|und_err|socket hang up|connection (?:error|reset|refused|closed|aborted)|network (?:error|is unreachable|unreachable)|timed? ?out/i;

const STREAM_INTERRUPTION_RE =
  /llm stream (?:ended without a terminal event|finished with (?:error|other)|reported tool-calls without)/i;
const PREMATURE_END_RE =
  /stream (?:ended|closed|terminated) (?:without|unexpectedly)|ended without a terminal event|premature (?:stream )?(?:end|close)/i;

function isQuotaRefusal(chain: unknown[], message: string): boolean {
  if (QUOTA_MESSAGE_RE.test(message)) return true;
  for (const entry of chain) {
    if (entry instanceof Error && entry.name === 'ProviderQuotaExhaustedError') return true;
    const record = asRecord(entry);
    if (!record) continue;
    for (const key of ['code', 'type']) {
      const value = record[key];
      if (typeof value === 'string' && QUOTA_CODES.has(value.toLowerCase())) return true;
    }
    for (const key of ['data', 'error', 'responseBody']) {
      const value = record[key];
      if (typeof value === 'string') {
        try {
          const parsed = JSON.parse(value) as Record<string, unknown>;
          const nested = asRecord(parsed.error) ?? parsed;
          if (
            nested &&
            ((typeof nested.code === 'string' && QUOTA_CODES.has(nested.code.toLowerCase())) ||
              (typeof nested.type === 'string' && QUOTA_CODES.has(nested.type.toLowerCase())))
          ) {
            return true;
          }
        } catch {
          // Not JSON.
        }
      } else {
        const nested = asRecord(asRecord(value)?.error) ?? asRecord(value);
        if (
          nested &&
          ((typeof nested.code === 'string' && QUOTA_CODES.has(nested.code.toLowerCase())) ||
            (typeof nested.type === 'string' && QUOTA_CODES.has(nested.type.toLowerCase())))
        ) {
          return true;
        }
      }
    }
  }
  return false;
}

function readSdkRetryable(chain: unknown[]): boolean | undefined {
  for (const entry of chain) {
    const record = asRecord(entry);
    if (record && typeof record.isRetryable === 'boolean') return record.isRetryable;
  }
  return undefined;
}

/** Whether any wrapped error is the AI SDK's exhausted-retry error. */
function isTransportRetryExhausted(chain: unknown[], error: unknown): boolean {
  if (error instanceof RetryError || RetryError.isInstance(error)) return true;
  return chain.some((entry) => {
    if (entry instanceof RetryError || RetryError.isInstance(entry)) return true;
    const record = asRecord(entry);
    return (
      record !== undefined &&
      (record.reason === 'maxRetriesExceeded' || record.reason === 'errorNotRetryable') &&
      Array.isArray(record.errors)
    );
  });
}

export function classifyModelFailure(input: ModelFailureInput): ModelFailureVerdict {
  const nowMs = input.nowMs ?? Date.now();
  const chain = input.error !== undefined ? collectErrorChain(input.error) : [];
  const message = (
    input.errorMessage ??
    (input.error instanceof Error
      ? input.error.message
      : typeof input.error === 'string'
        ? input.error
        : '')
  ).trim();

  const verdict = (
    kind: ModelFailureKind,
    retryable: boolean,
    extra: Partial<ModelFailureVerdict> = {},
  ): ModelFailureVerdict => ({
    kind,
    retryable,
    message,
    ...(input.error !== undefined ? { retryAfterMs: readRetryAfterMs(input.error, nowMs) } : {}),
    ...extra,
  });

  if (input.aborted) return verdict('aborted', false);

  const idleFailure =
    modelRequestFailureCode(message) === MODEL_REQUEST_IDLE_TIMEOUT ||
    message.includes(`[${MODEL_REQUEST_IDLE_TIMEOUT}]`);
  if (idleFailure) return verdict('idle_timeout', true);

  if (input.emptyReply) return verdict('empty_reply', true);

  const statusCode = readStatusCode(chain);
  const sdkRetryable = readSdkRetryable(chain);
  const exhausted = isTransportRetryExhausted(chain, input.error);
  const base = (kind: ModelFailureKind, retryable: boolean) =>
    verdict(kind, retryable, {
      ...(statusCode !== undefined ? { statusCode } : {}),
      ...(exhausted ? { transportRetriesExhausted: true } : {}),
    });

  if (isQuotaRefusal(chain, message)) return base('quota_exhausted', false);

  if (CONTENT_FILTER_RE.test(message)) return base('content_filter', false);
  if (CONTEXT_OVERFLOW_RE.test(message) || statusCode === 413) {
    return base('context_overflow', false);
  }

  if (statusCode === 401 || statusCode === 403) return base('auth', false);
  if (statusCode === 429) return base('rate_limited', true);
  if (statusCode === 529 || (statusCode === 503 && /overload/i.test(message))) {
    return base('overloaded', true);
  }
  if (
    statusCode !== undefined &&
    (statusCode === 408 || statusCode === 409 || statusCode === 425 || statusCode >= 500)
  ) {
    return base('server_error', true);
  }
  if (statusCode !== undefined && statusCode >= 400) return base('bad_request', false);

  if (NETWORK_MESSAGE_RE.test(message)) return base('network', true);
  if (STREAM_INTERRUPTION_RE.test(message) || PREMATURE_END_RE.test(message)) {
    return base('stream_interrupted', true);
  }
  if (sdkRetryable === true) return base('transient', true);
  if (sdkRetryable === false) return base('unknown', false);

  return base('unknown', false);
}

/**
 * Retry delay for one recovery attempt: equal-jitter exponential backoff,
 * raised to a server-provided Retry-After when one exists.
 */
export function computeRetryDelayMs(options: {
  retryNumber: number;
  policy: RetryPolicy;
  retryAfterMs?: number;
  random?: () => number;
}): number {
  const { retryNumber, policy, retryAfterMs } = options;
  const random = options.random ?? Math.random;
  const exponent = Math.min(30, Math.max(0, retryNumber - 1));
  const ceiling = Math.min(policy.maxDelayMs, policy.baseDelayMs * 2 ** exponent);
  const jitter = Math.min(1, Math.max(0, random()));
  let delay = Math.round(ceiling / 2 + jitter * (ceiling / 2));
  if (retryAfterMs !== undefined && Number.isFinite(retryAfterMs) && retryAfterMs >= 0) {
    delay = Math.max(delay, Math.round(retryAfterMs));
  }
  return Math.max(0, delay);
}

const failureCauses = new WeakMap<object, unknown>();

/** Attach the raw provider error to the pi error message that surfaces it. */
export function attachModelFailureCause(message: object, cause: unknown): void {
  if (cause !== undefined) failureCauses.set(message, cause);
}

export function readModelFailureCause(message: unknown): unknown {
  return message !== null && typeof message === 'object'
    ? failureCauses.get(message as object)
    : undefined;
}
