import type {
  ToolPermissionRequest,
  ToolPermissionResult,
} from '@/lib/agent/runtime/tool-contract';

/**
 * Process-local bridge between a running agent and the control-plane approval
 * route. The request itself is durable in the session event log. This bridge
 * only holds the waiter needed by the currently leased runner.
 */
const DEFAULT_TIMEOUT_MS = 15 * 60_000;

interface PendingPermission {
  request: ToolPermissionRequest;
  createdAt: number;
  promise: Promise<ToolPermissionResult>;
  resolve: (result: ToolPermissionResult) => void;
  reject: (error: unknown) => void;
  timer: ReturnType<typeof setTimeout>;
  pollTimer?: ReturnType<typeof setInterval>;
  removeAbort?: () => void;
}

const pending = new Map<string, PendingPermission>();

function keyOf(sessionId: string, requestId: string): string {
  return `${sessionId}\u0000${requestId}`;
}

function remove(entry: PendingPermission, key: string): void {
  if (pending.get(key) === entry) pending.delete(key);
  clearTimeout(entry.timer);
  if (entry.pollTimer) clearInterval(entry.pollTimer);
  entry.removeAbort?.();
}

export function waitForPermissionDecision(
  sessionId: string,
  request: ToolPermissionRequest,
  signal?: AbortSignal,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  readDecision?: () => Promise<ToolPermissionResult | undefined>,
): Promise<ToolPermissionResult> {
  const key = keyOf(sessionId, request.requestId);
  const existing = pending.get(key);
  if (existing) return existing.promise;

  let resolve!: (result: ToolPermissionResult) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<ToolPermissionResult>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  const entry: PendingPermission = {
    request,
    createdAt: Date.now(),
    promise,
    resolve,
    reject,
    timer: undefined as unknown as ReturnType<typeof setTimeout>,
  };
  entry.timer = setTimeout(() => {
    remove(entry, key);
    entry.resolve({
      decision: 'deny',
      reason: `Permission request ${request.requestId} expired before a decision was received.`,
    });
  }, timeoutMs);
  entry.timer.unref?.();
  if (signal) {
    const abort = () => {
      remove(entry, key);
      entry.reject(signal.reason ?? new DOMException('The operation was aborted', 'AbortError'));
    };
    if (signal.aborted) {
      abort();
    } else {
      signal.addEventListener('abort', abort, { once: true });
      entry.removeAbort = () => signal.removeEventListener('abort', abort);
    }
  }
  if (!signal?.aborted) pending.set(key, entry);
  if (!signal?.aborted && readDecision) {
    const poll = async () => {
      try {
        const result = await readDecision();
        if (result) resolvePermissionDecision(sessionId, request.requestId, result);
      } catch {
        // A transient database error leaves the waiter in place for the next poll.
      }
    };
    void poll();
    entry.pollTimer = setInterval(() => void poll(), 500);
    entry.pollTimer.unref?.();
  }
  return promise;
}

export function resolvePermissionDecision(
  sessionId: string,
  requestId: string,
  result: ToolPermissionResult,
): boolean {
  const key = keyOf(sessionId, requestId);
  const entry = pending.get(key);
  if (!entry) return false;
  remove(entry, key);
  entry.resolve(result);
  return true;
}

export function pendingPermissionRequests(sessionId: string): Array<{
  request: ToolPermissionRequest;
  createdAt: number;
}> {
  return [...pending.values()]
    .filter((entry) => keyOf(sessionId, entry.request.requestId).startsWith(`${sessionId}\u0000`))
    .map(({ request, createdAt }) => ({ request, createdAt }));
}

export function hasPendingPermissionRequest(sessionId: string, requestId: string): boolean {
  return pending.has(keyOf(sessionId, requestId));
}
