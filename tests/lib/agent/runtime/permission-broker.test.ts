import { describe, expect, it, vi } from 'vitest';
import type { AgentTool } from '@earendil-works/pi-agent-core';
import { Type } from 'typebox';
import {
  createAllowAllPermissionBroker,
  createDenyPermissionBroker,
  createPermissionBroker,
  createSessionPermissionGrants,
  type PermissionDecisionRecord,
} from '@/lib/agent/runtime/permission-broker';
import { EXECUTION_PROFILES, type ExecutionProfile } from '@/lib/agent/runtime/execution-profile';
import {
  normalizeToolContract,
  type ToolContract,
  type ToolPermissionRequest,
} from '@/lib/agent/runtime/tool-contract';

function contractFor(name: string, overrides: Record<string, unknown> = {}): ToolContract {
  const tool = {
    name,
    label: name,
    description: name,
    parameters: Type.Object({}),
    execute: async () => ({ content: [], details: {} }),
    contract: overrides,
  } as unknown as AgentTool;
  return normalizeToolContract(tool).contract;
}

function request(name: string, overrides: Record<string, unknown> = {}): ToolPermissionRequest {
  return {
    requestId: 'req-' + name,
    toolCallId: 'call-' + name,
    toolName: name,
    input: {},
    contract: contractFor(name, overrides),
  };
}

describe('permission broker profiles', () => {
  it('denies non-read-only tools in a read-only profile and allows read-only ones', async () => {
    const broker = createPermissionBroker({ profile: EXECUTION_PROFILES.review });
    const write = await broker.request(request('fs_write'));
    expect(write.decision).toBe('deny');
    expect(write.reason).toMatch(/read-only/);
    const read = await broker.request(
      request('fs_read', {
        readOnly: true,
        sideEffectScope: 'none',
        permission: { reason: 'read', riskLevel: 'low', needsApproval: false },
      }),
    );
    expect(read.decision).toBe('allow');
  });

  it('denies host system tools when the profile disallows local process execution', async () => {
    const broker = createPermissionBroker({ profile: EXECUTION_PROFILES.teaching });
    const denied = await broker.request(
      request('local_terminal', {
        readOnly: false,
        sideEffectScope: 'system',
        permission: {
          reason: 'run',
          riskLevel: 'high',
          needsApproval: true,
          confirmationHandledByTool: true,
        },
      }),
    );
    expect(denied.decision).toBe('deny');
    expect(denied.reason).toMatch(/local process/);

    const sandbox = await broker.request(
      request('sandbox_run', {
        readOnly: false,
        sideEffectScope: 'sandbox',
        permission: { reason: 'sandbox', riskLevel: 'medium', needsApproval: false },
      }),
    );
    expect(sandbox.decision).toBe('allow');
  });

  it('enforces network policy in strict mode while allowing read-only fetches and compatibility mode', async () => {
    const strictProfile: ExecutionProfile = {
      ...EXECUTION_PROFILES['coding-local'],
      allowsNetwork: false,
    };
    const writeNetwork = request('mcp_call', {
      readOnly: false,
      sideEffectScope: 'network',
      permission: { reason: 'call', riskLevel: 'high', needsApproval: false },
    });
    const strict = createPermissionBroker({ profile: strictProfile });
    const denied = await strict.request(writeNetwork);
    expect(denied.decision).toBe('deny');
    expect(denied.reason).toMatch(/network/);

    const compatible = createPermissionBroker({
      profile: strictProfile,
      compatibilityMode: true,
    });
    expect((await compatible.request(writeNetwork)).decision).toBe('allow');

    const readOnlyNetwork = request('web_search', {
      readOnly: true,
      sideEffectScope: 'network',
      permission: { reason: 'search', riskLevel: 'low', needsApproval: false },
    });
    expect((await strict.request(readOnlyNetwork)).decision).toBe('allow');
  });

  it('lets explicit profile-relevant overrides win when profile is omitted', async () => {
    const broker = createPermissionBroker();
    const result = await broker.request(
      request('memory_write', {
        readOnly: false,
        sideEffectScope: 'session',
        permission: { reason: 'save', riskLevel: 'medium', needsApproval: false },
      }),
    );
    expect(result.decision).toBe('allow');
  });
});

describe('permission broker rules and approvals', () => {
  it('applies deny before ask before allow and supports glob, regex, scope and risk filters', async () => {
    const records: PermissionDecisionRecord[] = [];
    const broker = createPermissionBroker({
      profile: EXECUTION_PROFILES.teaching,
      rules: [
        { id: 'allow-writes', tool: 'fs_*', decision: 'allow' },
        { id: 'ask-edit', tool: /^fs_edit$/, decision: 'ask', reason: 'confirm edit' },
        { id: 'deny-write', tool: 'fs_write', decision: 'deny', reason: 'writes are blocked' },
        { id: 'allow-network', scopes: ['network'], minRisk: 'high', decision: 'allow' },
      ],
      onDecision: (record) => records.push(record),
    });
    const write = await broker.request(request('fs_write'));
    expect(write).toMatchObject({ decision: 'deny', reason: 'writes are blocked' });
    expect(records.at(-1)).toMatchObject({ source: 'rule', ruleId: 'deny-write' });

    const edit = await broker.request(
      request('fs_edit', {
        readOnly: false,
        sideEffectScope: 'workspace',
        permission: { reason: 'edit', riskLevel: 'medium', needsApproval: false },
      }),
    );
    expect(edit.decision).toBe('deny');
    expect(records.at(-1)).toMatchObject({ source: 'broker', ruleId: 'ask-edit' });

    const allowed = await broker.request(
      request('fs_delete', {
        readOnly: false,
        sideEffectScope: 'workspace',
        permission: { reason: 'delete', riskLevel: 'high', needsApproval: false },
      }),
    );
    expect(allowed.decision).toBe('allow');
    expect(records.at(-1)).toMatchObject({ source: 'rule', ruleId: 'allow-writes' });

    const networkHigh = await broker.request(
      request('publish_file', {
        readOnly: false,
        sideEffectScope: 'network',
        permission: { reason: 'publish', riskLevel: 'high', needsApproval: false },
      }),
    );
    expect(networkHigh.decision).toBe('allow');
    expect(records.at(-1)).toMatchObject({ ruleId: 'allow-network', sideEffectScope: 'network' });
  });

  it('requires confirmation for approval-required tools unless a grant, tool adapter or handler allows them', async () => {
    const approvalRequest = request('danger_tool', {
      readOnly: false,
      sideEffectScope: 'system',
      permission: {
        reason: 'danger',
        riskLevel: 'high',
        needsApproval: true,
        confirmationHandledByTool: true,
      },
    });
    const profile: ExecutionProfile = EXECUTION_PROFILES['coding-local'];
    const strict = createPermissionBroker({ profile });
    expect((await strict.request(approvalRequest)).decision).toBe('deny');

    const compat = createPermissionBroker({ profile, compatibilityMode: true });
    expect(await compat.request(approvalRequest)).toMatchObject({
      decision: 'allow',
      reason: 'confirmation handled by tool adapter',
    });

    const grants = createSessionPermissionGrants();
    const grantBroker = createPermissionBroker({ profile, grants });
    expect((await grantBroker.request(approvalRequest)).decision).toBe('deny');
    grants.grant('danger_tool');
    expect(await grantBroker.request(approvalRequest)).toMatchObject({
      decision: 'allow',
      reason: 'Allowed by session grant for danger_tool.',
    });
    grants.revoke('danger_tool');
    expect(grants.list()).toEqual([]);
  });

  it('delegates ask decisions to the request handler and treats missing or failed confirmations as deny', async () => {
    const approvalRequest = request('ask_tool', {
      readOnly: false,
      sideEffectScope: 'workspace',
      permission: { reason: 'needs confirmation', riskLevel: 'medium', needsApproval: true },
    });
    const allowHandler = vi.fn(async () => ({ decision: 'allow' as const, reason: 'approved' }));
    const allowed = await createPermissionBroker({
      profile: EXECUTION_PROFILES.teaching,
      onRequest: allowHandler,
    }).request(approvalRequest);
    expect(allowed).toEqual({ decision: 'allow', reason: 'approved' });
    expect(allowHandler).toHaveBeenCalledTimes(1);

    const denied = await createPermissionBroker({
      profile: EXECUTION_PROFILES.teaching,
      onRequest: async () => ({ decision: 'deny' as const, reason: 'user said no' }),
    }).request(approvalRequest);
    expect(denied).toEqual({ decision: 'deny', reason: 'user said no' });

    const unresolvedAsk = await createPermissionBroker({
      profile: EXECUTION_PROFILES.teaching,
      onRequest: async () => ({ decision: 'ask' as const }),
    }).request(approvalRequest);
    expect(unresolvedAsk.decision).toBe('deny');

    const throwing = await createPermissionBroker({
      profile: EXECUTION_PROFILES.teaching,
      onRequest: async () => {
        throw new Error('dialog crashed');
      },
    }).request(approvalRequest);
    expect(throwing).toMatchObject({ decision: 'deny', reason: 'dialog crashed' });

    const noHandler = await createPermissionBroker({
      profile: EXECUTION_PROFILES.teaching,
    }).request(approvalRequest);
    expect(noHandler.decision).toBe('deny');
    expect(noHandler.reason).toMatch(/Permission was not granted/);
  });

  it('provides allow-all and deny-all brokers and swallows audit hook failures', async () => {
    const approvalRequest = request('local_terminal', {
      readOnly: false,
      sideEffectScope: 'system',
      permission: { reason: 'run', riskLevel: 'high', needsApproval: true },
    });
    expect((await createAllowAllPermissionBroker().request(approvalRequest)).decision).toBe(
      'allow',
    );
    expect((await createDenyPermissionBroker().request(approvalRequest)).decision).toBe('deny');

    const noisy = createPermissionBroker({
      profile: EXECUTION_PROFILES.teaching,
      onDecision: () => {
        throw new Error('audit sink unavailable');
      },
    });
    expect(
      (await noisy.request(request('fs_read', { readOnly: true, sideEffectScope: 'none' })))
        .decision,
    ).toBe('allow');
  });

  it('allows local browser verification while denying external browser URLs', async () => {
    const contract = contractFor('browser', {
      readOnly: false,
      sideEffectScope: 'network',
      permission: { reason: 'inspect page', riskLevel: 'medium', needsApproval: false },
    });
    const broker = createPermissionBroker({ profile: EXECUTION_PROFILES['coding-local'] });
    expect(
      (await broker.request({ ...request('browser'), input: { html: '<html></html>' }, contract }))
        .decision,
    ).toBe('allow');
    expect(
      (await broker.request({ ...request('browser'), input: { file: 'draft.html' }, contract }))
        .decision,
    ).toBe('allow');
    expect(
      (await broker.request({
        ...request('browser'),
        input: { url: 'http://127.0.0.1:3000' },
        contract,
      })).decision,
    ).toBe('allow');
    expect(
      (await broker.request({
        ...request('browser'),
        input: { url: 'https://example.com' },
        contract,
      })).decision,
    ).toBe('deny');
  });
});
