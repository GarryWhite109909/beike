'use client';

import { useEffect } from 'react';
import { openDeliverablePreview } from '@/lib/workbench/deliverable-preview';

type WebViewBridge = {
  postMessage?: (message: unknown) => void;
};

const DELIVERABLE_PATH = /^\/api\/agent\/sessions\/([^/]+)\/files\/([a-f0-9]{64})$/;

/**
 * Deliverable links in chat open in the workspace's right-hand preview pane
 * (HTML pages, text, images, PDF and an explicit download card for office
 * files). On narrow windows where that pane is not mounted, the packaged
 * WebView2 shell receives the inline-viewer URL instead; ordinary browsers
 * navigate to it directly. Explicit download links (?download=1) are never
 * intercepted.
 */
export function DeliverableLinkBridge() {
  useEffect(() => {
    const onClick = (event: MouseEvent) => {
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
        return;
      }
      const target = event.target instanceof Element ? event.target : null;
      const anchor = target?.closest<HTMLAnchorElement>('a[href]');
      if (!anchor) return;
      let url: URL;
      try {
        url = new URL(anchor.href, window.location.href);
      } catch {
        return;
      }
      if (url.origin !== window.location.origin) return;
      const match = url.pathname.match(DELIVERABLE_PATH);
      if (!match) return;
      if (url.searchParams.get('download') === '1') return;

      if (document.querySelector('[data-testid="workspace-chat-pane"]')) {
        event.preventDefault();
        event.stopPropagation();
        openDeliverablePreview({ sessionId: decodeURIComponent(match[1]), key: match[2] });
        return;
      }

      const bridge = (
        window as unknown as { chrome?: { webview?: WebViewBridge } }
      ).chrome?.webview;
      if (typeof bridge?.postMessage !== 'function') return;
      event.preventDefault();
      event.stopPropagation();
      if (url.searchParams.get('view') !== '1') url.searchParams.set('view', '1');
      bridge.postMessage(url.href);
    };
    document.addEventListener('click', onClick, true);
    return () => document.removeEventListener('click', onClick, true);
  }, []);

  return null;
}
