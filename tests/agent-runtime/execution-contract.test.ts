import {
  normalizeLocalExecutionResult,
  normalizeSandboxExecutionResult,
} from '@/lib/server/agent-runtime/execution-contract';
import {
  ExecutorRegistry,
  type Executor,
} from '@/lib/server/agent-runtime/executor-registry';
import { describe, expect, it } from 'vitest';

describe('execution contract', () => {
  it('normalizes local success, failure and timeout into stable statuses', () => {
    expect(
      normalizeLocalExecutionResult(
        {
          exitCode: 0,
          stdout: 'ok',
          stderr: '',
          timedOut: false,
        },
        { startedAt: Date.now() - 4 },
      ),
    ).toMatchObject({ route: 'local', status: 'exited', exitCode: 0, networkPolicy: 'disabled' });
    expect(
      normalizeLocalExecutionResult({
        exitCode: 2,
        stdout: '',
        stderr: 'bad',
        timedOut: false,
      }),
    ).toMatchObject({ status: 'failed', exitCode: 2 });
    expect(
      normalizeLocalExecutionResult({
        exitCode: null,
        stdout: '',
        stderr: '',
        timedOut: true,
      }),
    ).toMatchObject({ status: 'timed_out', timedOut: true });
  });

  it('normalizes sandbox command states and preserves operation identity', () => {
    expect(
      normalizeSandboxExecutionResult({
        id: 'cmd-1',
        state: 'cancelled',
        stdout: 'partial',
        stderr: '',
        exitCode: null,
      }),
    ).toMatchObject({
      route: 'sandbox',
      operationId: 'cmd-1',
      status: 'cancelled',
      cancellationRequested: true,
      timedOut: false,
    });
  });

  it('does not satisfy restricted networking with an unrestricted executor', () => {
    const executor = (network: 'restricted' | 'enabled'): Executor => ({
      id: network,
      route: 'cloud',
      capabilities: {
        network,
        isolation: 'isolated',
        background: true,
        cancellation: true,
        resourceUsage: true,
      },
      run: async () => {
        throw new Error('not used');
      },
    });
    const registry = new ExecutorRegistry([executor('enabled'), executor('restricted')]);
    expect(registry.select({ networkPolicy: 'restricted' }).id).toBe('restricted');
  });
});
