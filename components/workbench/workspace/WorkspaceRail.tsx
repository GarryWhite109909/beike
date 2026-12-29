'use client';

/**
 * The workspace's navigation rail — the MiniMax Code desktop sidebar shape.
 *
 * The rail is still the one tree for the Pro surface: whatever is open is
 * marked `aria-current` here, and opening something is a click on a row rather
 * than a route change to another shell. What changed is the shape of the tree:
 *
 *  - PRIMARY navigation at the top: a new task, the open-tab list, plugins and
 *    skills, scheduled tasks (a marked "coming soon" placeholder), the built-in
 *    pages (knowledge base, my courses, browser), search with its shortcut,
 *    then whatever the host registered (`lib/workbench/shell-extensions.tsx`);
 *  - a 会话 | 云端 segmented control: 会话 shows the project and task lists
 *    below, 云端 shows a plain notice that cloud tasks are not available yet
 *    (text only — no dead button);
 *  - 项目 lists the owner's folders; hovering or focusing one opens a flyout to
 *    its right with that folder's courses (click opens the course) and a
 *    "新建文件夹" row. The phone sheet renders the flyout inline, so it opens on
 *    click there. Creating a folder is an inline box: Enter commits, Escape
 *    cancels, an empty name is ignored;
 *  - 最近任务 is the conversation list, newest first (unless the user reordered
 *    it). A chat row is its title and its relative time; only a state worth a
 *    mark replaces the time — a quiet spinner while it runs, a question mark
 *    when the agent asked something and is waiting for the answer, a small
 *    alert when it failed. Long lists reveal one page at a time
 *    (`workspace-paging`), rows drag-reorder against a hairline insertion
 *    line (`workspace-order`), and every row's ⋯ menu renames IN PLACE or
 *    deletes after a confirmation;
 *  - at the foot, the account block. The workspace has no top bar, so its menu
 *    carries language, theme, settings, the project's links, and the host's
 *    own entries (`WorkspaceAccount`).
 *
 * Collapsed, it becomes a 60px icon strip with the same destinations: the mark,
 * the expand button, new task, tab list, plugins + skills, the built-in page
 * glyphs, search, the host's entries, the task-list glyph (which expands the
 * rail into it), and the account avatar. The placeholder entries (定时 and the
 * cloud panel) are omitted from the strip.
 *
 * It folds from its own header — the row with the wordmark — with the same
 * `PaneFoldButton` the conversation and the classroom use. The seam now
 * resizes and nothing else, like the other two.
 */

import {
  Fragment,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
} from 'react';
import {
  BookOpen,
  CalendarClock,
  Clock3,
  Folder,
  Globe2,
  Library,
  LoaderCircle,
  MessageCircleQuestion,
  MessagesSquare,
  PanelsTopLeft,
  Plus,
  Puzzle,
  RefreshCw,
  Search,
  SquareArrowOutUpRight,
  SquarePen,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import { useI18n } from '@/lib/hooks/use-i18n';
import { useBrand } from '@/lib/brand/brand-context';
import type { HomeDiscoveryState } from '@/lib/hooks/use-home-discovery';
import { cn } from '@/lib/utils/cn';
import {
  relativeBucket,
  sessionRowMark,
  type ProHomeSessionItem,
  type SessionRowMarkKind,
} from '@/lib/workbench/pro-home-data';
import {
  EMPTY_PAGES,
  nextPage,
  pageList,
  pagesFor,
  withPages,
  type PageMap,
} from '@/lib/workbench/workspace-paging';
import {
  applyCustomOrder,
  parseOrder,
  reorderIds,
  serializeOrder,
  SESSION_ORDER_STORAGE_KEY,
  type DropTarget,
} from '@/lib/workbench/workspace-order';
import { useTreeDrag, type DragKind } from './use-tree-drag';
import { PaneFoldButton } from './PaneFoldButton';
import { WorkspaceAccountBlock } from './WorkspaceAccount';
import {
  useWorkbenchShellExtensions,
  type WorkbenchShellIcon,
} from '@/lib/workbench/shell-extensions';
import {
  WORKSPACE_BROWSER_VIEW,
  WORKSPACE_COURSES_VIEW,
  WORKSPACE_LIBRARY_VIEW,
} from '@/lib/workbench/workspace-panes';
import { deleteWorkspaceSession } from '@/lib/workbench/workspace-actions';
import { SESSION_TITLE_MAX_LENGTH, workbenchSessionTitle } from '@/lib/workbench/session-title';
import { InlineNameRow, WorkspaceRowMenu } from './workspace-row-controls';
import { shortcutLabel, useIsMac } from '@/lib/workbench/shortcuts';
import type { FolderRecord } from '@/lib/types/folder';
import type { StageListItem } from '@/lib/utils/stage-storage';

/**
 * Rows the task list shows before it pages: the list owns the rail's body,
 * and this is still a window, not a dump.
 */
const SESSION_ROW_LIMIT = 12;

export function WorkspaceRail({
  sessions,
  sessionState,
  onReloadSessions,
  activeSessionId,
  collapsed,
  onToggleCollapsed,
  onOpenSession,
  onNewSession,
  onGoHome,
  onSessionDeleted,
  onRenameSession,
  onOpenSearch,
  onOpenSettings,
  onOpenGuide,
  activeView,
  onOpenView,
  resizeHandle,
  miniResizeHandle,
  fadeIn = true,
  variant = 'rail',
  onCloseDrawer,
  tabCount,
  onOpenTabList,
  onOpenSkills,
  onComingSoon,
  folders,
  courses,
  onOpenCourse,
  onCreateFolder,
}: {
  readonly sessions: readonly ProHomeSessionItem[];
  readonly sessionState: HomeDiscoveryState;
  readonly onReloadSessions: () => void;
  readonly activeSessionId: string | null;
  readonly collapsed: boolean;
  readonly onToggleCollapsed: () => void;
  readonly onOpenSession: (id: string) => void;
  /**
   * A new task in the middle column. Both entries (the primary row and its
   * collapsed glyph) call this ONE handler, and it deliberately does not touch
   * the classroom pane — see `startNewConversation` in the shell.
   */
  readonly onNewSession: () => void;
  /** Back to the bare `/workspace` — the logo, and the shell's own handler. */
  readonly onGoHome: () => void;
  /** The shell drops the deleted chat's pane and URL param, once the server
   *  confirmed the delete. Rows are already gone optimistically down here. */
  readonly onSessionDeleted: (sessionId: string) => void;
  /**
   * Name a task. The shell owns the write (one writer for this row and the
   * pane header both) and answers with a readable message when it is refused.
   */
  readonly onRenameSession: (sessionId: string, title: string) => Promise<string | null>;
  /** Open the global search palette (the shell owns it and its ⌘K). */
  readonly onOpenSearch: () => void;
  /** Open the model/provider settings (the shell owns the dialog: the search opens it too). */
  readonly onOpenSettings: () => void;
  /** Show the first-run guidance again (the account menu's "Getting started"). */
  readonly onOpenGuide?: () => void;
  /**
   * The main-area page on screen (`library`, `courses` or a host page id), or
   * null. Its destination row is marked current.
   */
  readonly activeView: string | null;
  /** Open a main-area page: my courses, the knowledge base, a host page. */
  readonly onOpenView: (view: string) => void;
  /** The width drag, owned by the shell (it writes the CSS variable on the root). */
  readonly resizeHandle: ReactNode;
  /** The folded rail's edge: dragging it outward unfolds the rail. */
  readonly miniResizeHandle?: ReactNode;
  /**
   * Whether the expanded rail fades in as it appears. Off when a drag unfolded
   * it: that is the same gesture continuing under the pointer. Read when the
   * expanded rail mounts and steady for as long as it stays: an entrance
   * animation switched off and on again replays on the element already there.
   */
  readonly fadeIn?: boolean;
  /**
   * `drawer`: the phone's navigation sheet. The same expanded tree, always
   * shown (the rail itself is `md:` only), closing from its header instead of
   * folding, with no width drag and no keyboard-shortcut hints.
   */
  readonly variant?: 'rail' | 'drawer';
  /** The drawer's close button. Required for `variant: 'drawer'`. */
  readonly onCloseDrawer?: () => void;
  /** How many workspace tabs are open; shown beside "标签页" when above zero. */
  readonly tabCount: number;
  /** "标签页" — the shell opens its tab list. */
  readonly onOpenTabList: () => void;
  /** "插件 + 技能" — the shell opens Settings on the skills section. */
  readonly onOpenSkills: () => void;
  /** A placeholder entry (定时) was clicked; the shell decides how to say so. */
  readonly onComingSoon: (label: string) => void;
  /** The owner's project folders, listed under 项目. */
  readonly folders: readonly FolderRecord[];
  /** The owner's courses, grouped into folders by `folderId` in the flyout. */
  readonly courses: readonly StageListItem[];
  /** Open a course from a project's flyout. */
  readonly onOpenCourse: (courseId: string) => void;
  /** Create a folder from the inline box (Enter commits, empty is ignored). */
  readonly onCreateFolder: (name: string) => Promise<void> | void;
}) {
  const drawer = variant === 'drawer';
  const { t } = useI18n();
  const brand = useBrand();

  // ── Row maintenance: rename in place, delete after a question ────────
  // Which row is currently an input: two rows cannot be renamed at once.
  const [renamingSessionId, setRenamingSessionId] = useState<string | null>(null);

  // ── Task source: sessions or the cloud placeholder ───────────────────
  // 会话 is the default; 云端 is a text-only notice until cloud tasks ship.
  const [taskTab, setTaskTab] = useState<'sessions' | 'cloud'>('sessions');

  // ── Projects: which folder flyout is open, and where a new folder is typed ─
  // In the desktop rail a flyout opens on hover/focus; in the drawer (where
  // the flyout is inline) it opens on click. `creatingFolder` says which inline
  // box is open: the section's "+" (root) or a flyout's last row.
  const [openFolderId, setOpenFolderId] = useState<string | null>(null);
  const [creatingFolder, setCreatingFolder] = useState<'root' | 'flyout' | null>(null);
  const folderList = useMemo(
    () => [...(folders ?? [])].sort((a, b) => a.order - b.order),
    [folders],
  );
  const courseList = courses ?? [];

  const closeFlyout = useCallback(() => {
    setOpenFolderId(null);
    setCreatingFolder((current) => (current === 'flyout' ? null : current));
  }, []);

  /**
   * Create a folder and say whether it landed. Resolves `false` on refusal so
   * the inline box can stay open with what was typed rather than vanish; the
   * error itself is toasted here, once.
   */
  const createFolder = useCallback(
    async (name: string): Promise<boolean> => {
      const trimmed = name.trim();
      if (!trimmed) return false;
      try {
        await onCreateFolder(trimmed);
        return true;
      } catch (error) {
        toast.error(
          error instanceof Error && error.message ? error.message : '创建文件夹失败，请重试',
        );
        return false;
      }
    },
    [onCreateFolder],
  );

  // "Search" opens the shell's global search palette (⌘K / Ctrl K), from the
  // expanded rail and the folded strip alike.
  const mac = useIsMac();
  const searchShortcut = shortcutLabel('search', mac);
  const newChatShortcut = shortcutLabel('newChat', mac);

  /*
   * The rail's destinations: the built-in pages, then whatever the host
   * registered (`WorkbenchShellExtensions.navItems`). A host item that renders
   * a page opens it in the main area like the built-ins do; one with a link
   * navigates.
   */
  const extensions = useWorkbenchShellExtensions();
  const viewDestinations: readonly RailDestination[] = [
    {
      id: WORKSPACE_LIBRARY_VIEW,
      testId: 'pro-nav-library',
      label: t('workspace.knowledgeBase.title'),
      icon: Library,
      active: activeView === WORKSPACE_LIBRARY_VIEW,
      onSelect: () => onOpenView(WORKSPACE_LIBRARY_VIEW),
    },
    {
      id: WORKSPACE_COURSES_VIEW,
      testId: 'pro-nav-my-courses',
      label: t('workspace.nav.myCourses'),
      icon: BookOpen,
      active: activeView === WORKSPACE_COURSES_VIEW,
      onSelect: () => onOpenView(WORKSPACE_COURSES_VIEW),
    },
    {
      id: WORKSPACE_BROWSER_VIEW,
      testId: 'pro-nav-browser',
      label: '浏览器',
      icon: Globe2,
      active: activeView === WORKSPACE_BROWSER_VIEW,
      onSelect: () => onOpenView(WORKSPACE_BROWSER_VIEW),
    },
  ];
  const hostDestinations: readonly RailDestination[] = (extensions.navItems ?? []).map((item) => {
    const select = item.onSelect;
    const selectDrawerAction = () => {
      onCloseDrawer?.();
      select?.();
    };
    return {
      id: item.id,
      testId: `pro-nav-host-${item.id}`,
      label: item.label,
      icon: item.icon,
      tag: item.tag,
      ...(item.group ? { group: item.group } : {}),
      active: activeView === item.id,
      href: item.render ? undefined : item.href,
      external: item.external,
      onSelect: item.render
        ? () => onOpenView(item.id)
        : drawer && select
          ? selectDrawerAction
          : select,
    };
  });

  // How many extra pages the list has revealed (see `workspace-paging`);
  // absent means "at rest".
  const [pages, setPages] = useState<PageMap>(EMPTY_PAGES);

  // ── Manual order ─────────────────────────────────────────────────────
  // A per-browser view preference (see `workspace-order`): read once on the
  // client, applied before the list is filtered.
  const [sessionOrder, setSessionOrder] = useState<readonly string[]>(EMPTY_ORDER);
  const [deletedSessionIds, setDeletedSessionIds] = useState<ReadonlySet<string>>(() => new Set());

  useEffect(() => {
    // localStorage does not exist during SSR and reading it while rendering
    // would make the first client paint disagree with the served HTML.
    setSessionOrder(parseOrder(readStored(SESSION_ORDER_STORAGE_KEY)));
  }, []);

  const orderedSessions = useMemo(
    () =>
      applyCustomOrder(sessions, sessionOrder).filter((item) => !deletedSessionIds.has(item.id)),
    [deletedSessionIds, sessions, sessionOrder],
  );

  const deleteSession = useCallback(
    async (sessionId: string) => {
      setDeletedSessionIds((current) => new Set(current).add(sessionId));
      try {
        const result = await deleteWorkspaceSession(sessionId);
        if (!result.deleted) throw new Error('session was not found');
        onReloadSessions();
        // The delete landed: if this was the open chat, the shell drops its
        // pane and URL param now (not optimistically — a failed delete must
        // leave everything exactly where it was, with the row restored).
        onSessionDeleted(sessionId);
      } catch {
        setDeletedSessionIds((current) => {
          const next = new Set(current);
          next.delete(sessionId);
          return next;
        });
        toast.error(t('workspace.deleteFailed'));
      }
    },
    [onReloadSessions, onSessionDeleted, t],
  );

  const openPage = useCallback((id: string, items: readonly unknown[], initial: number) => {
    setPages((current) =>
      withPages(current, id, nextPage(items, pagesFor(current, id), { initial })),
    );
  }, []);

  // ── Drag to reorder ──────────────────────────────────────────────────
  // The rail wires events and renders; every decision about the resulting
  // sequence is made by the pure module. A drop is always expressed relative
  // to a concrete neighbour.
  const handleReorder = useCallback(
    (_kind: DragKind, dragId: string, target: DropTarget) => {
      const next = reorderIds(
        orderedSessions.map((session) => session.id),
        dragId,
        target,
      );
      setSessionOrder(next);
      writeStoredOrder(SESSION_ORDER_STORAGE_KEY, next);
    },
    [orderedSessions],
  );

  // Chats are never filed: a drop onto a folder cannot happen in this list.
  const drag = useTreeDrag({ onReorder: handleReorder, onMoveToFolder: () => {} });

  /**
   * The keyboard's version of the same gesture: Alt+↑/↓ on a focused row moves
   * it past its neighbour *in the list it is displayed in*, which is what the
   * user can see. React keys rows by id, so the focused button survives the
   * move and focus travels with it.
   */
  const moveWithKeyboard = useCallback(
    (kind: DragKind, id: string, siblings: readonly string[], delta: -1 | 1) => {
      const index = siblings.indexOf(id);
      if (index < 0) return;
      const neighbour = siblings[index + delta];
      if (!neighbour) return;
      handleReorder(kind, id, delta < 0 ? { before: neighbour } : { after: neighbour });
    },
    [handleReorder],
  );

  /**
   * What a collapsed glyph says it will do — BOTH halves of it. Naming only the
   * destination ("chat") hid the fact that the press also reopens the rail,
   * which is the one thing a reader of a 60px strip needs to be told.
   */
  const expandLabel = (section: string) => t('workspace.expandNavInto', { section });

  if (collapsed && !drawer) {
    return (
      <nav
        data-testid="pro-nav-rail-mini"
        aria-label={t('workspace.navAria')}
        className="ws-rail ws-mini relative z-10 hidden h-full shrink-0 flex-col items-center md:flex"
      >
        <div className="flex shrink-0 flex-col items-center gap-1 pb-2 pt-3">
          <HomeLink testId="pro-nav-home-mini" onGoHome={onGoHome} className="mb-1 p-1">
            <img
              src={brand.markSrc}
              alt=""
              aria-hidden="true"
              className="size-7 shrink-0 object-contain"
            />
          </HomeLink>
          {/* The expanded header's fold keeps its slot's meaning here: the one
              control that brings the rail back as it was. */}
          <PaneFoldButton
            testId="pro-nav-expand"
            label={t('workspace.expandNav')}
            direction="right"
            expanded={false}
            className="ws-mini-btn"
            onClick={onToggleCollapsed}
          />
          <button
            type="button"
            data-testid="pro-workspace-new-session-mini"
            onClick={onNewSession}
            aria-keyshortcuts={newChatShortcut.aria}
            aria-label="新建任务"
            title="新建任务"
            className="ws-mini-btn"
          >
            <SquarePen className="size-[18px]" aria-hidden="true" />
          </button>
          <button
            type="button"
            data-testid="pro-nav-tabs-mini"
            onClick={onOpenTabList}
            aria-label="标签页"
            title="标签页"
            className="ws-mini-btn"
          >
            <PanelsTopLeft className="size-[18px]" aria-hidden="true" />
          </button>
          <button
            type="button"
            data-testid="pro-nav-skills-mini"
            onClick={onOpenSkills}
            aria-label="插件 + 技能"
            title="插件 + 技能"
            className="ws-mini-btn"
          >
            <Puzzle className="size-[18px]" aria-hidden="true" />
          </button>
        </div>
        <div className="ws-mini-rule" aria-hidden="true" />
        <div className="flex flex-col items-center gap-1 py-2">
          {viewDestinations.map((item) => (
            <RailDestinationButton key={item.id} item={item} mini />
          ))}
          <button
            type="button"
            data-testid="pro-nav-search-mini"
            onClick={onOpenSearch}
            aria-label={t('workspace.nav.search')}
            title={t('workspace.nav.search')}
            className="ws-mini-btn"
          >
            <Search className="size-[18px]" aria-hidden="true" />
          </button>
          {hostDestinations.map((item) => (
            <RailDestinationButton key={item.id} item={item} mini />
          ))}
        </div>
        <div className="ws-mini-rule" aria-hidden="true" />
        <div className="flex flex-1 flex-col items-center gap-1 py-2">
          {/* The task list is a destination too: its glyph reopens the rail. */}
          <button
            type="button"
            data-testid="pro-nav-mini-sessions"
            onClick={onToggleCollapsed}
            aria-label={expandLabel('最近任务')}
            title={expandLabel('最近任务')}
            aria-current={activeSessionId ? 'true' : undefined}
            aria-expanded={false}
            className="ws-mini-btn"
          >
            <MessagesSquare className="size-[18px]" aria-hidden="true" />
          </button>
        </div>
        <div
          aria-label={t('workspace.utilitiesAria')}
          data-testid="pro-rail-utilities-mini"
          className="flex shrink-0 flex-col items-center pb-3.5 pt-2"
        >
          <WorkspaceAccountBlock mini onOpenSettings={onOpenSettings} onOpenGuide={onOpenGuide} />
        </div>
        {miniResizeHandle}
      </nav>
    );
  }

  /** One project row, with its flyout of courses and the inline new-folder box. */
  const renderFolderRow = (folder: FolderRecord) => {
    const isOpen = openFolderId === folder.id;
    const folderCourses = courseList.filter((course) => course.folderId === folder.id);
    const createInFlyout = async (name: string) => {
      const created = await createFolder(name);
      if (created) setCreatingFolder(null);
    };
    return (
      <div
        key={folder.id}
        data-testid={`pro-nav-project-${folder.id}`}
        className="wsc-project"
        onMouseEnter={drawer ? undefined : () => setOpenFolderId(folder.id)}
        onMouseLeave={
          drawer
            ? undefined
            : () => {
                // While a folder name is being typed in the flyout, moving the
                // pointer away must not take the box with it.
                if (creatingFolder === 'flyout' && isOpen) return;
                if (openFolderId === folder.id) closeFlyout();
              }
        }
        onFocus={
          drawer
            ? undefined
            : () => {
                // Keyboard focus opens the flyout: it is the next Tab stop.
                setOpenFolderId(folder.id);
              }
        }
        onBlur={
          drawer
            ? undefined
            : (event) => {
                if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
                if (openFolderId === folder.id) closeFlyout();
              }
        }
        onKeyDown={(event) => {
          if (event.key !== 'Escape' || !isOpen) return;
          event.preventDefault();
          event.stopPropagation();
          closeFlyout();
          // The flyout is gone; put focus back on the row that opened it.
          event.currentTarget.querySelector('button')?.focus();
        }}
      >
        <button
          type="button"
          data-testid={`pro-nav-project-open-${folder.id}`}
          aria-expanded={isOpen}
          onClick={() => {
            if (drawer) {
              // In the drawer the flyout is inline, so click is the gesture.
              if (isOpen) closeFlyout();
              else setOpenFolderId(folder.id);
            } else {
              setOpenFolderId(folder.id);
            }
          }}
          className="wsc-nav-item"
        >
          <Folder aria-hidden="true" />
          <span className="wsc-nav-label">{folder.name}</span>
        </button>
        {isOpen ? (
          <div
            data-testid={`pro-nav-project-flyout-${folder.id}`}
            className="wsc-flyout"
            role="group"
            aria-label={folder.name}
          >
            <div className="wsc-flyout-label">{folder.name}</div>
            {folderCourses.map((course) => (
              <button
                key={course.id}
                type="button"
                data-testid={`pro-nav-project-course-${course.id}`}
                onClick={() => onOpenCourse(course.id)}
                className="wsc-flyout-item"
              >
                <BookOpen aria-hidden="true" />
                <span>{course.name}</span>
              </button>
            ))}
            {creatingFolder === 'flyout' ? (
              <NewFolderInput onSubmit={createInFlyout} onCancel={() => setCreatingFolder(null)} />
            ) : (
              <button
                type="button"
                data-testid="pro-nav-new-folder-flyout"
                onClick={() => setCreatingFolder('flyout')}
                className="wsc-flyout-item"
              >
                <Plus aria-hidden="true" />
                <span>新建文件夹</span>
              </button>
            )}
          </div>
        ) : null}
      </div>
    );
  };

  const renderSessionRow = (session: (typeof orderedSessions)[number]) => {
    const label = workbenchSessionTitle(session) ?? t('workspace.untitledSession');
    // Being renamed: the row IS the input, in place.
    if (session.id === renamingSessionId) {
      return (
        <InlineNameRow
          key={session.id}
          testId={`pro-nav-session-rename-${session.id}`}
          // The stored name only. An unnamed chat opens EMPTY, with its derived
          // title as the placeholder, so the box says what it will fall back to
          // rather than pre-filling a whole first message to delete.
          initialName={session.title ?? ''}
          placeholder={label}
          ariaLabel={t('workspace.renameSession')}
          maxLength={SESSION_TITLE_MAX_LENGTH}
          // Unlike a course or a folder, a chat may be left nameless: clearing
          // the box drops the override and the derived title comes back.
          allowEmpty
          inputClassName="ws-chat-name"
          onSubmit={(name) => onRenameSession(session.id, name)}
          onClose={() => setRenamingSessionId(null)}
        />
      );
    }
    const mark = sessionRowMark(session);
    return (
      <RailRow
        key={session.id}
        testId={`pro-nav-session-${session.id}`}
        label={label}
        // Lighter than a course row, and lighter than it used to be:
        // a chat is a trace of process, so the list reads as a
        // time-ordered stream of ticks rather than a shelf.
        rowClassName="ws-chat-row"
        labelClassName="ws-chat-name"
        active={session.id === activeSessionId}
        dragProps={drag.rowProps('session', session.id)}
        dragging={drag.dragId === session.id}
        dropEdge={drag.indicator?.rowId === session.id ? drag.indicator.edge : null}
        onMove={(delta) =>
          moveWithKeyboard(
            'session',
            session.id,
            orderedSessions.map((item) => item.id),
            delta,
          )
        }
        // A chat at rest shows when it last moved. Only a state the teacher
        // has to notice replaces the time, one at a time: a quiet spinner
        // while it runs, a question mark while the agent waits on their
        // answer, an alert when it failed. A run that finished while the
        // teacher was elsewhere simply returns to rest.
        meta={mark === null ? relativeLabel(session.updatedAt || session.createdAt, t) : null}
        statusMark={mark === null ? null : <SessionRowMark session={session} mark={mark} />}
        onClick={() => onOpenSession(session.id)}
        trailing={
          <WorkspaceRowMenu
            testId={`pro-nav-more-session-${session.id}`}
            label={label}
            onRename={() => setRenamingSessionId(session.id)}
            onDelete={() => deleteSession(session.id)}
          />
        }
      />
    );
  };

  return (
    <nav
      data-testid={drawer ? 'pro-nav-drawer' : 'pro-nav-rail'}
      data-variant={drawer ? 'drawer' : undefined}
      aria-label={t('workspace.navAria')}
      // `z-10`: the resize handle straddles the rail's right edge, and the
      // panes are later positioned siblings — without a stacking order the
      // canvas paints over the handle and swallows the drag.
      className={cn(
        'ws-rail relative z-10 h-full shrink-0 flex-col',
        drawer ? 'flex w-full' : 'hidden md:flex',
        fadeIn && 'ws-enter-rail',
      )}
      style={drawer ? undefined : { width: 'var(--ws-rail-w)' }}
    >
      <div className="flex h-14 shrink-0 items-center gap-2 pl-4 pr-3">
        {/* The wordmark is the way home: back to the bare workspace. */}
        <HomeLink testId="pro-nav-home" onGoHome={onGoHome} className="-ml-1.5 px-1.5 py-1">
          <img
            src={brand.logoSrc}
            alt=""
            aria-hidden="true"
            className="ws-wordmark h-[22px] w-auto max-w-[128px] shrink-0"
          />
        </HomeLink>
        {/* THE rail's header, and therefore where the rail folds — the same
            button, in the same place, that the conversation and the classroom
            fold from. The seam only resizes. */}
        {drawer ? (
          <button
            type="button"
            data-testid="pro-nav-drawer-close"
            onClick={onCloseDrawer}
            aria-label={t('workspace.mobile.closeMenu')}
            className="ws-quiet ml-auto grid size-11 place-items-center rounded-lg"
          >
            <X className="size-5" aria-hidden="true" />
          </button>
        ) : (
          <PaneFoldButton
            testId="pro-nav-collapse"
            label={t('workspace.collapseNav')}
            direction="left"
            expanded
            className="ml-auto"
            onClick={onToggleCollapsed}
          />
        )}
      </div>

      {/* Primary navigation: the app's verbs first, then the pages, then host
          entries. The container keeps the old destinations test hook. */}
      <div className="wsc-nav shrink-0" data-testid="pro-nav-destinations">
        <button
          type="button"
          data-testid="pro-workspace-new-session"
          onClick={onNewSession}
          aria-keyshortcuts={drawer ? undefined : newChatShortcut.aria}
          className="wsc-nav-item"
        >
          <SquarePen aria-hidden="true" />
          <span className="wsc-nav-label">新建任务</span>
          {drawer ? null : (
            <kbd
              data-testid="pro-workspace-new-session-shortcut"
              className="ws-kbd"
              aria-hidden="true"
            >
              {newChatShortcut.label}
            </kbd>
          )}
        </button>
        <button
          type="button"
          data-testid="pro-nav-tabs"
          onClick={onOpenTabList}
          className="wsc-nav-item"
        >
          <PanelsTopLeft aria-hidden="true" />
          <span className="wsc-nav-label">标签页</span>
          {tabCount > 0 ? (
            <span
              data-testid="pro-nav-tab-count"
              className="shrink-0 text-[11.5px] tabular-nums text-[color:var(--ws-ink-mute)]"
            >
              {tabCount}
            </span>
          ) : null}
        </button>
        <button
          type="button"
          data-testid="pro-nav-skills"
          onClick={onOpenSkills}
          className="wsc-nav-item"
        >
          <Puzzle aria-hidden="true" />
          <span className="wsc-nav-label">插件 + 技能</span>
        </button>
        <button
          type="button"
          data-testid="pro-nav-scheduled"
          onClick={() => onComingSoon('定时')}
          className="wsc-nav-item"
        >
          <CalendarClock aria-hidden="true" />
          <span className="wsc-nav-label">定时</span>
          <span className="wsc-nav-soon">即将上线</span>
        </button>
        {viewDestinations.map((item) => (
          <RailDestinationButton key={item.id} item={item} />
        ))}
        <button
          type="button"
          data-testid="pro-nav-search"
          onClick={onOpenSearch}
          aria-keyshortcuts={drawer ? undefined : searchShortcut.aria}
          className="wsc-nav-item"
        >
          <Search aria-hidden="true" />
          <span className="wsc-nav-label">{t('workspace.nav.search')}</span>
          {drawer ? null : (
            <kbd data-testid="pro-nav-search-shortcut" className="ws-kbd" aria-hidden="true">
              {searchShortcut.label}
            </kbd>
          )}
        </button>
        {hostDestinations.map((item, index) => {
          const showGroup =
            Boolean(item.group) && item.group !== hostDestinations[index - 1]?.group;
          return (
            <Fragment key={item.id}>
              {showGroup ? (
                <div className="ws-nav-group" aria-hidden="true">
                  {item.group}
                </div>
              ) : null}
              <RailDestinationButton item={item} />
            </Fragment>
          );
        })}
      </div>

      {/* 会话 | 云端: sessions own the lists below; cloud is a notice only. */}
      <div
        className="wsc-seg shrink-0"
        role="group"
        aria-label="任务来源"
        data-testid="pro-nav-task-source"
      >
        <button
          type="button"
          className="wsc-seg-btn"
          aria-pressed={taskTab === 'sessions'}
          onClick={() => setTaskTab('sessions')}
        >
          会话
        </button>
        <button
          type="button"
          className="wsc-seg-btn"
          aria-pressed={taskTab === 'cloud'}
          onClick={() => setTaskTab('cloud')}
        >
          云端
        </button>
      </div>

      {taskTab === 'cloud' ? (
        <div className="wsc-cloud" data-testid="pro-nav-cloud">
          <p>云端任务即将上线</p>
        </div>
      ) : (
        <>
          {/* 项目: folders; each row's flyout lists the courses filed under it. */}
          <div className="wsc-section shrink-0" data-testid="pro-nav-projects-heading">
            <span>项目</span>
            <button
              type="button"
              data-testid="pro-nav-new-folder"
              aria-label="新建文件夹"
              title="新建文件夹"
              onClick={() => {
                setOpenFolderId(null);
                setCreatingFolder((current) => (current === 'root' ? null : 'root'));
              }}
              className="wsc-section-action"
            >
              <Plus aria-hidden="true" />
            </button>
          </div>
          <div
            className="wsc-projects shrink-0"
            data-drawer={drawer ? 'true' : undefined}
            data-testid="pro-nav-projects"
          >
            {folderList.length === 0 ? (
              <p className="wsc-flyout-empty">还没有项目</p>
            ) : (
              folderList.map(renderFolderRow)
            )}
            {creatingFolder === 'root' ? (
              <NewFolderInput
                onSubmit={async (name) => {
                  const created = await createFolder(name);
                  if (created) setCreatingFolder(null);
                }}
                onCancel={() => setCreatingFolder(null)}
              />
            ) : null}
          </div>

          {/* 最近任务: its heading stays outside the scroller so it stays put
              while the list scrolls. Reload asks the shell to refetch. */}
          <div className="wsc-section shrink-0" data-testid="pro-nav-list-heading">
            <span>最近任务</span>
            <button
              type="button"
              data-testid="pro-nav-reload-sessions"
              aria-label="刷新最近任务"
              title="刷新最近任务"
              onClick={onReloadSessions}
              className="wsc-section-action"
            >
              <RefreshCw aria-hidden="true" />
            </button>
          </div>

          <div
            data-testid="pro-nav-list"
            className="ws-scroll flex min-h-0 flex-1 flex-col overflow-y-auto px-2 pb-2 pt-0.5"
          >
            <RailList
              id="sessions"
              title="最近任务"
              count={sessions.length}
              state={sessionState}
              emptyLabel={t('workspace.sessionsEmpty')}
              onRetry={onReloadSessions}
            >
              <PagedRows
                id="sessions"
                items={orderedSessions}
                initial={SESSION_ROW_LIMIT}
                pages={pagesFor(pages, 'sessions')}
                onMore={() => openPage('sessions', orderedSessions, SESSION_ROW_LIMIT)}
                render={(session) => renderSessionRow(session)}
              />
            </RailList>
          </div>
        </>
      )}

      {/* The account block: who is here, and the menu with everything a top
          bar would otherwise carry (language, theme, settings, the project's
          links, and the host's own entries). */}
      <div
        className="ws-rail-foot shrink-0 px-2.5 pb-2.5 pt-2"
        aria-label={t('workspace.utilitiesAria')}
        data-testid="pro-rail-utilities"
      >
        <WorkspaceAccountBlock onOpenSettings={onOpenSettings} onOpenGuide={onOpenGuide} />
      </div>

      {drawer ? null : resizeHandle}
    </nav>
  );
}

/* ── Folder creation ──────────────────────────────────────────────────── */

/**
 * The inline new-folder box shared by the section's "+" and a flyout's last
 * row. Enter commits; Escape cancels before the flyout behind it hears the key;
 * an empty name is ignored (there is nothing to create, so nothing happens).
 * The box owns its draft so a refused name stays in front of the user to fix.
 */
function NewFolderInput({
  onSubmit,
  onCancel,
}: {
  readonly onSubmit: (name: string) => Promise<void>;
  readonly onCancel: () => void;
}) {
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    if (busy) return;
    const trimmed = name.trim();
    if (!trimmed) return;
    setBusy(true);
    try {
      await onSubmit(trimmed);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="wsc-inline-input">
      <input
        autoFocus
        value={name}
        onChange={(event) => setName(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault();
            void submit();
          } else if (event.key === 'Escape') {
            event.preventDefault();
            event.stopPropagation();
            onCancel();
          }
        }}
        placeholder="文件夹名称"
        aria-label="新建文件夹"
        disabled={busy}
      />
    </div>
  );
}

/* ── Rail lists ───────────────────────────────────────────────────────── */

/**
 * The task list, without a head of its own: the three states a list can be
 * in before it has any rows to show. `count` is read, not
 * rendered — it is how this component knows the list is empty.
 */
function RailList({
  id,
  title,
  state,
  count,
  emptyLabel,
  onRetry,
  children,
}: {
  readonly id: string;
  /** Names the region for assistive tech. */
  readonly title: string;
  readonly state: HomeDiscoveryState;
  readonly count: number;
  readonly emptyLabel: string;
  readonly onRetry: () => void;
  readonly children: ReactNode;
}) {
  const { t } = useI18n();
  const empty = count === 0;

  return (
    <section data-testid={`pro-nav-section-${id}`} aria-label={title} className="flex flex-col">
      <div className="space-y-px pb-1">
        {children}
        {empty && state === 'loading' ? (
          <div className="flex h-8 items-center gap-2 px-2">
            <span className="ws-skeleton h-2 w-24 animate-pulse rounded-full" />
          </div>
        ) : null}
        {empty && state === 'ready' ? <RailEmpty label={emptyLabel} /> : null}
        {empty && state === 'error' ? (
          <button
            type="button"
            onClick={onRetry}
            className="ws-row flex h-8 w-full items-center gap-1.5 px-2 text-left text-[12px]"
          >
            <span className="min-w-0 flex-1 truncate">{t('workspace.loadFailed')}</span>
            <RefreshCw className="size-3 shrink-0 opacity-60" aria-hidden="true" />
            <span className="sr-only">{t('workspace.retry')}</span>
          </button>
        ) : null}
      </div>
    </section>
  );
}

function RailEmpty({ label }: { readonly label: string }) {
  return <p className="px-2 py-1.5 text-[12px] text-[color:var(--ws-ink-mute)]">{label}</p>;
}

/**
 * A list that reveals itself one page at a time.
 *
 * The arithmetic — how many rows are visible, how many the next press adds,
 * whether a collapse control belongs beside it — is `workspace-paging`'s; this
 * only renders it. Page counts are owned by the caller and keyed by `id`, so
 * every paged list in the rail shares one map instead of inventing its own
 * state.
 *
 * It composes with the two things around it because it touches neither:
 *  - SEARCH filters the array before it arrives here, and the caller resets
 *    every page count when a query changes, so a page window is never a window
 *    onto a list the user has since replaced;
 *  - DRAG-REORDER writes the full flat sequence through `workspace-order`, and
 *    the keyboard move walks the whole sub-list, not the visible slice — so a
 *    row can be moved past the window's edge, exactly as it could past the old
 *    cap, and the persisted order is never a function of what was on screen.
 */
function PagedRows<T>({
  id,
  items,
  initial,
  pages,
  onMore,
  render,
}: {
  readonly id: string;
  readonly items: readonly T[];
  readonly initial: number;
  readonly pages: number;
  readonly onMore: () => void;
  readonly render: (item: T) => ReactNode;
}) {
  const { visible, nextCount } = pageList(items, pages, { initial });
  // The next page loads as the list's end scrolls into view, as in any chat
  // app's history: no "show more" / "show less" controls to read or press.
  const sentinel = useRef<HTMLDivElement>(null);
  const more = useRef(onMore);
  useLayoutEffect(() => {
    more.current = onMore;
  });
  useEffect(() => {
    const node = sentinel.current;
    if (!node || nextCount === 0) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) more.current();
      },
      { rootMargin: '0px 0px 160px 0px' },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [nextCount, visible.length]);

  return (
    <>
      {visible.map(render)}
      {nextCount > 0 ? (
        <div
          ref={sentinel}
          data-testid={`pro-nav-more-sentinel-${id}`}
          aria-hidden="true"
          className="h-px"
        />
      ) : null}
    </>
  );
}

function RailRow({
  testId,
  label,
  meta,
  metaTestId,
  statusMark,
  trailing,
  rowClassName,
  labelClassName,
  active = false,
  onClick,
  dragProps,
  dragging = false,
  dropEdge = null,
  onMove,
}: {
  readonly testId?: string;
  readonly label: string;
  readonly meta?: string | null;
  readonly metaTestId?: string;
  /** A state worth a mark (running, failed), in the metadata's place. */
  readonly statusMark?: ReactNode;
  readonly trailing?: ReactNode;
  readonly rowClassName?: string;
  readonly labelClassName?: string;
  readonly active?: boolean;
  /** Absent: the row is shown but cannot be acted on (`aria-disabled`). */
  readonly onClick?: () => void;
  /** `useTreeDrag`'s row hooks — data attributes plus the pointer-down. */
  readonly dragProps?: Record<string, unknown>;
  readonly dragging?: boolean;
  readonly dropEdge?: 'before' | 'after' | null;
  /** Alt+↑/↓, the keyboard's version of the drag. */
  readonly onMove?: (delta: -1 | 1) => void;
}) {
  return (
    // The row is a button; `trailing` (a menu) is a sibling, not a child, so
    // the markup never nests one button inside another.
    <div
      {...(dragProps as ComponentProps<'div'> | undefined)}
      className={cn(
        'ws-row-wrap group relative flex items-center',
        // Only a row that HAS an action hides its metadata to make room for it.
        trailing && 'ws-row-wrap-actionable',
        dragging && 'ws-row-dragging',
        dropEdge === 'before' && 'ws-drop-before',
        dropEdge === 'after' && 'ws-drop-after',
      )}
    >
      <button
        type="button"
        onClick={onClick}
        onKeyDown={(event) => {
          // Alt, so the arrows keep moving the caret / the focus ring for
          // everyone who is merely reading the tree.
          if (!onMove || !event.altKey) return;
          if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
          event.preventDefault();
          onMove(event.key === 'ArrowUp' ? -1 : 1);
        }}
        data-testid={testId}
        title={label}
        aria-current={active ? 'page' : undefined}
        aria-disabled={onClick ? undefined : true}
        className={cn(
          'ws-row flex min-w-0 flex-1 items-center px-2 text-left',
          // NO flex gap: `.ws-row-meta`'s margin is the only space after the name.
          'ws-tree-row',
          rowClassName,
          active && 'ws-row-active',
        )}
      >
        <span className="min-w-0 flex-1">
          <span className={cn('block truncate', labelClassName ?? 'text-[13px]')}>{label}</span>
        </span>
        {meta ? (
          <span data-testid={metaTestId} className="ws-row-meta shrink-0">
            {meta}
          </span>
        ) : null}
        {statusMark ? (
          <span className="ws-row-meta ws-row-status shrink-0">{statusMark}</span>
        ) : null}
      </button>
      {trailing ? (
        // Its own pointer semantics — a press here opens the menu, it never
        // starts a drag.
        <div data-ws-no-drag="true" className="ws-row-trailing absolute right-1">
          {trailing}
        </div>
      ) : null}
    </div>
  );
}
/* ── Destinations ─────────────────────────────────────────────────────── */

interface RailDestination {
  readonly id: string;
  readonly testId: string;
  readonly label: string;
  readonly icon: WorkbenchShellIcon;
  readonly active: boolean;
  readonly tag?: string;
  readonly group?: string;
  readonly href?: string;
  readonly external?: boolean;
  readonly onSelect?: () => void;
}

/**
 * One destination row (or, folded, one glyph): a page in the main area, or a
 * link out. The current page is marked `aria-current` and raised.
 */
function RailDestinationButton({
  item,
  mini = false,
}: {
  readonly item: RailDestination;
  readonly mini?: boolean;
}) {
  const Icon = item.icon;
  const className = mini ? cn('ws-mini-btn', item.active && 'ws-mini-on') : 'wsc-nav-item';
  const content = mini ? (
    <Icon className="size-[18px]" aria-hidden />
  ) : (
    <>
      <Icon aria-hidden />
      <span className="wsc-nav-label">{item.label}</span>
      {item.tag ? <span className="wsc-nav-soon">{item.tag}</span> : null}
      {/* A link that leaves the shell says so, as the account menu's links do. */}
      {item.href && item.external ? (
        <SquareArrowOutUpRight className="size-3 shrink-0 opacity-50" aria-hidden />
      ) : null}
    </>
  );
  if (item.href && !item.onSelect) {
    return (
      <a
        href={item.href}
        data-testid={item.testId}
        aria-label={mini ? item.label : undefined}
        title={mini ? item.label : undefined}
        className={className}
        {...(item.external ? { target: '_blank', rel: 'noopener noreferrer' } : {})}
      >
        {content}
      </a>
    );
  }
  return (
    <button
      type="button"
      data-testid={item.testId}
      onClick={item.onSelect}
      aria-current={item.active ? 'page' : undefined}
      aria-label={mini ? item.label : undefined}
      title={mini ? item.label : undefined}
      className={className}
    >
      {content}
    </button>
  );
}

/**
 * The wordmark, as the way back to a bare `/workspace`.
 *
 * A real `<a>`, so the browser's own middle-click and ⌘-click still open a new
 * tab; a plain left click is intercepted and handed to the shell, which drops
 * `?session=` and `?course=` without a document load.
 */
function HomeLink({
  testId,
  onGoHome,
  className,
  children,
}: {
  readonly testId: string;
  readonly onGoHome: () => void;
  readonly className?: string;
  readonly children: ReactNode;
}) {
  const { t } = useI18n();
  return (
    <a
      href="/workspace"
      data-testid={testId}
      aria-label={t('workspace.homeAria')}
      title={t('workspace.homeAria')}
      onClick={(event: ReactMouseEvent<HTMLAnchorElement>) => {
        if (event.button !== 0) return;
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        onGoHome();
      }}
      className={cn('ws-home inline-flex shrink-0 items-center', className)}
    >
      {children}
    </a>
  );
}

/* ── Persisted view preferences ───────────────────────────────────────── */

const EMPTY_ORDER: readonly string[] = [];

function readStored(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    // Private mode, or storage disabled by policy: no preference, no crash.
    return null;
  }
}

function writeStored(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // The change still took effect in this session; it just will not survive.
  }
}

function writeStoredOrder(key: string, order: readonly string[]): void {
  writeStored(key, serializeOrder(order));
}

function SessionRowMark({
  session,
  mark,
}: {
  readonly session: ProHomeSessionItem;
  readonly mark: SessionRowMarkKind;
}) {
  const { t } = useI18n();
  switch (mark) {
    case 'running':
      return (
        <LoaderCircle
          role="img"
          aria-label={t(`workspace.sessionStatus.${session.status}`)}
          data-testid={`pro-nav-session-running-${session.id}`}
          className="ws-spin-live"
        />
      );
    case 'queued':
      return (
        <span
          role="img"
          aria-label={t('workspace.sessionStatus.queued')}
          title={t('workspace.sessionStatus.queued')}
          data-testid={`pro-nav-session-queued-${session.id}`}
          className="ws-row-queued"
        >
          <Clock3 className="size-3.5" aria-hidden="true" />
        </span>
      );
    case 'awaiting':
      return (
        <span
          role="img"
          aria-label={t('workspace.sessionStatus.awaitingAnswer')}
          title={t('workspace.sessionStatus.awaitingAnswer')}
          data-testid={`pro-nav-session-awaiting-${session.id}`}
          className="ws-row-ask"
        >
          <MessageCircleQuestion className="size-3.5" aria-hidden="true" />
        </span>
      );
    case 'failed':
      return (
        <span
          role="img"
          aria-label={t('workspace.sessionStatus.failed')}
          title={t('workspace.sessionStatus.failed')}
          data-testid={`pro-nav-session-failed-${session.id}`}
          className="ws-row-fail"
        >
          {t('workspace.sessionStatus.failed')}
        </span>
      );
  }
}

/** Bucket → locale copy. The bucketing itself lives in `pro-home-data`, tested. */
function relativeLabel(
  timestamp: number,
  t: (key: string, options?: Record<string, unknown>) => string,
): string | null {
  const bucket = relativeBucket(timestamp, Date.now());
  if (!bucket) return null;
  switch (bucket.unit) {
    case 'now':
      return t('workspace.time.justNow');
    case 'minutes':
      return t('workspace.time.minutesAgo', { count: bucket.count });
    case 'hours':
      return t('workspace.time.hoursAgo', { count: bucket.count });
    case 'days':
      return t('workspace.time.daysAgo', { count: bucket.count });
    case 'date':
      return new Date(bucket.at).toLocaleDateString();
  }
}
