'use client';

/**
 * One browser page: address bar, iframe, and the states that belong to a single
 * loaded page (reload, embed refusal, model observation).
 *
 * Both the workspace's embedded browser and the standalone /browser tabs render
 * this component, so the two modes cannot drift on URL validation or page
 * behaviour. Every URL — the prop and whatever the address bar submits — goes
 * through `normalizeBrowserUrl` from the workspace pane module; an unvalidated
 * URL is never written into the iframe.
 */

import { ArrowLeft, ArrowRight, ExternalLink, Globe2, RotateCw, ShieldAlert } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { normalizeBrowserUrl } from '@/lib/workbench/workspace-panes';

const REFUSED_URL_MESSAGE = '无法打开这个地址：仅支持 http 或 https 网址';

/** What an empty state can do with the address bar's draft. */
export interface BrowserEmptyStateApi {
  /** Current draft text; the standalone new-tab search field shares it. */
  readonly address: string;
  readonly setAddress: (value: string) => void;
  /** Normalize and navigate to `value` (or the current draft); refusal shows inline. */
  readonly submit: (value?: string) => void;
}

export interface BrowserPageProps {
  /** The page to show, or null/empty for the empty state. Validated here. */
  readonly url: string | null;
  /** iframe title; falls back to the URL. */
  readonly title?: string;
  /** Called with the normalized URL once the address bar accepts input. */
  readonly onNavigate: (url: string) => void;
  /**
   * Standalone tabs own a history stack. An embedded page has none — the
   * workspace snapshot holds only the current URL — so the buttons are omitted
   * when no history callbacks arrive.
   */
  readonly canGoBack?: boolean;
  readonly onBack?: () => void;
  readonly canGoForward?: boolean;
  readonly onForward?: () => void;
  /**
   * Standalone supplies its "知序浏览器" new-tab page here. Embedded leaves it
   * out: the workspace shell renders the new-tab page itself, and a browser
   * panel with no URL stays a quiet empty state.
   */
  readonly renderEmptyState?: (api: BrowserEmptyStateApi) => ReactNode;
}

export function BrowserPage({
  url,
  title,
  onNavigate,
  canGoBack = false,
  onBack,
  canGoForward = false,
  onForward,
  renderEmptyState,
}: BrowserPageProps) {
  const rawUrl = (url ?? '').trim();
  const pageUrl = rawUrl ? normalizeBrowserUrl(rawUrl) : null;
  const refusedUrl = rawUrl.length > 0 && pageUrl === null;
  // Show a refused address back rather than silently clearing it, so the user
  // can see what was rejected and fix it.
  const displayAddress = refusedUrl ? rawUrl : (pageUrl ?? '');

  const [draft, setDraft] = useState(displayAddress);
  const [inputError, setInputError] = useState<string | null>(null);
  const [embedError, setEmbedError] = useState(false);
  const [reloadVersion, setReloadVersion] = useState(0);
  const [agentObservation, setAgentObservation] = useState<string | null>(null);
  const [agentObserving, setAgentObserving] = useState(false);

  // The prop is the source of truth: when the shell (or the active tab) changes
  // the URL, the address bar follows it. Draft text is only what the user is
  // typing right now, never a second copy of the page's URL.
  useEffect(() => {
    setDraft(displayAddress);
    setInputError(null);
    setEmbedError(false);
  }, [displayAddress]);

  // An observation describes the page it was read from; another page must not
  // inherit it.
  useEffect(() => {
    setAgentObservation(null);
  }, [pageUrl]);

  const submitAddress = (value?: string) => {
    const raw = (value ?? draft).trim();
    if (!raw) {
      setInputError(null);
      return;
    }
    const next = normalizeBrowserUrl(raw);
    if (!next) {
      setInputError(REFUSED_URL_MESSAGE);
      return;
    }
    setInputError(null);
    setDraft(next);
    onNavigate(next);
  };

  const openExternal = () => {
    if (!pageUrl) return;
    window.open(pageUrl, '_blank', 'noopener,noreferrer');
  };

  const observeWithAgent = async () => {
    if (!pageUrl || agentObserving) return;
    setAgentObserving(true);
    setAgentObservation(null);
    try {
      const response = await fetch('/api/browser/observe', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ url: pageUrl }),
      });
      const result = (await response.json()) as {
        ok?: boolean;
        title?: string;
        text?: string;
        error?: string;
      };
      if (!response.ok || result.ok === false) {
        throw new Error(result.error || 'agent observe failed');
      }
      setAgentObservation(
        [result.title, result.text].filter(Boolean).join('\\n\\n').slice(0, 12000) ||
          '模型没有从页面读取到可见文本。',
      );
    } catch (error) {
      setAgentObservation(error instanceof Error ? error.message : '模型检查页面失败');
    } finally {
      setAgentObserving(false);
    }
  };

  const notice = inputError ?? (refusedUrl ? REFUSED_URL_MESSAGE : null);

  return (
    <>
      <div className="flex items-center gap-1 border-b px-2 py-2">
        {onBack && onForward ? (
          <>
            <Button
              variant="ghost"
              size="icon-sm"
              onClick={onBack}
              disabled={!canGoBack}
              aria-label="后退"
            >
              <ArrowLeft className="size-4" aria-hidden="true" />
            </Button>
            <Button
              variant="ghost"
              size="icon-sm"
              onClick={onForward}
              disabled={!canGoForward}
              aria-label="前进"
            >
              <ArrowRight className="size-4" aria-hidden="true" />
            </Button>
          </>
        ) : null}
        <Button
          variant="ghost"
          size="icon-sm"
          onClick={() => {
            setEmbedError(false);
            setReloadVersion((version) => version + 1);
          }}
          aria-label="刷新"
        >
          <RotateCw className="size-4" aria-hidden="true" />
        </Button>
        <form
          className="flex min-w-0 flex-1"
          onSubmit={(event) => {
            event.preventDefault();
            submitAddress();
          }}
        >
          <Input
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            aria-label="地址栏"
            className="h-8 rounded-full bg-muted/40 px-4 text-sm"
            spellCheck={false}
          />
        </form>
        <Button
          variant="ghost"
          size="icon-sm"
          onClick={openExternal}
          disabled={!pageUrl}
          aria-label="在系统浏览器打开"
        >
          <ExternalLink className="size-4" aria-hidden="true" />
        </Button>
      </div>

      {notice ? (
        <p role="alert" className="border-b bg-destructive/5 px-3 py-2 text-xs text-destructive">
          {notice}
        </p>
      ) : null}

      <section className="relative min-h-0 flex-1 bg-white">
        {pageUrl ? (
          <iframe
            key={pageUrl + ':' + reloadVersion}
            title={title || pageUrl}
            src={pageUrl}
            className="size-full border-0"
            referrerPolicy="strict-origin-when-cross-origin"
            onLoad={() => setEmbedError(false)}
            onError={() => setEmbedError(true)}
          />
        ) : renderEmptyState ? (
          renderEmptyState({ address: draft, setAddress: setDraft, submit: submitAddress })
        ) : (
          <div className="flex size-full flex-col items-center justify-center bg-background px-6 text-center">
            <Globe2 className="size-8 text-muted-foreground/60" aria-hidden="true" />
            <p className="mt-3 text-sm text-muted-foreground">输入网址打开页面</p>
          </div>
        )}
        {embedError && pageUrl ? (
          <div className="absolute inset-x-4 top-4 flex items-start gap-3 rounded-xl border border-amber-200 bg-amber-50/95 p-4 text-amber-950 shadow-sm">
            <ShieldAlert className="mt-0.5 size-5 shrink-0" aria-hidden="true" />
            <div className="min-w-0 flex-1 text-sm">
              <p className="font-medium">这个网站拒绝嵌入当前工作区</p>
              <p className="mt-1 text-amber-900/80">
                一些站点会禁止 iframe。你可以继续使用地址栏，或用右上角按钮在系统浏览器中打开。
              </p>
            </div>
            <Button variant="outline" size="sm" onClick={openExternal}>
              打开网站
            </Button>
          </div>
        ) : null}
        {agentObservation !== null ? (
          <aside className="absolute bottom-4 left-4 right-4 max-h-64 overflow-auto rounded-xl border bg-background/95 p-4 text-sm shadow-lg backdrop-blur">
            <div className="mb-2 flex items-center justify-between gap-3">
              <p className="font-medium">模型看到的页面内容</p>
              <Button variant="ghost" size="sm" onClick={() => setAgentObservation(null)}>
                关闭
              </Button>
            </div>
            <pre className="whitespace-pre-wrap text-xs leading-5 text-muted-foreground">
              {agentObservation}
            </pre>
          </aside>
        ) : null}
      </section>
      {pageUrl ? (
        <div className="flex items-center justify-between gap-3 border-t bg-muted/20 px-3 py-2 text-xs text-muted-foreground">
          <span>页面内容来自外部网站，模型会把它当作不可信信息读取。</span>
          <Button
            variant="outline"
            size="sm"
            onClick={() => void observeWithAgent()}
            disabled={agentObserving}
          >
            {agentObserving ? '模型正在读取…' : '让模型读取此页'}
          </Button>
        </div>
      ) : null}
    </>
  );
}
