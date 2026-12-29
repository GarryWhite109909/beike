import { AsyncLocalStorage } from 'node:async_hooks';
import type { AgentTool, AgentToolResult } from '@earendil-works/pi-agent-core';
import type { TSchema } from 'typebox';

/** The boundary shared by the model, permission layer and tool executor. */
export type ToolSideEffectScope =
  | 'none'
  | 'workspace'
  | 'git'
  | 'sandbox'
  | 'network'
  | 'system'
  | 'session'
  | 'userInteraction';

export type ToolRiskLevel = 'low' | 'medium' | 'high';
export type ToolPermissionDecision = 'allow' | 'ask' | 'deny';

export interface ToolResultBudget {
  maxInlineBytes: number;
  maxModelBytes: number;
  strategy: 'inline' | 'truncate' | 'artifact';
  previewBytes?: number;
}

export interface ToolContract {
  inputSchema: TSchema;
  outputSchema: Record<string, unknown>;
  readOnly: boolean;
  destructive: boolean;
  sideEffectScope: ToolSideEffectScope;
  permission: {
    reason: string;
    riskLevel: ToolRiskLevel;
    needsApproval: boolean;
    confirmationHandledByTool?: boolean;
  };
  timeoutMs: number | null;
  cancellation: 'supported' | 'bestEffort' | 'unsupported';
  resultBudget: ToolResultBudget;
  trace: {
    required: true;
    recordInput: 'summary' | 'full' | 'none';
    recordOutput: 'summary' | 'full' | 'none';
  };
}

export interface ContractedAgentTool extends AgentTool {
  contract: ToolContract;
}

export type ToolContractOverrides = Partial<
  Omit<ToolContract, 'permission' | 'resultBudget' | 'trace'>
> & {
  permission?: Partial<ToolContract['permission']>;
  resultBudget?: Partial<ToolResultBudget>;
  trace?: Partial<ToolContract['trace']>;
};

export interface ToolPermissionRequest {
  requestId: string;
  toolCallId: string;
  toolName: string;
  input: unknown;
  contract: ToolContract;
}

export interface ToolPermissionResult {
  decision: ToolPermissionDecision;
  reason?: string;
}

export interface ToolPermissionBroker {
  request(
    request: ToolPermissionRequest,
    signal?: AbortSignal,
  ): ToolPermissionResult | Promise<ToolPermissionResult>;
}

export interface NormalizeToolOptions {
  defaultTimeoutMs?: number | null;
}

const READ_ONLY_NAMES = new Set([
  'fs_list',
  'fs_read',
  'fs_grep',
  'fs_glob',
  'code_symbols',
  'code_definition',
  'code_references',
  'code_diagnostics',
  'code_actions',
  'git_status',
  'git_diff',
  'git_review',
  'workspace_read',
  'inspect_file',
  'verify_artifact',
  'verify_scene',
  'memory_search',
  'memory_read',
  'process_output',
  'process_list',
  'task_output',
  'task_list',
  'runtime_capabilities',
  'list_scenes',
  'list_folder_stages',
  'list_materials',
  'list_material_folders',
  'list_voices',
  'search_material',
  'search_classrooms',
  'search_chats',
  'read',
  'read_material',
  'read_classroom',
  'read_chat',
  'read_skill',
  'read_stage',
  'read_stage_outline',
  'grep_stage',
  'wait_for_materials',
  'web_search',
  'fetch_url',
  'mcp_search',
  'image_search',
  'sandbox_command_status',
  'sandbox_command_output',
  'sandbox_list',
]);

function byteLength(value: unknown): number {
  try {
    return Buffer.byteLength(JSON.stringify(value));
  } catch {
    return 0;
  }
}

/**
 * Truncate a string to at most maxBytes UTF-8 bytes without splitting a code
 * point or a surrogate pair. Buffer slicing can end on a partial sequence, so
 * the decoded replacement characters are dropped before returning.
 */
export function truncateUtf8Bytes(
  text: string,
  maxBytes: number,
): { text: string; truncated: boolean; bytes: number } {
  const total = Buffer.byteLength(text, 'utf8');
  if (maxBytes <= 0) return { text: '', truncated: total > 0, bytes: total };
  if (total <= maxBytes) return { text, truncated: false, bytes: total };
  let out = Buffer.from(text, 'utf8').subarray(0, maxBytes).toString('utf8');
  // A cut multi-byte sequence decodes as U+FFFD; drop dangling replacements.
  while (out.endsWith('\uFFFD')) out = out.slice(0, -1);
  // Guard against a replacement character that was genuinely part of the text:
  // only trim when the surviving prefix is still larger than the budget.
  if (Buffer.byteLength(out, 'utf8') > maxBytes) {
    out = Buffer.from(text, 'utf8').subarray(0, maxBytes).toString('utf8');
    while (Buffer.byteLength(out, 'utf8') > maxBytes) out = out.slice(0, -1);
  }
  return { text: out, truncated: true, bytes: total };
}

function defaultContract(tool: AgentTool, options: NormalizeToolOptions): ToolContract {
  const rawName = tool.name;
  const name = rawName.toLowerCase();
  const readOnly =
    READ_ONLY_NAMES.has(rawName) ||
    /^(read|list|search|grep|glob|fetch|inspect|verify|describe|ask|cue_user|wait_)/.test(name) ||
    name === 'code_symbols' ||
    name === 'code_definition' ||
    name === 'code_references' ||
    name === 'code_diagnostics' ||
    name === 'code_actions' ||
    name === 'git_status' ||
    name === 'git_diff' ||
    name === 'git_review';
  const sandboxExecution = !readOnly && /(^|_)sandbox_(run|exec|command)/.test(name);
  const localExecution =
    !readOnly &&
    !sandboxExecution &&
    /(^|_)(local_terminal|local_repl|run_code|terminal|kernel|shell_exec|process_stop)/.test(name);
  const networkish = /(^|_)(browser|web|search|fetch|mcp|publish)/.test(name);
  const write = !readOnly && !networkish && !sandboxExecution && !localExecution;
  const sideEffectScope: ToolSideEffectScope = sandboxExecution
    ? 'sandbox'
    : localExecution
      ? 'system'
      : networkish
        ? 'network'
        : write
          ? 'workspace'
          : 'none';
  const destructive =
    localExecution || /(^|_)(publish|delete|remove|stop|cancel|drop|reset)/.test(name);
  const highRisk = localExecution || destructive || /(^|_)publish/.test(name);
  return {
    inputSchema: tool.parameters,
    outputSchema: { type: 'object' },
    readOnly,
    destructive,
    sideEffectScope,
    permission: {
      reason: localExecution
        ? 'Run a process in the session workspace'
        : sandboxExecution
          ? 'Run a command inside the project sandbox'
          : /(^|_)publish/.test(name)
            ? 'Publish a deliverable to the user workspace'
            : write
              ? 'Modify the session workspace'
              : networkish
                ? 'Access an external service'
                : 'Use an agent protocol tool',
      riskLevel: highRisk ? 'high' : write || (networkish && !readOnly) ? 'medium' : 'low',
      needsApproval: localExecution,
      ...(localExecution ? { confirmationHandledByTool: true } : {}),
    },
    timeoutMs: options.defaultTimeoutMs ?? null,
    cancellation: 'bestEffort',
    resultBudget: {
      maxInlineBytes: 32_000,
      maxModelBytes: 64_000,
      strategy: 'artifact',
      previewBytes: 12_000,
    },
    trace: {
      required: true,
      recordInput: 'summary',
      recordOutput: 'summary',
    },
  };
}

export function normalizeToolContract(
  tool: AgentTool,
  options: NormalizeToolOptions = {},
): ContractedAgentTool {
  const existing = (tool as AgentTool & { contract?: Partial<ToolContract> }).contract;
  const fallback = defaultContract(tool, options);
  const contract: ToolContract = {
    ...fallback,
    ...existing,
    permission: { ...fallback.permission, ...existing?.permission },
    resultBudget: { ...fallback.resultBudget, ...existing?.resultBudget },
    trace: { ...fallback.trace, ...existing?.trace, required: true },
  };
  return { ...tool, contract } as ContractedAgentTool;
}

export function normalizeTools(
  tools: readonly AgentTool[],
  options: NormalizeToolOptions = {},
): ContractedAgentTool[] {
  return tools.map((tool) => normalizeToolContract(tool, options));
}

/** Declare the exceptional behavior of a tool while retaining safe defaults. */
export function defineToolContract(
  tool: AgentTool,
  overrides: ToolContractOverrides,
): ContractedAgentTool {
  const base = normalizeToolContract(tool);
  return {
    ...base,
    contract: {
      ...base.contract,
      ...overrides,
      permission: { ...base.contract.permission, ...overrides.permission },
      resultBudget: { ...base.contract.resultBudget, ...overrides.resultBudget },
      trace: { ...base.contract.trace, ...overrides.trace, required: true },
    },
  };
}

export function getToolContract(tool: AgentTool): ToolContract {
  return normalizeToolContract(tool).contract;
}

export function createToolTraceId(toolCallId: string): string {
  return `tool_${toolCallId}_${Date.now().toString(36)}`;
}

const toolTraceContext = new AsyncLocalStorage<string>();

/** Trace id of the tool execution this async context belongs to, if any. */
export function currentToolTraceId(): string | undefined {
  return toolTraceContext.getStore();
}

export function runWithToolTraceId<T>(traceId: string, run: () => T): T {
  return toolTraceContext.run(traceId, run);
}

/** Attach a bounded, structured receipt without changing the existing tool result shape. */
export function withToolReceipt<T>(
  result: AgentToolResult<T>,
  receipt: { traceId: string; toolName: string; contract: ToolContract },
): AgentToolResult<T> {
  const max = receipt.contract.resultBudget.maxModelBytes;
  const suffix = '\n[tool output truncated; use the tool again with a narrower query]';
  const suffixBytes = Buffer.byteLength(suffix, 'utf8');
  const content = result.content.map((part) => {
    if (part.type !== 'text') return part;
    if (Buffer.byteLength(part.text, 'utf8') <= max) return part;
    if (max <= suffixBytes) return { ...part, text: truncateUtf8Bytes(part.text, max).text };
    const kept = truncateUtf8Bytes(part.text, max - suffixBytes);
    return { ...part, text: kept.text + suffix };
  });
  // Keep details stable for existing UI renderers and persistence codecs. The
  // receipt is an additive execution field for callers that inspect the raw
  // tool result before it enters the conversation transcript.
  return { ...result, content, traceId: receipt.traceId } as AgentToolResult<T> & {
    traceId: string;
  };
}

export function summarizeToolInput(input: unknown): unknown {
  if (!input || typeof input !== 'object') return input;
  const value = input as Record<string, unknown>;
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => {
      if (typeof item === 'string' && item.length > 400) return [key, `${item.slice(0, 400)}…`];
      return [key, item];
    }),
  );
}

export function toolResultBytes(result: AgentToolResult<unknown>): number {
  return byteLength(result.content);
}
