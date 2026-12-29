import { describe, expect, it } from 'vitest';

import {
  hasPendingPermissionRequest,
  pendingPermissionRequests,
  resolvePermissionDecision,
  waitForPermissionDecision,
} from '@/lib/server/agent-runtime/permission-requests';
import type { ToolPermissionRequest } from '@/lib/agent/runtime/tool-contract';

function request(requestId: string): ToolPermissionRequest {
  return {
    requestId,
    toolCallId: requestId,
    toolName: 'local_terminal',
    input: { command: 'echo ok' },
    contract: {
      inputSchema: { type: 'object' },
      outputSchema: { type: 'object' },
      readOnly: false,
      destructive: false,
      sideEffectScope: 'system',
      permission: {
        reason: 'run a process',
        riskLevel: 'high',
        needsApproval: true,
      },
      timeoutMs: null,
      cancellation: 'supported',
      resultBudget: {
        maxInlineBytes: 100,
        maxModelBytes: 100,
        strategy: 'inline',
      },
      trace: {
        required: true,
        recordInput: 'summary',
        recordOutput: 'summary',
      },
    },
  };
}

describe('permission request bridge', () => {
  it('waits for and resolves the exact session request', async () => {
    const pending = waitForPermissionDecision('session-a', request('request-a'));
    expect(hasPendingPermissionRequest('session-a', 'request-a')).toBe(true);
    expect(pendingPermissionRequests('session-a')).toHaveLength(1);

    expect(
      resolvePermissionDecision('session-a', 'request-a', {
        decision: 'allow',
        reason: 'approved for this run',
      }),
    ).toBe(true);
    await expect(pending).resolves.toEqual({
      decision: 'allow',
      reason: 'approved for this run',
    });
    expect(hasPendingPermissionRequest('session-a', 'request-a')).toBe(false);
  });

  it('does not let another session resolve a request', () => {
    const pending = waitForPermissionDecision('session-b', request('request-b'));
    expect(resolvePermissionDecision('session-c', 'request-b', { decision: 'allow' })).toBe(false);
    expect(hasPendingPermissionRequest('session-b', 'request-b')).toBe(true);
    resolvePermissionDecision('session-b', 'request-b', { decision: 'deny' });
    return expect(pending).resolves.toMatchObject({ decision: 'deny' });
  });

  it('rejects and removes an aborted request', async () => {
    const controller = new AbortController();
    const pending = waitForPermissionDecision('session-d', request('request-d'), controller.signal);
    controller.abort(new Error('runner stopped'));
    await expect(pending).rejects.toThrow('runner stopped');
    expect(hasPendingPermissionRequest('session-d', 'request-d')).toBe(false);
  });

  it('observes a durable decision when the control route runs elsewhere', async () => {
    const durable: { value?: { decision: 'allow' | 'deny' } } = {};
    const pending = waitForPermissionDecision(
      'session-e',
      request('request-e'),
      undefined,
      2_000,
      async () => durable.value,
    );
    durable.value = { decision: 'allow' };
    await expect(pending).resolves.toMatchObject({ decision: 'allow' });
    expect(hasPendingPermissionRequest('session-e', 'request-e')).toBe(false);
  });
});
