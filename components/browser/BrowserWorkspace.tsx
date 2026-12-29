'use client';

/**
 * The browser surface in its two shapes.
 *
 * Embedded (the workspace panel): the shell's pane snapshot owns the single
 * page URL, so this mode has no tab strip and no new-tab page of its own. The
 * address bar is controlled by the `url` prop and reports accepted input
 * through `onUrlChange`.
 *
 * Standalone (/browser): keeps its own tab strip, persisted tabs and the
 * "知序浏览器" new-tab page. Both modes render the same `BrowserPage`, so URL
 * validation and page states live in one place.
 */

import { Globe2, Maximize2, Minimize2, Plus, X } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';
import { BrowserPage } from './BrowserPage';

const STORAGE_KEY = 'zhixu.browser.tabs.v1';
const DEFAULT_URL = '';
const NEW_TAB_TITLE = '新标签页';

type BrowserTab = {
  id: string;
  url: string;
  title: string;
  history: string[];
  historyIndex: number;
};

type StoredBrowserState = {
  tabs: BrowserTab[];
  activeTabId: string;
};

function newTab(url = DEFAULT_URL): BrowserTab {
  const id = 'tab-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8);
  return {
    id,
    url,
    title: NEW_TAB_TITLE,
    history: [url],
    historyIndex: 0,
  };
}

function initialState(): StoredBrowserState {
  const first = newTab();
  return { tabs: [first], activeTabId: first.id };
}

function readState(): StoredBrowserState {
  if (typeof window === 'undefined') return initialState();
  try {
    const parsed = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? '') as StoredBrowserState;
    if (!Array.isArray(parsed.tabs) || parsed.tabs.length === 0) return initialState();
    const tabs = parsed.tabs.filter(
      (tab) =>
        tab &&
        typeof tab.id === 'string' &&
        typeof tab.url === 'string' &&
        Array.isArray(tab.history) &&
        tab.history.length > 0,
    );
    if (tabs.length === 0) return initialState();
    return {
      tabs,
      activeTabId: tabs.some((tab) => tab.id === parsed.activeTabId)
        ? parsed.activeTabId
        : tabs[0].id,
    };
  } catch {
    return initialState();
  }
}

export interface BrowserWorkspaceProps {
  /** Close the browser panel ("返回工作台"). */
  readonly onLeave?: () => void;
  /**
   * One shell-owned page instead of internal tabs. The page URL arrives in
   * `url`; accepted address-bar input is reported through `onUrlChange`.
   */
  readonly embedded?: boolean;
  /** Start a conversation beside the browser ("侧边对话"). */
  readonly onOpenSideChat?: () => void;
  /** Embedded: the page the shell's snapshot says this tab shows, or null. */
  readonly url?: string | null;
  /** Embedded: a validated, normalized URL the address bar accepted. */
  readonly onUrlChange?: (url: string | null) => void;
}

function ExpandToggle({
  expanded,
  onToggle,
}: {
  readonly expanded: boolean;
  readonly onToggle: () => void;
}) {
  return (
    <Button
      variant="ghost"
      size="icon-sm"
      onClick={onToggle}
      aria-label={expanded ? '退出完整视图' : '进入完整视图'}
      title={expanded ? '退出完整视图' : '进入完整视图'}
    >
      {expanded ? (
        <Minimize2 className="size-4" aria-hidden="true" />
      ) : (
        <Maximize2 className="size-4" aria-hidden="true" />
      )}
    </Button>
  );
}

/**
 * The standalone "知序浏览器" new-tab page. The address draft is owned by
 * `BrowserPage`, so the hero field and the toolbar edit the same value.
 */
function NewTabPage({
  address,
  onAddressChange,
  onSubmit,
  onOpenSideChat,
}: {
  readonly address: string;
  readonly onAddressChange: (value: string) => void;
  readonly onSubmit: (value?: string) => void;
  readonly onOpenSideChat?: () => void;
}) {
  return (
    <div className="flex size-full flex-col items-center justify-center bg-gradient-to-b from-background to-muted/30 px-6">
      <div className="w-full max-w-2xl text-center">
        <Globe2 className="mx-auto size-10 text-muted-foreground/70" aria-hidden="true" />
        <h1 className="mt-5 text-2xl font-semibold tracking-tight">知序浏览器</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          搜索文件、输入网址，或者打开一个本地开发页面
        </p>
        <form
          className="mx-auto mt-7 flex w-full items-center gap-2 rounded-full border bg-background p-1.5 shadow-sm"
          onSubmit={(event) => {
            event.preventDefault();
            onSubmit();
          }}
        >
          <Input
            value={address}
            onChange={(event) => onAddressChange(event.target.value)}
            placeholder="搜索文件或输入 URL"
            aria-label="搜索文件或输入 URL"
            className="h-10 rounded-full border-0 bg-transparent px-4 shadow-none focus-visible:ring-0"
            autoFocus
          />
          <Button type="submit" size="sm" className="rounded-full px-5">
            打开
          </Button>
        </form>
        <div className="mt-8 grid grid-cols-2 gap-3 text-left sm:grid-cols-4">
          {[
            ['侧边聊天', '在右侧打开一段对话', 'side-chat'],
            ['变更', '查看知序工作区', 'http://127.0.0.1:3000/workspace?view=browser'],
            ['终端', '打开本地开发页面', 'http://127.0.0.1:3000'],
            ['文件', '打开文件预览入口', 'http://127.0.0.1:3000/workspace'],
          ].map(([label, description, url]) => (
            <button
              key={label}
              type="button"
              className="rounded-xl border bg-background p-4 text-left transition-colors hover:bg-muted/50"
              onClick={() => {
                if (url === 'side-chat') {
                  onOpenSideChat?.();
                } else {
                  onSubmit(url);
                }
              }}
            >
              <p className="text-sm font-medium">{label}</p>
              <p className="mt-1 text-xs text-muted-foreground">{description}</p>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

function StandaloneBrowser({
  onLeave,
  onOpenSideChat,
}: {
  readonly onLeave?: () => void;
  readonly onOpenSideChat?: () => void;
}) {
  const [state, setState] = useState<StoredBrowserState>(() => initialState());
  const [hydrated, setHydrated] = useState(false);
  const [expanded, setExpanded] = useState(false);

  useEffect(() => {
    /* eslint-disable react-hooks/set-state-in-effect -- storage is client-only; the first paint must match the server's */
    setState(readState());
    setHydrated(true);
    /* eslint-enable react-hooks/set-state-in-effect */
  }, []);

  useEffect(() => {
    if (hydrated) window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  }, [hydrated, state]);

  const activeTab = useMemo(
    () => state.tabs.find((tab) => tab.id === state.activeTabId) ?? state.tabs[0],
    [state],
  );

  const updateActive = useCallback((update: (tab: BrowserTab) => BrowserTab) => {
    setState((current) => ({
      ...current,
      tabs: current.tabs.map((tab) => (tab.id === current.activeTabId ? update(tab) : tab)),
    }));
  }, []);

  // BrowserPage has already normalized and accepted the URL before calling this.
  const navigate = useCallback(
    (url: string) => {
      updateActive((tab) => ({
        ...tab,
        url,
        title: tab.title === NEW_TAB_TITLE ? url : tab.title,
        history: [...tab.history.slice(0, tab.historyIndex + 1), url],
        historyIndex: tab.historyIndex + 1,
      }));
    },
    [updateActive],
  );

  const switchTab = (id: string) => setState((current) => ({ ...current, activeTabId: id }));

  const addTab = () => {
    const tab = newTab();
    setState((current) => ({ tabs: [...current.tabs, tab], activeTabId: tab.id }));
  };

  const closeTab = (id: string) => {
    setState((current) => {
      if (current.tabs.length === 1) return current;
      const index = current.tabs.findIndex((tab) => tab.id === id);
      const tabs = current.tabs.filter((tab) => tab.id !== id);
      if (current.activeTabId !== id) return { ...current, tabs };
      const next = tabs[Math.max(0, index - 1)] ?? tabs[0];
      return { tabs, activeTabId: next.id };
    });
  };

  const moveHistory = (direction: -1 | 1) => {
    if (!activeTab) return;
    const nextIndex = activeTab.historyIndex + direction;
    const nextUrl = activeTab.history[nextIndex];
    if (!nextUrl) return;
    updateActive((tab) => ({ ...tab, historyIndex: nextIndex, url: nextUrl }));
  };

  if (!activeTab) return null;

  return (
    <main
      className={cn(
        'flex min-h-0 flex-1 flex-col overflow-hidden bg-background',
        expanded && 'fixed inset-0 z-50',
      )}
      data-testid="browser-workspace"
    >
      <div className="flex min-h-11 items-center gap-1 border-b bg-muted/40 px-2">
        <div
          className="flex min-w-0 flex-1 items-end gap-1 overflow-x-auto pt-1"
          role="tablist"
          aria-label="浏览器标签页"
        >
          {state.tabs.map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={tab.id === activeTab.id}
              data-testid="browser-tab"
              onClick={() => switchTab(tab.id)}
              className={cn(
                'group flex h-9 min-w-36 max-w-56 items-center gap-2 rounded-t-lg border px-3 text-left text-xs',
                tab.id === activeTab.id
                  ? 'border-border border-b-background bg-background text-foreground'
                  : 'border-transparent text-muted-foreground hover:bg-background/70',
              )}
              aria-label={'打开 ' + tab.title}
            >
              <Globe2 className="size-3.5 shrink-0" aria-hidden="true" />
              <span className="min-w-0 flex-1 truncate">{tab.title}</span>
              <span
                role="button"
                tabIndex={0}
                className="rounded p-0.5 opacity-60 hover:bg-muted hover:opacity-100"
                onClick={(event) => {
                  event.stopPropagation();
                  closeTab(tab.id);
                }}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault();
                    event.stopPropagation();
                    closeTab(tab.id);
                  }
                }}
                aria-label="关闭标签页"
              >
                <X className="size-3" aria-hidden="true" />
              </span>
            </button>
          ))}
          <Button variant="ghost" size="icon-sm" onClick={addTab} aria-label="新建标签页">
            <Plus className="size-4" aria-hidden="true" />
          </Button>
        </div>
        {onLeave ? (
          <Button variant="ghost" size="sm" onClick={onLeave} className="shrink-0">
            返回工作台
          </Button>
        ) : null}
        <ExpandToggle expanded={expanded} onToggle={() => setExpanded((value) => !value)} />
      </div>
      <BrowserPage
        // One page instance per tab keeps the same-URL tab switch reloading the
        // iframe and gives each tab its own draft/observation state.
        key={activeTab.id}
        url={activeTab.url}
        title={activeTab.title}
        onNavigate={navigate}
        canGoBack={activeTab.historyIndex > 0}
        onBack={() => moveHistory(-1)}
        canGoForward={activeTab.historyIndex < activeTab.history.length - 1}
        onForward={() => moveHistory(1)}
        renderEmptyState={({ address, setAddress, submit }) => (
          <NewTabPage
            address={address}
            onAddressChange={setAddress}
            onSubmit={submit}
            onOpenSideChat={onOpenSideChat}
          />
        )}
      />
    </main>
  );
}

function EmbeddedBrowser({
  url,
  onUrlChange,
  onLeave,
  onOpenSideChat,
}: {
  readonly url: string | null;
  readonly onUrlChange?: (url: string | null) => void;
  readonly onLeave?: () => void;
  readonly onOpenSideChat?: () => void;
}) {
  const [expanded, setExpanded] = useState(false);

  return (
    <main
      className={cn(
        'flex min-h-0 flex-1 flex-col overflow-hidden bg-background',
        expanded && 'fixed inset-0 z-50',
      )}
      data-testid="browser-workspace"
    >
      <div className="flex min-h-11 items-center gap-1 border-b bg-muted/40 px-2">
        {/* The workspace shell owns the tab strip and the new-tab page; this bar
            only carries the panel-level actions. */}
        <div className="min-w-0 flex-1" />
        {onOpenSideChat ? (
          <Button variant="ghost" size="sm" onClick={onOpenSideChat} className="shrink-0">
            侧边对话
          </Button>
        ) : null}
        {onLeave ? (
          <Button variant="ghost" size="sm" onClick={onLeave} className="shrink-0">
            返回工作台
          </Button>
        ) : null}
        <ExpandToggle expanded={expanded} onToggle={() => setExpanded((value) => !value)} />
      </div>
      <BrowserPage url={url} onNavigate={(next) => onUrlChange?.(next)} />
    </main>
  );
}

export function BrowserWorkspace({
  onLeave,
  embedded = false,
  onOpenSideChat,
  url = null,
  onUrlChange,
}: BrowserWorkspaceProps) {
  if (embedded) {
    return (
      <EmbeddedBrowser
        url={url}
        onUrlChange={onUrlChange}
        onLeave={onLeave}
        onOpenSideChat={onOpenSideChat}
      />
    );
  }
  return <StandaloneBrowser onLeave={onLeave} onOpenSideChat={onOpenSideChat} />;
}
