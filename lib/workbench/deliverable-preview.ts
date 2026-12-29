'use client';

import { useSyncExternalStore } from 'react';

export type DeliverableTarget = {
  sessionId: string;
  key: string;
  file?: File;
  filename?: string;
  terminal?: boolean;
  url?: string;
};
type Panel = {
  sessionId: string;
  tabs: DeliverableTarget[];
  active: string;
  visible: boolean;
  expanded: boolean;
};
let panel: Panel | null = null;
const listeners = new Set<() => void>();

function commit(next: Panel | null) {
  panel = next;
  for (const listener of listeners) listener();
}
function state(sessionId: string): Panel {
  return panel?.sessionId === sessionId
    ? panel
    : { sessionId, tabs: [], active: '', visible: false, expanded: false };
}
export function openDeliverablePreview(next: DeliverableTarget) {
  const current = state(next.sessionId);
  const tabs = current.tabs.some((t) => t.key === next.key)
    ? current.tabs
    : [...current.tabs, next];
  commit({ ...current, tabs, active: next.key, visible: true });
}
export function showPreviewPanel(sessionId: string, files = false) {
  const current = state(sessionId);
  commit({ ...current, visible: true, active: files ? '' : current.active });
}
export function closeDeliverablePreview() {
  if (panel) commit({ ...panel, visible: false, expanded: false });
}
export function maximizePreview() {
  if (panel) commit({ ...panel, expanded: !panel.expanded });
}
export function removePreviewTab(key: string) {
  if (!panel) return;
  const index = panel.tabs.findIndex((t) => t.key === key);
  if (index === -1) return;
  const tabs = panel.tabs.filter((t) => t.key !== key);
  const active =
    panel.active === key ? ((tabs[index] ?? tabs[index - 1])?.key ?? '') : panel.active;
  commit({ ...panel, tabs, active });
}
export function resetPreviewPanel() {
  commit(null);
}
export function subscribeDeliverablePreview(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
export function getDeliverablePreviewSnapshot() {
  return panel;
}
export function getServerDeliverablePreviewSnapshot() {
  return null;
}
export function useDeliverablePreview() {
  return useSyncExternalStore(
    subscribeDeliverablePreview,
    getDeliverablePreviewSnapshot,
    getServerDeliverablePreviewSnapshot,
  );
}
