'use client';

/**
 * The new-tab page: what a tab shows when it has no page and nothing else open.
 *
 * It is a browser's blank tab, not a landing page. One field takes a URL or a
 * search; under it are the few places a tab can be sent from. What a tile does
 * is the shell's business — this component only says which tile was used.
 *
 * Which tiles are on the page is a preference (a teacher who never opens the
 * course library takes it off), so it lives in localStorage and is applied in a
 * layout effect: the server cannot read it, and reading it during render would
 * be a hydration mismatch.
 */

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  AppWindow,
  BookOpen,
  Ellipsis,
  FolderOpen,
  LayoutTemplate,
  MessageSquarePlus,
  Pin,
  RotateCcw,
  Search,
  ShieldCheck,
  Terminal,
  Video,
  type LucideIcon,
} from 'lucide-react';
import { normalizeBrowserUrl } from '@/lib/workbench/workspace-panes';

export interface WorkspaceNewTabActions {
  readonly onOpenUrl: (url: string) => void;
  /** The field held something that is not a URL: the shell's global search. */
  readonly onSearch: (query: string) => void;
  readonly onStartChat: () => void;
  readonly onOpenFiles: () => void;
  readonly onOpenCourses: () => void;
  /** A tile whose feature this deployment does not have yet. */
  readonly onComingSoon: (label: string) => void;
}

interface NewTabTile {
  readonly id: string;
  readonly label: string;
  readonly hint: string;
  readonly icon: LucideIcon;
  /** Not built yet: it can be tried, and says so, but it cannot be pinned. */
  readonly soon?: boolean;
  readonly run: (actions: WorkspaceNewTabActions) => void;
}

const TILES: readonly NewTabTile[] = [
  {
    id: 'chat',
    label: '启动聊天',
    hint: '回到首页，开始一段对话',
    icon: MessageSquarePlus,
    run: (actions) => actions.onStartChat(),
  },
  {
    id: 'files',
    label: '文件',
    hint: '知识库里的课件与素材',
    icon: FolderOpen,
    run: (actions) => actions.onOpenFiles(),
  },
  {
    id: 'courses',
    label: '我的课程',
    hint: '课程库与文件夹',
    icon: BookOpen,
    run: (actions) => actions.onOpenCourses(),
  },
  {
    id: 'search',
    label: '搜索',
    hint: '会话、课程、素材一起找',
    icon: Search,
    run: (actions) => actions.onSearch(''),
  },
  {
    id: 'terminal',
    label: '变更与终端',
    hint: '代码变更与命令行',
    icon: Terminal,
    soon: true,
    run: (actions) => actions.onComingSoon('变更与终端'),
  },
  {
    id: 'site',
    label: '网站',
    hint: '生成并发布一个站点',
    icon: AppWindow,
    soon: true,
    run: (actions) => actions.onComingSoon('网站'),
  },
  {
    id: 'video',
    label: '视频',
    hint: '生成一段视频',
    icon: Video,
    soon: true,
    run: (actions) => actions.onComingSoon('视频'),
  },
  {
    id: 'app',
    label: '轻应用',
    hint: '做一个可以交互的小应用',
    icon: LayoutTemplate,
    soon: true,
    run: (actions) => actions.onComingSoon('轻应用'),
  },
  {
    id: 'review',
    label: '审查',
    hint: '检查代码变更',
    icon: ShieldCheck,
    soon: true,
    run: (actions) => actions.onComingSoon('审查'),
  },
];

const DEFAULT_PINS: readonly string[] = ['chat', 'files', 'courses', 'search'];
const PINS_STORAGE_KEY = 'openmaic:workspace:newtab-pins:v1';

const PINNABLE = new Set(TILES.filter((tile) => !tile.soon).map((tile) => tile.id));

/** The stored pins, or null when there are none to trust. */
function readPins(): readonly string[] | null {
  try {
    const raw = window.localStorage.getItem(PINS_STORAGE_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return null;
    return [
      ...new Set(parsed.filter((id): id is string => typeof id === 'string' && PINNABLE.has(id))),
    ];
  } catch {
    return null;
  }
}

function writePins(pins: readonly string[]): void {
  try {
    window.localStorage.setItem(PINS_STORAGE_KEY, JSON.stringify(pins));
  } catch {
    // Private mode, or storage denied: the pins still work for this visit.
  }
}

/**
 * Whether what was typed is a place rather than a phrase. Only a real host
 * shape counts: a file name like "课件.ppt" or a number like "3.5" is
 * something to search for, not a site to open.
 */
function looksLikeUrl(raw: string): boolean {
  if (/\s/u.test(raw)) return false;
  if (/^[a-z][a-z\d+.-]*:\/\//iu.test(raw)) return true;
  if (/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?([/?#].*)?$/iu.test(raw)) return true;
  return /^[a-z\d]([a-z\d-]*[a-z\d])?(\.[a-z\d-]+)*\.[a-z]{2,}(:\d+)?([/?#].*)?$/iu.test(raw);
}

export function WorkspaceNewTabPage(actions: WorkspaceNewTabActions) {
  const [value, setValue] = useState('');
  const [pins, setPins] = useState<readonly string[]>(DEFAULT_PINS);
  const [menuOpen, setMenuOpen] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const innerRef = useRef<HTMLDivElement | null>(null);
  const hydrated = useRef(false);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  useLayoutEffect(() => {
    if (hydrated.current) return;
    hydrated.current = true;
    const stored = readPins();
    // eslint-disable-next-line react-hooks/set-state-in-effect -- storage is client-only; see the block comment above
    if (stored) setPins(stored);
  }, []);

  useEffect(() => {
    if (!menuOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      if (event.target instanceof Node && innerRef.current?.contains(event.target)) return;
      setMenuOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMenuOpen(false);
    };
    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [menuOpen]);

  const togglePin = (id: string) => {
    setPins((current) => {
      const next = current.includes(id) ? current.filter((pin) => pin !== id) : [...current, id];
      writePins(next);
      return next;
    });
  };

  const submit = () => {
    const raw = value.trim();
    if (!raw) return;
    if (looksLikeUrl(raw)) {
      const url = normalizeBrowserUrl(raw);
      if (url) {
        actions.onOpenUrl(url);
        return;
      }
    }
    actions.onSearch(raw);
  };

  const pinned = TILES.filter((tile) => pins.includes(tile.id));

  return (
    <section className="wsc-newtab" data-testid="workspace-new-tab" aria-label="新标签页">
      <div className="wsc-newtab-inner" ref={innerRef}>
        <form
          className="wsc-newtab-search"
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
        >
          <Search aria-hidden="true" />
          <input
            ref={inputRef}
            value={value}
            onChange={(event) => setValue(event.target.value)}
            placeholder="搜索文件或输入 URL"
            aria-label="搜索文件或输入 URL"
            autoComplete="off"
            spellCheck={false}
          />
        </form>

        <div className="wsc-newtab-head">
          <span>打开</span>
          <div className="wsc-newtab-menu-anchor">
            <button
              type="button"
              className="wsc-pin"
              aria-label="磁贴选项"
              aria-expanded={menuOpen}
              onClick={() => setMenuOpen((open) => !open)}
            >
              <Ellipsis />
            </button>
            {menuOpen ? (
              <div className="wsc-newtab-menu" role="menu" aria-label="磁贴">
                {TILES.map((tile) => {
                  const pinnedNow = pins.includes(tile.id);
                  return (
                    <div className="wsc-newtab-menu-row" key={tile.id}>
                      <button
                        type="button"
                        role="menuitem"
                        title={tile.hint}
                        onClick={() => {
                          setMenuOpen(false);
                          tile.run(actions);
                        }}
                      >
                        <tile.icon aria-hidden="true" />
                        <span>{tile.label}</span>
                      </button>
                      {tile.soon ? (
                        <kbd>即将上线</kbd>
                      ) : (
                        <button
                          type="button"
                          className="wsc-pin"
                          aria-pressed={pinnedNow}
                          aria-label={`${pinnedNow ? '从页面移除' : '添加到页面'} ${tile.label}`}
                          onClick={() => togglePin(tile.id)}
                        >
                          <Pin />
                        </button>
                      )}
                    </div>
                  );
                })}
                <div className="wsc-newtab-sep" />
                <div className="wsc-newtab-menu-row">
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setPins(DEFAULT_PINS);
                      writePins(DEFAULT_PINS);
                    }}
                  >
                    <RotateCcw aria-hidden="true" />
                    <span>恢复默认磁贴</span>
                  </button>
                </div>
              </div>
            ) : null}
          </div>
        </div>

        {pinned.length > 0 ? (
          <div className="wsc-newtab-tiles">
            {pinned.map((tile) => (
              <button
                key={tile.id}
                type="button"
                className="wsc-newtab-tile"
                title={tile.hint}
                onClick={() => tile.run(actions)}
              >
                <tile.icon aria-hidden="true" />
                <span>{tile.label}</span>
              </button>
            ))}
          </div>
        ) : (
          <p className="wsc-flyout-empty">页面是空的。点右上角的 … 把常用的入口放回来。</p>
        )}
      </div>
    </section>
  );
}
