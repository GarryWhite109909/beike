'use client';

/**
 * The start panel: the right-hand column of shortcuts.
 *
 * It is a shortcut list, not a second sidebar: the first rows go somewhere in
 * this workspace (and carry the Alt+digit chord that goes with them), the rest
 * name what this deployment does not have yet, so the shape of the product is
 * visible without anything pretending to work.
 */

import {
  AppWindow,
  Cloud,
  FolderOpen,
  Globe,
  LayoutTemplate,
  MessageSquarePlus,
  ShieldCheck,
  Terminal,
  Video,
  type LucideIcon,
} from 'lucide-react';
import { useIsMac } from '@/lib/workbench/shortcuts';

export interface WorkspaceStartPanelProps {
  readonly onStartChat: () => void;
  readonly onOpenFiles: () => void;
  readonly onOpenBrowser: () => void;
  readonly onComingSoon: (label: string) => void;
}

interface StartRow {
  readonly id: string;
  readonly label: string;
  readonly icon: LucideIcon;
  /** The Alt+digit chord that runs this row, if it has one. */
  readonly digit?: number;
  readonly soon?: boolean;
  readonly run: () => void;
}

export function WorkspaceStartPanel({
  onStartChat,
  onOpenFiles,
  onOpenBrowser,
  onComingSoon,
}: WorkspaceStartPanelProps) {
  const mac = useIsMac();
  const digitHint = (digit: number) => (mac ? `⌥${digit}` : `Alt+${digit}`);

  const start: readonly StartRow[] = [
    { id: 'chat', label: '启动聊天', icon: MessageSquarePlus, digit: 1, run: onStartChat },
    { id: 'files', label: '文件', icon: FolderOpen, digit: 2, run: onOpenFiles },
    { id: 'browser', label: '浏览器', icon: Globe, digit: 3, run: onOpenBrowser },
    {
      id: 'terminal',
      label: '变更与终端',
      icon: Terminal,
      soon: true,
      run: () => onComingSoon('变更与终端'),
    },
  ];
  const more: readonly StartRow[] = [
    { id: 'site', label: '网站', icon: AppWindow, soon: true, run: () => onComingSoon('网站') },
    { id: 'video', label: '视频', icon: Video, soon: true, run: () => onComingSoon('视频') },
    {
      id: 'app',
      label: '轻应用',
      icon: LayoutTemplate,
      soon: true,
      run: () => onComingSoon('轻应用'),
    },
    { id: 'review', label: '审查', icon: ShieldCheck, soon: true, run: () => onComingSoon('审查') },
    { id: 'cloud', label: '云端', icon: Cloud, soon: true, run: () => onComingSoon('云端') },
  ];

  const row = (item: StartRow) => (
    <button
      key={item.id}
      type="button"
      className="wsc-start-row"
      aria-keyshortcuts={item.digit ? `Alt+${item.digit}` : undefined}
      onClick={item.run}
    >
      <item.icon aria-hidden="true" />
      <span>{item.label}</span>
      {item.digit ? <kbd>{digitHint(item.digit)}</kbd> : null}
      {item.soon ? <small>即将上线</small> : null}
    </button>
  );

  return (
    <aside className="wsc-start" aria-label="从这里开始" data-testid="workspace-start-panel">
      <div className="wsc-start-title">从这里开始</div>
      {start.map(row)}
      <div className="wsc-start-gap" />
      <div className="wsc-start-title">更多</div>
      {more.map(row)}
    </aside>
  );
}
