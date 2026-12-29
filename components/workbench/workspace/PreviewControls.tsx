'use client';
import { useEffect, useState } from 'react';
import { SquareTerminal, FolderOpen } from 'lucide-react';
import { showPreviewPanel } from '@/lib/workbench/deliverable-preview';

export const iconButton =
  'inline-flex size-8 shrink-0 items-center justify-center rounded-lg text-slate-500 transition hover:bg-slate-900/5 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-white/10 dark:hover:text-white';
function desktop() {
  return (window as Window & { chrome?: { webview?: { postMessage: (text: string) => void } } })
    .chrome?.webview;
}
async function openTerminal(sessionId: string) {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(sessionId));
  desktop()?.postMessage(
    'terminal:' + Array.from(new Uint8Array(hash), (n) => n.toString(16).padStart(2, '0')).join(''),
  );
}
export function PreviewControls({ sessionId }: { sessionId: string }) {
  const [native, setNative] = useState(false);
  useEffect(() => setNative(!!desktop()), []);
  return (
    <div className="flex items-center gap-0.5">
      {native && (
        <button
          type="button"
          title="打开本机终端"
          aria-label="打开本机终端"
          className={iconButton}
          onClick={() => void openTerminal(sessionId)}
        >
          <SquareTerminal size={17} />
        </button>
      )}
      <button
        type="button"
        title="作品与文件"
        aria-label="作品与文件"
        className={iconButton}
        onClick={() => showPreviewPanel(sessionId, true)}
      >
        <FolderOpen size={17} />
      </button>
    </div>
  );
}
