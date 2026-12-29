/**
 * The workspace's top-level tabs — one snapshot of the panes each.
 *
 * A tab IS a `WorkspacePanes` (`session`, `course`, `view`, `url`) with an id.
 * The shell keeps ONE live pane state, the active tab's, mirrored into the URL
 * exactly as before; this module is the ordered set of the others. Switching
 * tabs hands the target's snapshot to the live state, so every rule the shell
 * already has — deep links, Back/Forward, an agent-created course opening its
 * classroom — keeps working on whichever tab is in front.
 *
 * Nothing here is React, a router or storage: it is the pure tab algebra plus
 * the two localStorage calls that persist it.
 */

import {
  isWorkspaceViewId,
  NEW_TAB_PANES,
  normalizeBrowserUrl,
  samePanes,
  WORKSPACE_BROWSER_VIEW,
  WORKSPACE_COURSES_VIEW,
  WORKSPACE_LIBRARY_VIEW,
  type WorkspacePanes,
} from '@/lib/workbench/workspace-panes';

export interface WorkspaceTab {
  readonly id: string;
  readonly panes: WorkspacePanes;
}

export interface WorkspaceTabsState {
  readonly tabs: readonly WorkspaceTab[];
  readonly activeTabId: string;
}

/** Where the tab set is remembered between visits. */
export const WORKSPACE_TABS_STORAGE_KEY = 'openmaic:workspace:tabs:v1';
/** A ceiling, so a tab bar cannot grow without bound. */
export const MAX_WORKSPACE_TABS = 16;

export function createWorkspaceTabId(): string {
  return `tab-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

/** The one tab a visit starts with: whatever the URL says. */
export function initialWorkspaceTabs(panes: WorkspacePanes): WorkspaceTabsState {
  const id = createWorkspaceTabId();
  return { tabs: [{ id, panes }], activeTabId: id };
}

/** The tab in front. A state is never without one. */
export function activeWorkspaceTab(state: WorkspaceTabsState): WorkspaceTab {
  return state.tabs.find((tab) => tab.id === state.activeTabId) ?? state.tabs[0]!;
}

/**
 * Write the live panes into the active tab. Identity-stable when nothing
 * changed, so an effect that depends on the state cannot loop.
 */
export function withActivePanes(
  state: WorkspaceTabsState,
  panes: WorkspacePanes,
): WorkspaceTabsState {
  const active = activeWorkspaceTab(state);
  if (active.panes === panes || samePanes(active.panes, panes)) return state;
  return {
    ...state,
    tabs: state.tabs.map((tab) => (tab.id === active.id ? { ...tab, panes } : tab)),
  };
}

export function activateWorkspaceTab(state: WorkspaceTabsState, id: string): WorkspaceTabsState {
  if (id === state.activeTabId) return state;
  if (!state.tabs.some((tab) => tab.id === id)) return state;
  return { ...state, activeTabId: id };
}

export function canOpenWorkspaceTab(state: WorkspaceTabsState): boolean {
  return state.tabs.length < MAX_WORKSPACE_TABS;
}

/**
 * Open `panes` in a tab of its own and bring it to the front. A tab already
 * showing exactly that is brought to the front instead — two tabs on one page
 * are the same tab twice.
 */
export function openWorkspaceTab(
  state: WorkspaceTabsState,
  panes: WorkspacePanes,
): WorkspaceTabsState {
  const existing = state.tabs.find((tab) => samePanes(tab.panes, panes));
  if (existing) return activateWorkspaceTab(state, existing.id);
  if (!canOpenWorkspaceTab(state)) return state;
  const id = createWorkspaceTabId();
  return { tabs: [...state.tabs, { id, panes }], activeTabId: id };
}

/**
 * Open `panes` in a tab of its own, ALWAYS a new one — the "+" button, which
 * wants a blank tab even when one is already open. `openWorkspaceTab` is the
 * other kind of open: a place to go, which brings the tab already showing it to
 * the front rather than showing the same page twice. At the ceiling, nothing
 * changes and the same state comes back.
 */
export function addWorkspaceTab(
  state: WorkspaceTabsState,
  panes: WorkspacePanes,
): WorkspaceTabsState {
  if (!canOpenWorkspaceTab(state)) return state;
  const id = createWorkspaceTabId();
  return { tabs: [...state.tabs, { id, panes }], activeTabId: id };
}

/**
 * Close one tab. Closing the tab in front brings its right-hand neighbour to the
 * front, or the one to its left when it was last. Closing the final tab leaves a
 * new-tab page behind: there is always a tab.
 */
export function closeWorkspaceTab(state: WorkspaceTabsState, id: string): WorkspaceTabsState {
  const at = state.tabs.findIndex((tab) => tab.id === id);
  if (at < 0) return state;
  if (state.tabs.length === 1) {
    const fresh = createWorkspaceTabId();
    return { tabs: [{ id: fresh, panes: NEW_TAB_PANES }], activeTabId: fresh };
  }
  const tabs = [...state.tabs.slice(0, at), ...state.tabs.slice(at + 1)];
  if (state.activeTabId !== id) return { tabs, activeTabId: state.activeTabId };
  const next = tabs[Math.min(at, tabs.length - 1)]!;
  return { tabs, activeTabId: next.id };
}

/**
 * A remembered set meets the URL the workspace was opened with.
 *
 * A bare `/workspace` is "whatever I had": the stored set, as it was. A deep
 * link is a place to be: the tab already showing it comes to the front, and a
 * link to somewhere no tab shows becomes a tab of its own.
 */
export function reconcileStoredTabs(
  stored: WorkspaceTabsState,
  entry: WorkspacePanes,
): WorkspaceTabsState {
  const bare = entry.sessionId === null && entry.courseId === null && !entry.view;
  if (bare) return stored;
  const match = stored.tabs.find((tab) => samePanes(tab.panes, entry));
  if (match) return activateWorkspaceTab(stored, match.id);
  if (!canOpenWorkspaceTab(stored)) {
    return withActivePanes(stored, entry);
  }
  const id = createWorkspaceTabId();
  return { tabs: [...stored.tabs, { id, panes: entry }], activeTabId: id };
}

function sanitizePanes(value: unknown): WorkspacePanes | null {
  if (!value || typeof value !== 'object') return null;
  const { sessionId, courseId, view, url } = value as Record<string, unknown>;
  const session = typeof sessionId === 'string' && sessionId.trim() ? sessionId : null;
  const course = typeof courseId === 'string' && courseId.trim() ? courseId : null;
  const page = typeof view === 'string' && isWorkspaceViewId(view) ? view : undefined;
  const pageUrl =
    page === WORKSPACE_BROWSER_VIEW && typeof url === 'string' ? normalizeBrowserUrl(url) : null;
  return {
    sessionId: session,
    courseId: course,
    ...(page ? { view: page } : {}),
    ...(pageUrl ? { url: pageUrl } : {}),
  };
}

/**
 * The stored set, or null when there is none or it cannot be trusted. Stored
 * data is never assumed: every id is a string, every page a known kind, every
 * URL absolute http(s).
 */
export function parseStoredWorkspaceTabs(raw: string | null): WorkspaceTabsState | null {
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return null;
    const { tabs, activeTabId } = parsed as { tabs?: unknown; activeTabId?: unknown };
    if (!Array.isArray(tabs) || typeof activeTabId !== 'string') return null;
    const seen = new Set<string>();
    const clean: WorkspaceTab[] = [];
    for (const item of tabs) {
      if (!item || typeof item !== 'object') continue;
      const { id, panes } = item as { id?: unknown; panes?: unknown };
      if (typeof id !== 'string' || !id || seen.has(id)) continue;
      const cleanPanes = sanitizePanes(panes);
      if (!cleanPanes) continue;
      seen.add(id);
      clean.push({ id, panes: cleanPanes });
    }
    if (clean.length === 0) return null;
    const kept = clean.slice(0, MAX_WORKSPACE_TABS);
    return {
      tabs: kept,
      activeTabId: kept.some((tab) => tab.id === activeTabId) ? activeTabId : kept[0]!.id,
    };
  } catch {
    return null;
  }
}

export function readStoredWorkspaceTabs(): WorkspaceTabsState | null {
  if (typeof window === 'undefined') return null;
  try {
    return parseStoredWorkspaceTabs(window.localStorage.getItem(WORKSPACE_TABS_STORAGE_KEY));
  } catch {
    return null;
  }
}

export function writeStoredWorkspaceTabs(state: WorkspaceTabsState): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(
      WORKSPACE_TABS_STORAGE_KEY,
      JSON.stringify({ v: 1, tabs: state.tabs, activeTabId: state.activeTabId }),
    );
  } catch {
    // Private mode, or storage disabled by policy: the tabs still work, they
    // just do not survive the visit.
  }
}

export type WorkspaceTabKind =
  | 'new'
  | 'home'
  | 'session'
  | 'course'
  | 'browser'
  | 'library'
  | 'courses'
  | 'page';

/** What a tab is showing, by its snapshot. */
export function workspaceTabKind(panes: WorkspacePanes): WorkspaceTabKind {
  if (panes.view === WORKSPACE_BROWSER_VIEW) {
    return panes.url || panes.sessionId !== null || panes.courseId !== null ? 'browser' : 'new';
  }
  if (panes.view === WORKSPACE_LIBRARY_VIEW) return 'library';
  if (panes.view === WORKSPACE_COURSES_VIEW) return 'courses';
  if (panes.view) return 'page';
  if (panes.sessionId !== null) return 'session';
  if (panes.courseId !== null) return 'course';
  return 'home';
}

/** The names a title can be built from, resolved by the shell from its lists. */
export interface WorkspaceTabNames {
  readonly session?: string | null;
  readonly course?: string | null;
  readonly page?: string | null;
}

/**
 * What a tab is called when nothing of its own names it.
 *
 * The copy is the caller's: this module is data, and the workbench's copy
 * contract keeps user-visible text out of `lib/workbench`.
 */
export interface WorkspaceTabLabels {
  readonly newTab: string;
  readonly browser: string;
  readonly library: string;
  readonly courses: string;
  readonly page: string;
  readonly session: string;
  readonly course: string;
  readonly home: string;
}

/** The one line a tab shows. */
export function workspaceTabTitle(
  tab: WorkspaceTab,
  labels: WorkspaceTabLabels,
  names: WorkspaceTabNames = {},
): string {
  const { panes } = tab;
  switch (workspaceTabKind(panes)) {
    case 'new':
      return labels.newTab;
    case 'browser': {
      if (!panes.url) return labels.browser;
      try {
        return new URL(panes.url).host;
      } catch {
        return labels.browser;
      }
    }
    case 'library':
      return labels.library;
    case 'courses':
      return labels.courses;
    case 'page':
      return names.page?.trim() || labels.page;
    case 'session':
      return names.session?.trim() || labels.session;
    case 'course':
      return names.course?.trim() || labels.course;
    default:
      return labels.home;
  }
}
