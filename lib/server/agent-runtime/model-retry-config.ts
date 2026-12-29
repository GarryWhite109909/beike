import {
  DEFAULT_MODEL_RETRY_POLICY,
  resolveModelRetryPolicy,
  type RetryPolicy,
} from '@/lib/agent/runtime/model-failure';

function nonNegativeIntFromEnv(env: NodeJS.ProcessEnv, name: string, fallback: number): number {
  const raw = env[name]?.trim();
  if (!raw || !/^\d+$/.test(raw)) return fallback;
  const value = Number(raw);
  return Number.isSafeInteger(value) ? value : fallback;
}

/**
 * Runtime model-call resilience policy. Recovery retries (idle timeout,
 * premature stream end, pre-content error, empty reply) share one budget per
 * run; transport retries stay on the AI SDK per request.
 */
export function modelRetryPolicyFromEnv(env: NodeJS.ProcessEnv = process.env): RetryPolicy {
  return resolveModelRetryPolicy({
    maxRetries: nonNegativeIntFromEnv(
      env,
      'OPENMAIC_AGENT_MODEL_RETRY_MAX',
      DEFAULT_MODEL_RETRY_POLICY.maxRetries,
    ),
    transportRetries: nonNegativeIntFromEnv(
      env,
      'OPENMAIC_AGENT_MODEL_TRANSPORT_RETRIES',
      DEFAULT_MODEL_RETRY_POLICY.transportRetries,
    ),
    baseDelayMs: nonNegativeIntFromEnv(
      env,
      'OPENMAIC_AGENT_MODEL_RETRY_BASE_DELAY_MS',
      DEFAULT_MODEL_RETRY_POLICY.baseDelayMs,
    ),
    maxDelayMs: nonNegativeIntFromEnv(
      env,
      'OPENMAIC_AGENT_MODEL_RETRY_MAX_DELAY_MS',
      DEFAULT_MODEL_RETRY_POLICY.maxDelayMs,
    ),
    maxRetryElapsedMs: nonNegativeIntFromEnv(
      env,
      'OPENMAIC_AGENT_MODEL_RETRY_MAX_ELAPSED_MS',
      DEFAULT_MODEL_RETRY_POLICY.maxRetryElapsedMs,
    ),
    emptyReplyRetries: nonNegativeIntFromEnv(
      env,
      'OPENMAIC_AGENT_MODEL_EMPTY_REPLY_RETRIES',
      DEFAULT_MODEL_RETRY_POLICY.emptyReplyRetries,
    ),
    lengthContinuations: nonNegativeIntFromEnv(
      env,
      'OPENMAIC_AGENT_MODEL_LENGTH_CONTINUATIONS',
      DEFAULT_MODEL_RETRY_POLICY.lengthContinuations,
    ),
  });
}
