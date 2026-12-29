'use client';

/**
 * Where a failed run's "Retry" action goes.
 *
 * The terminal notice row (SystemNode) is rendered deep in the timeline
 * without access to the conversation's send path. The conversation surface
 * (WorkbenchChat) publishes its own retry callback here while it is mounted,
 * the same way it publishes the new-chat exit through new-chat-host.ts. The
 * callback sends one short follow-up message through the ordinary submit path,
 * so a retry is an ordinary user turn: no hidden re-send, no duplicated history.
 */
import { create } from 'zustand';

interface RetryHostState {
  /** Sends one retry follow-up while a conversation is mounted. Resolves true when accepted. */
  readonly retry: (() => Promise<boolean>) | null;
  readonly setRetry: (retry: (() => Promise<boolean>) | null) => void;
}

export const useRetryHost = create<RetryHostState>((set) => ({
  retry: null,
  setRetry: (retry) => set({ retry }),
}));
