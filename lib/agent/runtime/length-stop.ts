import type { AssistantMessage } from '@earendil-works/pi-ai';

/**
 * Non-serializable provenance for a length-truncated assistant message whose
 * parsed tool calls were removed. Shared by the stream adapter and any wrapper
 * that decides whether a truncated reply is safe to continue.
 */
const lengthToolCallCounts = new WeakMap<AssistantMessage, number>();

export function markLengthToolCalls(message: AssistantMessage, count: number): void {
  lengthToolCallCounts.set(message, count);
}

export function hasLengthToolCallProvenance(message: AssistantMessage): boolean {
  return lengthToolCallCounts.has(message);
}

export function getLengthToolCallCount(message: AssistantMessage): number | undefined {
  return lengthToolCallCounts.get(message);
}
