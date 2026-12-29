import { describe, expect, it } from 'vitest';
import {
  isNewTabPanes,
  NEW_TAB_PANES,
  normalizeBrowserUrl,
  readWorkspacePanes,
  resolveWorkspaceRender,
  withBrowserUrl,
  workspaceHref,
  type PaneCollapse,
  type WorkspacePanes,
} from '@/lib/workbench/workspace-panes';
import {
  activateWorkspaceTab,
  activeWorkspaceTab,
  addWorkspaceTab,
  canOpenWorkspaceTab,
  closeWorkspaceTab,
  initialWorkspaceTabs,
  MAX_WORKSPACE_TABS,
  openWorkspaceTab,
  parseStoredWorkspaceTabs,
  reconcileStoredTabs,
  withActivePanes,
  workspaceTabKind,
  workspaceTabTitle,
  type WorkspaceTab,
  type WorkspaceTabsState,
} from '@/lib/workbench/workspace-tabs';

const OPEN: PaneCollapse = { nav: false, chat: false, classroom: false };
const search = (query: string) => new URLSearchParams(query);
const tab = (id: string, panes: WorkspacePanes): WorkspaceTab => ({ id, panes });
const state = (tabs: readonly WorkspaceTab[], activeTabId: string): WorkspaceTabsState => ({
  tabs,
  activeTabId,
});
const NO_PANES: WorkspacePanes = { sessionId: null, courseId: null };
/** The copy the shell passes in: the tab module holds none of its own. */
const LABELS = {
  newTab: '新标签页',
  browser: '浏览器',
  library: '知识库',
  courses: '我的课程',
  page: '页面',
  session: '对话',
  course: '课堂',
  home: '工作台',
};

describe('a browser tab', () => {
  it('is the new-tab page only with no page and nothing else open', () => {
    expect(isNewTabPanes(NEW_TAB_PANES)).toBe(true);
    expect(
      isNewTabPanes({
        sessionId: null,
        courseId: null,
        view: 'browser',
        url: 'https://a.example/',
      }),
    ).toBe(false);
    expect(isNewTabPanes({ sessionId: 's', courseId: null, view: 'browser' })).toBe(false);
    expect(isNewTabPanes(NO_PANES)).toBe(false);
  });

  it('accepts only absolute http(s) URLs', () => {
    expect(normalizeBrowserUrl('example.com')).toBe('https://example.com/');
    expect(normalizeBrowserUrl('  https://a.example/x?y=1 ')).toBe('https://a.example/x?y=1');
    expect(normalizeBrowserUrl('localhost:3000/x')).toBe('http://localhost:3000/x');
    expect(normalizeBrowserUrl('127.0.0.1:3000')).toBe('http://127.0.0.1:3000/');
    expect(normalizeBrowserUrl('javascript:alert(1)')).toBeNull();
    expect(normalizeBrowserUrl('data:text/html,<p>')).toBeNull();
    expect(normalizeBrowserUrl('')).toBeNull();
  });

  it('keeps the page in the link only while the browser is on screen', () => {
    const open = withBrowserUrl({ sessionId: 's', courseId: null }, 'example.com');
    expect(open).toEqual({
      sessionId: 's',
      courseId: null,
      view: 'browser',
      url: 'https://example.com/',
    });
    expect(workspaceHref(open)).toBe(
      '/workspace?session=s&view=browser&url=https%3A%2F%2Fexample.com%2F',
    );
    expect(readWorkspacePanes(search('?session=s&url=https%3A%2F%2Fexample.com%2F'))).toEqual({
      sessionId: 's',
      courseId: null,
    });
    expect(readWorkspacePanes(search('?view=browser&url=example.com'))).toEqual({
      sessionId: null,
      courseId: null,
      view: 'browser',
      url: 'https://example.com/',
    });
    expect(withBrowserUrl(open, null)).toEqual({ sessionId: 's', courseId: null, view: 'browser' });
    expect(withBrowserUrl(open, 'javascript:alert(1)')).toEqual({
      sessionId: 's',
      courseId: null,
      view: 'browser',
    });
  });

  it('renders the new-tab page alone, and the browser beside its conversation', () => {
    expect(
      resolveWorkspaceRender({ panes: NEW_TAB_PANES, collapse: OPEN, playback: false }),
    ).toMatchObject({ newTab: true, browser: true, chat: false, home: false, navRail: false });
    expect(
      resolveWorkspaceRender({
        panes: { sessionId: 's', courseId: null, view: 'browser', url: 'https://a.example/' },
        collapse: OPEN,
        playback: false,
      }),
    ).toMatchObject({ newTab: false, browser: true, chat: true, classroom: false });
    expect(
      resolveWorkspaceRender({
        panes: { sessionId: 's', courseId: null, view: 'browser' },
        collapse: { nav: false, chat: true, classroom: false },
        playback: false,
      }),
    ).toMatchObject({ chat: false, chatTab: true, browser: true });
  });
});

describe('workspace tabs', () => {
  it('starts with the entry panes in one tab', () => {
    const initial = initialWorkspaceTabs({ sessionId: 's', courseId: null });
    expect(initial.tabs).toHaveLength(1);
    expect(activeWorkspaceTab(initial).panes).toEqual({ sessionId: 's', courseId: null });
    expect(initial.activeTabId).toBe(initial.tabs[0]!.id);
  });

  it('writes the live panes into the active tab, and only when they change', () => {
    const s = state([tab('a', NO_PANES), tab('b', { sessionId: 's', courseId: null })], 'b');
    expect(withActivePanes(s, { sessionId: 's', courseId: null })).toBe(s);
    const next = withActivePanes(s, { sessionId: 's', courseId: 'c' });
    expect(next.tabs[1]!.panes).toEqual({ sessionId: 's', courseId: 'c' });
    expect(next.tabs[0]).toBe(s.tabs[0]);
  });

  it('brings a tab showing the same panes to the front instead of opening it twice', () => {
    const s = state(
      [tab('a', { sessionId: 's', courseId: null }), tab('b', { sessionId: 't', courseId: null })],
      'b',
    );
    const next = openWorkspaceTab(s, { sessionId: 's', courseId: null });
    expect(next.tabs).toHaveLength(2);
    expect(next.activeTabId).toBe('a');
    expect(openWorkspaceTab(next, { sessionId: 's', courseId: null })).toBe(next);
  });

  it('always adds a blank tab for the "+" button, up to the ceiling', () => {
    let s = initialWorkspaceTabs(NEW_TAB_PANES);
    s = addWorkspaceTab(s, NEW_TAB_PANES);
    expect(s.tabs).toHaveLength(2);
    expect(activeWorkspaceTab(s).panes).toBe(NEW_TAB_PANES);
    while (canOpenWorkspaceTab(s)) s = addWorkspaceTab(s, NEW_TAB_PANES);
    expect(s.tabs).toHaveLength(MAX_WORKSPACE_TABS);
    expect(addWorkspaceTab(s, NEW_TAB_PANES)).toBe(s);
  });

  it('closes onto the right-hand neighbour, or the left when it was last', () => {
    const tabs = [
      tab('a', { sessionId: 'a', courseId: null }),
      tab('b', { sessionId: 'b', courseId: null }),
      tab('c', { sessionId: 'c', courseId: null }),
    ];
    const middle = closeWorkspaceTab(state(tabs, 'b'), 'b');
    expect(middle.tabs.map((item) => item.id)).toEqual(['a', 'c']);
    expect(middle.activeTabId).toBe('c');
    const last = closeWorkspaceTab(state(tabs, 'c'), 'c');
    expect(last.activeTabId).toBe('b');
    const background = closeWorkspaceTab(state(tabs, 'a'), 'b');
    expect(background.activeTabId).toBe('a');
    const untouched = state(tabs, 'a');
    expect(closeWorkspaceTab(untouched, 'missing')).toBe(untouched);
  });

  it('leaves a new-tab page behind when the last tab closes', () => {
    const s = closeWorkspaceTab(state([tab('a', { sessionId: 's', courseId: null })], 'a'), 'a');
    expect(s.tabs).toHaveLength(1);
    expect(s.tabs[0]!.panes).toBe(NEW_TAB_PANES);
    expect(s.activeTabId).toBe(s.tabs[0]!.id);
  });

  it('activates only tabs that exist', () => {
    const s = state([tab('a', NO_PANES), tab('b', { sessionId: 's', courseId: null })], 'a');
    expect(activateWorkspaceTab(s, 'b').activeTabId).toBe('b');
    expect(activateWorkspaceTab(s, 'missing')).toBe(s);
    expect(activateWorkspaceTab(s, 'a')).toBe(s);
  });

  it('restores the stored set for a bare entry and makes a deep link a tab of its own', () => {
    const stored = state(
      [tab('a', { sessionId: 'a', courseId: null }), tab('b', { sessionId: null, courseId: 'c' })],
      'b',
    );
    expect(reconcileStoredTabs(stored, NO_PANES)).toBe(stored);
    const matched = reconcileStoredTabs(stored, { sessionId: 'a', courseId: null });
    expect(matched.tabs).toHaveLength(2);
    expect(matched.activeTabId).toBe('a');
    const fresh = reconcileStoredTabs(stored, { sessionId: 'z', courseId: null });
    expect(fresh.tabs).toHaveLength(3);
    expect(activeWorkspaceTab(fresh).panes).toEqual({ sessionId: 'z', courseId: null });
  });

  it('trusts stored tabs only as far as they parse', () => {
    expect(parseStoredWorkspaceTabs(null)).toBeNull();
    expect(parseStoredWorkspaceTabs('not json')).toBeNull();
    expect(parseStoredWorkspaceTabs(JSON.stringify({ tabs: [], activeTabId: 'a' }))).toBeNull();
    const parsed = parseStoredWorkspaceTabs(
      JSON.stringify({
        tabs: [
          {
            id: 'a',
            panes: { sessionId: 's', courseId: null, view: 'browser', url: 'javascript:alert(1)' },
          },
          { id: 'a', panes: { sessionId: 'dup', courseId: null } },
          { id: 'b', panes: { sessionId: 3, courseId: null, view: '../x' } },
          { id: 'c', panes: 'nope' },
          {
            id: 'd',
            panes: { sessionId: null, courseId: null, view: 'browser', url: 'example.com' },
          },
        ],
        activeTabId: 'zzz',
      }),
    );
    expect(parsed).toEqual({
      tabs: [
        { id: 'a', panes: { sessionId: 's', courseId: null, view: 'browser' } },
        { id: 'b', panes: { sessionId: null, courseId: null } },
        {
          id: 'd',
          panes: { sessionId: null, courseId: null, view: 'browser', url: 'https://example.com/' },
        },
      ],
      activeTabId: 'a',
    });
  });

  it('names a tab by what it shows, in the caller’s copy', () => {
    const named = (panes: WorkspacePanes, names = {}) =>
      workspaceTabTitle({ id: 't', panes }, LABELS, names);
    expect(workspaceTabKind(NEW_TAB_PANES)).toBe('new');
    expect(named(NEW_TAB_PANES)).toBe('新标签页');
    expect(
      named({
        sessionId: null,
        courseId: null,
        view: 'browser',
        url: 'https://docs.example.com/a',
      }),
    ).toBe('docs.example.com');
    expect(named({ sessionId: null, courseId: null, view: 'library' })).toBe('知识库');
    expect(named({ sessionId: null, courseId: null, view: 'courses' })).toBe('我的课程');
    expect(named({ sessionId: 's', courseId: 'c' }, { session: ' 速度 ' })).toBe('速度');
    expect(named({ sessionId: 's', courseId: null })).toBe('对话');
    expect(named({ sessionId: null, courseId: 'c' }, { course: '欧姆定律' })).toBe('欧姆定律');
    expect(named({ sessionId: null, courseId: null, view: 'gallery' }, { page: 'Gallery' })).toBe(
      'Gallery',
    );
    expect(named(NO_PANES)).toBe('工作台');
  });
});
