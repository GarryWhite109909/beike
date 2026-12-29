import { describe, expect, it } from 'vitest';
import { DEFAULT_MODEL_RETRY_POLICY } from '@/lib/agent/runtime/model-failure';
import { modelRetryPolicyFromEnv } from '@/lib/server/agent-runtime/model-retry-config';

describe('modelRetryPolicyFromEnv', () => {
  it('uses defaults for missing or malformed values', () => {
    expect(modelRetryPolicyFromEnv({} as NodeJS.ProcessEnv)).toEqual(DEFAULT_MODEL_RETRY_POLICY);
    expect(
      modelRetryPolicyFromEnv({
        OPENMAIC_AGENT_MODEL_RETRY_MAX: 'oops',
        OPENMAIC_AGENT_MODEL_RETRY_BASE_DELAY_MS: '-5',
      } as NodeJS.ProcessEnv),
    ).toEqual(DEFAULT_MODEL_RETRY_POLICY);
  });

  it('reads explicit values and clamps them through the shared policy', () => {
    const policy = modelRetryPolicyFromEnv({
      OPENMAIC_AGENT_MODEL_RETRY_MAX: '3',
      OPENMAIC_AGENT_MODEL_TRANSPORT_RETRIES: '0',
      OPENMAIC_AGENT_MODEL_RETRY_BASE_DELAY_MS: '500',
      OPENMAIC_AGENT_MODEL_RETRY_MAX_DELAY_MS: '1000',
      OPENMAIC_AGENT_MODEL_RETRY_MAX_ELAPSED_MS: '30000',
      OPENMAIC_AGENT_MODEL_EMPTY_REPLY_RETRIES: '0',
      OPENMAIC_AGENT_MODEL_LENGTH_CONTINUATIONS: '4',
    } as NodeJS.ProcessEnv);
    expect(policy).toMatchObject({
      maxRetries: 3,
      transportRetries: 0,
      baseDelayMs: 500,
      maxDelayMs: 1000,
      maxRetryElapsedMs: 30000,
      emptyReplyRetries: 0,
      lengthContinuations: 4,
    });
  });
});
