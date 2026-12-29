import { evaluateProfileConstraint, type ExecutionProfile } from './execution-profile';
import {
  type ToolPermissionBroker,
  type ToolPermissionDecision,
  type ToolPermissionRequest,
  type ToolPermissionResult,
  type ToolRiskLevel,
  type ToolSideEffectScope,
} from './tool-contract';

export type PermissionRuleDecision = ToolPermissionDecision;

/** One declarative policy rule. Deny beats ask, and ask beats allow. */
export interface PermissionRule {
  id: string;
  /** Exact tool name, glob with '*' / '?', or a RegExp matched against the name. */
  tool?: string | RegExp;
  scopes?: readonly ToolSideEffectScope[];
  minRisk?: ToolRiskLevel;
  decision: PermissionRuleDecision;
  reason?: string;
}

export interface PermissionDecisionRecord {
  requestId: string;
  toolCallId: string;
  toolName: string;
  profileId?: string;
  /** Final decision returned by the broker. */
  decision: Exclude<ToolPermissionDecision, 'ask'>;
  source: 'profile' | 'rule' | 'grant' | 'contract' | 'broker' | 'tool-adapter';
  reason?: string;
  ruleId?: string;
  riskLevel: ToolRiskLevel;
  sideEffectScope: ToolSideEffectScope;
  readOnly: boolean;
  destructive: boolean;
  timestamp: number;
}

export interface SessionPermissionGrants {
  grant(toolName: string): void;
  revoke(toolName: string): void;
  has(toolName: string): boolean;
  clear(): void;
  list(): string[];
}

export function createSessionPermissionGrants(
  initial: Iterable<string> = [],
): SessionPermissionGrants {
  const granted = new Set<string>();
  for (const name of initial) if (name) granted.add(name);
  return {
    grant(toolName) {
      if (toolName) granted.add(toolName);
    },
    revoke(toolName) {
      granted.delete(toolName);
    },
    has(toolName) {
      return granted.has(toolName);
    },
    clear() {
      granted.clear();
    },
    list() {
      return [...granted].sort();
    },
  };
}

export interface PermissionBrokerOptions {
  /** Execution profile applied before any rule or approval. */
  profile?: ExecutionProfile;
  rules?: readonly PermissionRule[];
  /** Session-scoped approvals that satisfy an approval-required contract. */
  grants?: SessionPermissionGrants;
  /** Called for a decision that needs user confirmation. Returning nothing denies it. */
  onRequest?: (
    request: ToolPermissionRequest,
    signal?: AbortSignal,
  ) => ToolPermissionResult | Promise<ToolPermissionResult | undefined> | undefined;
  /**
   * Compatibility mode keeps existing tool-owned confirmation flows intact and
   * leaves capability-gated network tools to their capability boundary. It is
   * the bridge mode used by the production runner until a UI approval surface
   * answers onRequest.
   */
  compatibilityMode?: boolean;
  /** Deny every call. */
  denyAll?: boolean;
  /** Allow every call after the profile check. Intended for tests and trusted fixtures. */
  allowAll?: boolean;
  /** Audit hook called once per decision; exceptions are swallowed. */
  onDecision?: (record: PermissionDecisionRecord) => void;
  /** Override the network gate (defaults to !compatibilityMode). */
  enforceNetwork?: boolean;
}

const RISK_RANK: Record<ToolRiskLevel, number> = { low: 0, medium: 1, high: 2 };
const DECISION_RANK: Record<ToolPermissionDecision, number> = { deny: 0, ask: 1, allow: 2 };

const GLOB_BACKSLASH = String.fromCharCode(92);
const GLOB_SPECIAL = '.+^' + String.fromCharCode(36) + '{}()|[]';
function globToRegExp(glob: string): RegExp {
  let out = '^';
  for (const ch of glob) {
    if (ch === '*') out += '.*';
    else if (ch === '?') out += '.';
    else if (ch === GLOB_BACKSLASH || GLOB_SPECIAL.includes(ch)) out += GLOB_BACKSLASH + ch;
    else out += ch;
  }
  return new RegExp(out + '$');
}

function matchesRule(rule: PermissionRule, request: ToolPermissionRequest): boolean {
  if (rule.tool !== undefined) {
    if (rule.tool instanceof RegExp) {
      if (!rule.tool.test(request.toolName)) return false;
    } else if (!globToRegExp(rule.tool).test(request.toolName)) {
      return false;
    }
  }
  if (
    rule.scopes &&
    rule.scopes.length > 0 &&
    !rule.scopes.includes(request.contract.sideEffectScope)
  ) {
    return false;
  }
  if (rule.minRisk && RISK_RANK[request.contract.permission.riskLevel] < RISK_RANK[rule.minRisk]) {
    return false;
  }
  return true;
}

export function createPermissionBroker(
  options: PermissionBrokerOptions = {},
): ToolPermissionBroker {
  const enforceNetwork = options.enforceNetwork ?? options.compatibilityMode !== true;
  const rules = options.rules ?? [];

  function audit(
    request: ToolPermissionRequest,
    decision: Exclude<ToolPermissionDecision, 'ask'>,
    source: PermissionDecisionRecord['source'],
    reason?: string,
    ruleId?: string,
  ): ToolPermissionResult {
    if (options.onDecision) {
      const record: PermissionDecisionRecord = {
        requestId: request.requestId,
        toolCallId: request.toolCallId,
        toolName: request.toolName,
        ...(options.profile ? { profileId: options.profile.id } : {}),
        decision,
        source,
        ...(reason ? { reason } : {}),
        ...(ruleId ? { ruleId } : {}),
        riskLevel: request.contract.permission.riskLevel,
        sideEffectScope: request.contract.sideEffectScope,
        readOnly: request.contract.readOnly,
        destructive: request.contract.destructive,
        timestamp: Date.now(),
      };
      try {
        options.onDecision(record);
      } catch {
        // Audit cannot change an execution decision.
      }
    }
    return { decision, ...(reason ? { reason } : {}) };
  }

  async function confirm(
    request: ToolPermissionRequest,
    signal: AbortSignal | undefined,
    ruleId?: string,
    ruleReason?: string,
  ): Promise<ToolPermissionResult> {
    signal?.throwIfAborted();
    if (options.grants?.has(request.toolName)) {
      return audit(request, 'allow', 'grant', `Allowed by session grant for ${request.toolName}.`);
    }
    if (options.compatibilityMode && request.contract.permission.confirmationHandledByTool) {
      return audit(
        request,
        'allow',
        'tool-adapter',
        'confirmation handled by tool adapter',
        ruleId,
      );
    }
    if (options.onRequest) {
      let result: ToolPermissionResult | undefined;
      try {
        result = await options.onRequest(request, signal);
      } catch (error) {
        signal?.throwIfAborted();
        const reason = error instanceof Error ? error.message : String(error);
        return audit(request, 'deny', 'broker', reason, ruleId);
      }
      signal?.throwIfAborted();
      if (result?.decision === 'allow') {
        return audit(request, 'allow', 'broker', result.reason, ruleId);
      }
      const reason =
        result?.reason ??
        ruleReason ??
        `Permission was not granted for ${request.toolName}. ${request.contract.permission.reason}.`;
      return audit(request, 'deny', 'broker', reason, ruleId);
    }
    const reason =
      ruleReason ??
      `Permission was not granted for ${request.toolName}. ${request.contract.permission.reason}.`;
    return audit(request, 'deny', 'broker', reason, ruleId);
  }

  return {
    async request(request, signal) {
      signal?.throwIfAborted();
      if (options.denyAll) {
        return audit(request, 'deny', 'broker', 'Tool execution is disabled by policy.');
      }
      if (options.allowAll) {
        return audit(request, 'allow', 'broker', 'Allowed by permissive broker.');
      }
      const constraint = evaluateProfileConstraint(options.profile, request.contract, {
        toolName: request.toolName,
        enforceNetwork,
        input: request.input,
      });
      if (!constraint.allowed) {
        return audit(request, 'deny', 'profile', constraint.reason);
      }
      const matched = rules
        .filter((rule) => matchesRule(rule, request))
        .sort((a, b) => DECISION_RANK[a.decision] - DECISION_RANK[b.decision]);
      const top = matched[0];
      if (top) {
        if (top.decision === 'deny') {
          return audit(
            request,
            'deny',
            'rule',
            top.reason ?? `Denied by permission rule ${top.id}.`,
            top.id,
          );
        }
        if (top.decision === 'allow') {
          return audit(
            request,
            'allow',
            'rule',
            top.reason ?? `Allowed by permission rule ${top.id}.`,
            top.id,
          );
        }
        return confirm(
          request,
          signal,
          top.id,
          top.reason ?? `Permission rule ${top.id} requires confirmation for ${request.toolName}.`,
        );
      }
      if (!request.contract.permission.needsApproval) {
        return audit(request, 'allow', 'contract', request.contract.permission.reason);
      }
      if (options.compatibilityMode && request.contract.permission.confirmationHandledByTool) {
        return audit(request, 'allow', 'tool-adapter', 'confirmation handled by tool adapter');
      }
      return confirm(request, signal);
    },
  };
}

export function createAllowAllPermissionBroker(): ToolPermissionBroker {
  return createPermissionBroker({ allowAll: true });
}

export function createDenyPermissionBroker(): ToolPermissionBroker {
  return createPermissionBroker({ denyAll: true });
}
