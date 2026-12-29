/**
 * Provider neutral execution boundary shared by local, sandbox and future
 * remote executors.
 *
 * The agent tools keep their existing response shape for compatibility. They
 * may attach the normalized value under `details.execution` so callers can
 * compare runs without knowing which executor produced them.
 */

export type ExecutionRoute = 'local' | 'sandbox' | 'docker' | 'ssh' | 'wsl' | 'cloud';

export type ExecutionStatus =
  | 'queued'
  | 'running'
  | 'exited'
  | 'failed'
  | 'cancelled'
  | 'timed_out'
  | 'unknown';

export type NetworkPolicy = 'disabled' | 'restricted' | 'enabled' | 'unknown';

/** How strongly the executor separates the child process from the host. */
export type ExecutionIsolation = 'none' | 'bestEffort' | 'isolated' | 'unknown';

export interface ExecutorCapabilities {
  network: NetworkPolicy;
  isolation: ExecutionIsolation;
  background: boolean;
  cancellation: boolean;
  resourceUsage: boolean;
}

export interface ExecutionResourceUsage {
  wallTimeMs?: number;
  cpuTimeMs?: number;
  memoryBytes?: number;
}

export interface ExecutionLimits {
  timeoutMs?: number;
  outputBytes?: number;
  memoryBytes?: number;
  processTree?: 'bestEffort' | 'isolated' | 'unknown';
}

export interface ExecutionResult {
  executorId: string;
  route: ExecutionRoute;
  operationId?: string;
  status: ExecutionStatus;
  stdout: string;
  stderr: string;
  exitCode: number | null;
  timedOut: boolean;
  /** Whether stdout or stderr was shortened for the inline result. */
  truncated?: boolean;
  cancellationRequested: boolean;
  networkPolicy: NetworkPolicy;
  limits?: ExecutionLimits;
  resourceUsage?: ExecutionResourceUsage;
  artifactRefs?: string[];
}

export interface ExecutionRequest {
  command: string;
  operationId?: string;
  cwd?: string;
  timeoutMs?: number;
  limits?: ExecutionLimits;
  networkPolicy?: NetworkPolicy;
  signal?: AbortSignal;
  /** Executor-specific inputs that do not change the provider-neutral result. */
  metadata?: Readonly<Record<string, string | number | boolean | undefined>>;
}

/** A future executor adapter can implement this without changing agent tools. */
export interface Executor {
  readonly id: string;
  readonly route: ExecutionRoute;
  readonly capabilities: ExecutorCapabilities;
  run(request: ExecutionRequest): Promise<ExecutionResult>;
  cancel?(operationId: string): Promise<void>;
}

export interface LocalProcessResult {
  exitCode: number | null;
  stdout: string;
  stderr: string;
  truncated?: boolean;
  timedOut: boolean;
  stdoutLog?: string;
  stderrLog?: string;
}

export function normalizeLocalExecutionResult(
  result: LocalProcessResult,
  input: {
    executorId?: string;
    operationId?: string;
    startedAt?: number;
    networkPolicy?: NetworkPolicy;
    limits?: ExecutionLimits;
  } = {},
): ExecutionResult {
  const status: ExecutionStatus = result.timedOut
    ? 'timed_out'
    : result.exitCode === null
      ? 'unknown'
      : result.exitCode === 0
        ? 'exited'
        : 'failed';
  return {
    executorId: input.executorId ?? 'desktop-local',
    route: 'local',
    ...(input.operationId ? { operationId: input.operationId } : {}),
    status,
    stdout: result.stdout,
    stderr: result.stderr,
    exitCode: result.exitCode,
    timedOut: result.timedOut,
    ...(result.truncated ? { truncated: true } : {}),
    cancellationRequested: false,
    networkPolicy: input.networkPolicy ?? 'disabled',
    ...(input.limits ? { limits: input.limits } : {}),
    ...(input.startedAt !== undefined
      ? { resourceUsage: { wallTimeMs: Math.max(0, Date.now() - input.startedAt) } }
      : {}),
    artifactRefs: [result.stdoutLog, result.stderrLog].filter((value): value is string =>
      Boolean(value),
    ),
  };
}

export function normalizeSandboxExecutionResult(
  result: {
    id: string;
    state: 'starting' | 'running' | 'exited' | 'cancelled' | 'timed_out' | 'failed' | 'unknown';
    stdout: string;
    stderr: string;
    exitCode: number | null;
    truncated?: boolean;
  },
  input: { executorId?: string; networkPolicy?: NetworkPolicy; limits?: ExecutionLimits } = {},
): ExecutionResult {
  const status: ExecutionStatus = result.state === 'starting' ? 'queued' : result.state;
  return {
    executorId: input.executorId ?? 'project-sandbox',
    route: 'sandbox',
    operationId: result.id,
    status,
    stdout: result.stdout,
    stderr: result.stderr,
    exitCode: result.exitCode,
    timedOut: result.state === 'timed_out',
    ...(result.truncated ? { truncated: true } : {}),
    cancellationRequested: result.state === 'cancelled',
    networkPolicy: input.networkPolicy ?? 'disabled',
    ...(input.limits ? { limits: input.limits } : {}),
  };
}
