import type {
  ExecutionIsolation,
  ExecutionRoute,
  Executor,
  ExecutorCapabilities,
  NetworkPolicy,
} from './execution-contract';

// Keep the registry as the public import seam for executor adapters. Existing
// sandbox integrations import the contract type from this module so they do
// not need to know which file owns the provider-neutral definition.
export type { Executor } from './execution-contract';
import { spawnSync } from 'node:child_process';

function commandExists(command: string): boolean {
  const probe = process.platform === 'win32' ? 'where.exe' : 'which';
  const result = spawnSync(probe, [command], {
    stdio: 'ignore',
    windowsHide: true,
    timeout: 1_000,
  });
  return result.status === 0;
}

function commandSucceeds(command: string, args: string[]): boolean {
  const result = spawnSync(command, args, {
    stdio: 'ignore',
    windowsHide: true,
    timeout: 1_500,
  });
  return result.status === 0;
}

export type ExecutorSecurity = 'host' | 'sandbox' | 'remote';

export interface ExecutorDescriptor {
  id: string;
  route: ExecutionRoute;
  security: ExecutorSecurity;
  available: boolean;
  capabilities: ExecutorCapabilities;
  note: string;
}

export interface ExecutorSelectionRequest {
  route?: ExecutionRoute;
  networkPolicy?: Exclude<NetworkPolicy, 'unknown'>;
  isolation?: Exclude<ExecutionIsolation, 'unknown'>;
  background?: boolean;
  cancellation?: boolean;
}

export class ExecutorSelectionError extends Error {
  readonly request: ExecutorSelectionRequest;
  readonly candidates: ExecutorDescriptor[];

  constructor(request: ExecutorSelectionRequest, candidates: ExecutorDescriptor[]) {
    super('No executor satisfies the requested execution policy.');
    this.name = 'ExecutorSelectionError';
    this.request = request;
    this.candidates = candidates;
  }
}

function satisfiesNetwork(actual: NetworkPolicy, requested?: Exclude<NetworkPolicy, 'unknown'>) {
  if (!requested) return true;
  if (requested === 'disabled') return actual === 'disabled';
  // A request for restricted networking must never select an executor that
  // exposes unrestricted networking. Disabled networking is safe here because
  // it is stricter than the requested capability.
  if (requested === 'restricted') return actual === 'disabled' || actual === 'restricted';
  return actual === 'enabled';
}

function satisfiesIsolation(
  actual: ExecutionIsolation,
  requested?: Exclude<ExecutionIsolation, 'unknown'>,
) {
  if (!requested || requested === 'none') return true;
  if (requested === 'bestEffort') return actual === 'bestEffort' || actual === 'isolated';
  return actual === 'isolated';
}

function matches(
  descriptor: ExecutorDescriptor,
  request: ExecutorSelectionRequest,
): boolean {
  if (!descriptor.available) return false;
  if (request.route && descriptor.route !== request.route) return false;
  if (!satisfiesNetwork(descriptor.capabilities.network, request.networkPolicy)) return false;
  if (!satisfiesIsolation(descriptor.capabilities.isolation, request.isolation)) return false;
  if (request.background === true && !descriptor.capabilities.background) return false;
  if (request.cancellation === true && !descriptor.capabilities.cancellation) return false;
  return true;
}

/**
 * Runtime-owned executor registry. Tools ask this registry for a route and
 * never need to know whether it is local, sandboxed or remote.
 */
export class ExecutorRegistry {
  private readonly executorsById = new Map<string, Executor>();
  private readonly descriptorsById = new Map<string, ExecutorDescriptor>();

  constructor(executors: readonly Executor[] = []) {
    for (const executor of executors) this.register(executor);
  }

  register(executor: Executor, descriptor?: Partial<ExecutorDescriptor>): void {
    if (!executor.id.trim()) throw new Error('Executor id must be non-empty.');
    if (this.executorsById.has(executor.id)) {
      throw new Error(`Executor ${executor.id} is already registered.`);
    }
    this.executorsById.set(executor.id, executor);
    this.descriptorsById.set(executor.id, {
      id: executor.id,
      route: executor.route,
      security:
        executor.route === 'local'
          ? 'host'
          : executor.route === 'sandbox'
            ? 'sandbox'
            : 'remote',
      available: true,
      note: '',
      ...descriptor,
      capabilities: { ...executor.capabilities, ...(descriptor?.capabilities ?? {}) },
    });
  }

  get(id: string): Executor | undefined {
    return this.executorsById.get(id);
  }

  list(): ExecutorDescriptor[] {
    return [...this.descriptorsById.values()].map((descriptor) => ({
      ...descriptor,
      capabilities: { ...descriptor.capabilities },
    }));
  }

  describe(id: string): ExecutorDescriptor | undefined {
    const descriptor = this.descriptorsById.get(id);
    return descriptor
      ? { ...descriptor, capabilities: { ...descriptor.capabilities } }
      : undefined;
  }

  select(request: ExecutorSelectionRequest = {}): Executor {
    const descriptor = this.list().find((candidate) => matches(candidate, request));
    if (!descriptor) throw new ExecutorSelectionError(request, this.list());
    return this.executorsById.get(descriptor.id)!;
  }
}

export interface BuiltinExecutorInventoryOptions {
  sandboxAvailable?: boolean;
  dockerAvailable?: boolean;
  sshAvailable?: boolean;
  wslAvailable?: boolean;
  cloudAvailable?: boolean;
}

/**
 * Inventory for capability prompts. It intentionally contains no executable
 * adapters, so advertising a future route cannot accidentally execute it.
 */
export function builtinExecutorInventory(
  options: BuiltinExecutorInventoryOptions = {},
): ExecutorDescriptor[] {
  const local: ExecutorDescriptor = {
    id: 'desktop-local',
    route: 'local',
    security: 'host',
    available: true,
    capabilities: {
      network: 'unknown',
      isolation: 'bestEffort',
      background: true,
      cancellation: true,
      resourceUsage: false,
    },
    note: 'Host process with native confirmation. Process and network isolation are best effort.',
  };
  const sandbox: ExecutorDescriptor = {
    id: 'project-sandbox',
    route: 'sandbox',
    security: 'sandbox',
    available: options.sandboxAvailable ?? false,
    capabilities: {
      network: 'disabled',
      isolation: 'isolated',
      background: true,
      cancellation: true,
      resourceUsage: false,
    },
    note: 'Owner-scoped project sandbox. A session grant is required.',
  };
  const future = (
    id: string,
    route: Exclude<ExecutionRoute, 'local' | 'sandbox'>,
    available: boolean,
    note: string,
  ): ExecutorDescriptor => ({
    id,
    route,
    security: route === 'cloud' ? 'remote' : 'remote',
    available,
    capabilities: {
      network: route === 'cloud' ? 'restricted' : 'unknown',
      isolation: 'unknown',
      background: true,
      cancellation: true,
      resourceUsage: true,
    },
    note,
  });
  return [
    local,
    sandbox,
    future(
      'docker',
      'docker',
      options.dockerAvailable ?? false,
      'Docker adapter is not configured.',
    ),
    future('ssh', 'ssh', options.sshAvailable ?? false, 'SSH adapter is not configured.'),
    future('wsl', 'wsl', options.wslAvailable ?? false, 'WSL adapter is not configured.'),
    future('cloud', 'cloud', options.cloudAvailable ?? false, 'Cloud adapter is not configured.'),
  ];
}

/**
 * Detect host prerequisites without installing or starting anything. The
 * result describes adapter availability, not permission to use a route for a
 * particular session.
 */
let detectedInventory:
  | { expiresAt: number; value: ExecutorDescriptor[] }
  | undefined;

export function detectBuiltinExecutorInventory(): ExecutorDescriptor[] {
  if (detectedInventory && detectedInventory.expiresAt > Date.now()) {
    return detectedInventory.value.map((entry) => ({
      ...entry,
      capabilities: { ...entry.capabilities },
    }));
  }
  const dockerDaemonAvailable =
    commandExists('docker') &&
    commandSucceeds('docker', ['info', '--format', '{{.Server.Version}}']);
  const dockerImageConfigured = Boolean(process.env.ZHIXU_DOCKER_IMAGE?.trim());
  const dockerAvailable = dockerDaemonAvailable && dockerImageConfigured;
  const wslCommand = process.platform === 'win32' ? 'wsl.exe' : 'wsl';
  const wslCommandAvailable = commandExists(wslCommand);
  const wslAvailable =
    wslCommandAvailable && commandSucceeds(wslCommand, ['-l', '-q']);
  const sshClientAvailable = commandExists(process.platform === 'win32' ? 'ssh.exe' : 'ssh');
  const sshTargetConfigured = Boolean(process.env.ZHIXU_SSH_TARGET?.trim());
  const inventory = builtinExecutorInventory({
    dockerAvailable,
    wslAvailable,
    sshAvailable: sshClientAvailable && sshTargetConfigured,
    sandboxAvailable: Boolean(process.env.DATABASE_URL),
  });
  const ssh = inventory.find((entry) => entry.id === 'ssh');
  if (ssh && sshClientAvailable && !sshTargetConfigured) {
    ssh.note =
      'OpenSSH client is installed. Set ZHIXU_SSH_TARGET after configuring an approved host.';
  }
  const wsl = inventory.find((entry) => entry.id === 'wsl');
  if (wsl && wslCommandAvailable && !wslAvailable) {
    wsl.note = 'WSL launcher is installed, but no usable Linux distribution is registered.';
  }
  const docker = inventory.find((entry) => entry.id === 'docker');
  if (docker && !dockerDaemonAvailable) {
    docker.note = 'Docker CLI or its daemon is unavailable.';
  } else if (docker && !dockerImageConfigured) {
    docker.note = 'Docker Engine is available. Set ZHIXU_DOCKER_IMAGE to opt into a fixed image.';
  }
  detectedInventory = { expiresAt: Date.now() + 30_000, value: inventory };
  return inventory;
}
