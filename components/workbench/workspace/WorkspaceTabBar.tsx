'use client';

/**
 * The workspace's tab strip: one tab per pane snapshot, a "+" for a new tab,
 * and the two toggles that live at the strip's right end.
 *
 * A tab is a snapshot of what its panes are and nothing more
 * (`lib/workbench/workspace-tabs.ts`). This component draws the strip and
 * reports intent; the shell owns which tab is in front, what a tab is called
 * (the titles come from the session and course lists it already has) and what
 * switching one does.
 *
 * The list under the strip's end is the same set as a menu. The strip scrolls
 * and the list does not, so it is how a tab is found once there are more tabs
 * than fit — and it is what the sidebar's "标签页" opens.
 */

import { useEffect, useRef } from 'react';
import {
  BookOpen,
  ChevronDown,
  Compass,
  Globe,
  GraduationCap,
  House,
  LayoutGrid,
  Library,
  MessageSquare,
  PanelRight,
  Plus,
  X,
  type LucideIcon,
} from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import {
  workspaceTabKind,
  type WorkspaceTab,
  type WorkspaceTabKind,
} from '@/lib/workbench/workspace-tabs';

const TAB_ICONS: Readonly<Record<WorkspaceTabKind, LucideIcon>> = {
  new: Compass,
  home: House,
  session: MessageSquare,
  course: GraduationCap,
  browser: Globe,
  library: Library,
  courses: BookOpen,
  page: LayoutGrid,
};

export interface WorkspaceTabBarProps {
  /** Every open tab, in strip order. */
  readonly tabs: readonly WorkspaceTab[];
  readonly activeTabId: string;
  /** What a tab is called; the shell resolves names from its own lists. */
  readonly titleFor: (tab: WorkspaceTab) => string;
  readonly onActivate: (id: string) => void;
  readonly onClose: (id: string) => void;
  readonly onNewTab: () => void;
  /** The tab list is open — from here, or from the sidebar's "标签页". */
  readonly listOpen: boolean;
  readonly onToggleList: () => void;
  readonly startOpen: boolean;
  readonly onToggleStart: () => void;
}

export function WorkspaceTabBar({
  tabs,
  activeTabId,
  titleFor,
  onActivate,
  onClose,
  onNewTab,
  listOpen,
  onToggleList,
  startOpen,
  onToggleStart,
}: WorkspaceTabBarProps) {
  const activeRef = useRef<HTMLDivElement | null>(null);
  const endRef = useRef<HTMLDivElement | null>(null);

  // A tab brought to the front from the list may be scrolled out of the strip;
  // the strip follows it rather than leaving it off screen.
  useEffect(() => {
    // Not every environment lays out: jsdom has no scrollIntoView, and where
    // nothing scrolls there is nothing to follow.
    const active = activeRef.current;
    if (typeof active?.scrollIntoView !== 'function') return;
    active.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [activeTabId]);

  // The list is a menu: Escape and a click anywhere else close it. It opens
  // from the sidebar too, so "anywhere else" is measured from the strip's end
  // rather than from the button that opened it.
  useEffect(() => {
    if (!listOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      if (event.target instanceof Node && endRef.current?.contains(event.target)) return;
      onToggleList();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onToggleList();
    };
    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [listOpen, onToggleList]);

  return (
    <div className="wsc-tabbar" data-testid="workspace-tabbar">
      <div className="wsc-tabbar-scroll" role="tablist" aria-label="工作区标签页">
        {tabs.map((tab) => {
          const active = tab.id === activeTabId;
          const title = titleFor(tab);
          const Icon = TAB_ICONS[workspaceTabKind(tab.panes)];
          return (
            // A tab holds a close button, so it cannot itself be a button: the
            // strip uses a focusable tab role with the close as its own control.
            <div
              key={tab.id}
              ref={active ? activeRef : null}
              role="tab"
              aria-selected={active}
              tabIndex={0}
              title={title}
              data-testid="workspace-tab"
              className={cn('wsc-tab', active && 'wsc-tab-active')}
              onClick={() => onActivate(tab.id)}
              onAuxClick={(event) => {
                // Middle click closes, as it does in every tab strip.
                if (event.button !== 1) return;
                event.preventDefault();
                onClose(tab.id);
              }}
              onKeyDown={(event) => {
                if (event.key !== 'Enter' && event.key !== ' ') return;
                event.preventDefault();
                onActivate(tab.id);
              }}
            >
              <span className="wsc-tab-icon" aria-hidden="true">
                <Icon />
              </span>
              <span className="wsc-tab-title">{title}</span>
              <button
                type="button"
                className="wsc-tab-close"
                aria-label={`关闭 ${title}`}
                onClick={(event) => {
                  event.stopPropagation();
                  onClose(tab.id);
                }}
              >
                <X />
              </button>
            </div>
          );
        })}
      </div>

      <div className="wsc-tabbar-end" ref={endRef}>
        <button
          type="button"
          className="wsc-tabbar-btn"
          title="新建标签页"
          aria-label="新建标签页"
          data-testid="workspace-tab-new"
          onClick={onNewTab}
        >
          <Plus />
        </button>
        <button
          type="button"
          className="wsc-tabbar-btn"
          title="标签页列表"
          aria-label="标签页列表"
          aria-expanded={listOpen}
          onClick={onToggleList}
        >
          <ChevronDown />
        </button>
        <button
          type="button"
          className="wsc-tabbar-btn"
          title="从这里开始"
          aria-label="从这里开始"
          aria-pressed={startOpen}
          data-testid="workspace-start-toggle"
          onClick={onToggleStart}
        >
          <PanelRight />
        </button>

        {listOpen ? (
          <div className="wsc-tablist" role="menu" aria-label="标签页列表">
            {tabs.map((tab) => {
              const title = titleFor(tab);
              const Icon = TAB_ICONS[workspaceTabKind(tab.panes)];
              return (
                <div
                  key={tab.id}
                  className="wsc-tablist-row"
                  aria-current={tab.id === activeTabId ? 'true' : undefined}
                >
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      onActivate(tab.id);
                      onToggleList();
                    }}
                  >
                    <Icon aria-hidden="true" />
                    <span>{title}</span>
                  </button>
                  <button
                    type="button"
                    className="wsc-tablist-close"
                    aria-label={`关闭 ${title}`}
                    onClick={() => onClose(tab.id)}
                  >
                    <X />
                  </button>
                </div>
              );
            })}
            <div className="wsc-newtab-sep" />
            <button
              type="button"
              className="wsc-tablist-new"
              role="menuitem"
              onClick={() => {
                onNewTab();
                onToggleList();
              }}
            >
              <Plus aria-hidden="true" />
              新建标签页
            </button>
          </div>
        ) : null}
      </div>
    </div>
  );
}
