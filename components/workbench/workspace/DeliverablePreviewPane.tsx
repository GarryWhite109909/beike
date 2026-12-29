'use client';
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Download,
  FileText,
  Loader2,
  RotateCw,
  X,
  Plus,
  PanelRight,
  Maximize2,
  Minimize2,
  FolderOpen,
  FilePlus2,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  closeDeliverablePreview,
  useDeliverablePreview,
  openDeliverablePreview,
  removePreviewTab,
  showPreviewPanel,
  maximizePreview,
  type DeliverableTarget,
} from '@/lib/workbench/deliverable-preview';
import { iconButton as ICON_BUTTON } from './PreviewControls';
const OfficePreview = lazy(() => import('./OfficePreview'));

type DeliverableMeta = {
  readonly sessionId: string;
  readonly key: string;
  readonly filename: string;
  readonly kind: 'html' | 'text' | 'image' | 'pdf' | 'office' | 'binary';
  readonly bytes?: number;
  readonly viewUrl?: string | null;
  readonly rawUrl?: string | null;
  readonly inlineUrl?: string | null;
  readonly downloadUrl?: string | null;
};

const KIND_LABEL: Record<DeliverableMeta['kind'], string> = {
  html: '交互作品 · 可直接操作',
  text: '文本 / 数据预览',
  image: '图片预览',
  pdf: 'PDF 预览',
  office: '文档 / 表格文件',
  binary: '文件',
};

function TerminalView({ target }: { target: DeliverableTarget }) {
  const [file, setFile] = useState<File>();
  const [failed, setFailed] = useState(false);
  const url =
    '/api/agent/sessions/' +
    encodeURIComponent(target.sessionId) +
    '/files?terminal=' +
    encodeURIComponent(target.key);
  const name = target.filename!;
  useEffect(() => {
    const abort = new AbortController();
    void fetch(url, { signal: abort.signal, cache: 'no-store' })
      .then(async (r) => {
        if (!r.ok) throw Error();
        const data = await r.arrayBuffer();
        if (!abort.signal.aborted)
          setFile(new File([data], name, { type: /\.pdf$/i.test(name) ? 'application/pdf' : '' }));
      })
      .catch(() => {
        if (!abort.signal.aborted) setFailed(true);
      });
    return () => abort.abort();
  }, [url, name]);
  if (!file)
    return (
      <p className="m-auto p-4 text-sm">
        {failed ? '文件可能已更新，请从工作区重新打开。' : '正在读取本机作品…'}
      </p>
    );
  return (
    <>
      <div className="flex items-center justify-between bg-background px-3 text-xs text-muted-foreground">
        本机终端生成
        <a
          download={name}
          href={url}
          className={ICON_BUTTON}
          aria-label="下载文件"
          title="下载文件"
        >
          <Download size={16} />
        </a>
      </div>
      <div className="min-h-0 flex-1">
        <LocalView file={file} />
      </div>
    </>
  );
}

function FileView({
  target,
  onTitle,
}: {
  target: DeliverableTarget;
  onTitle: (key: string, name: string) => void;
}) {
  const [meta, setMeta] = useState<DeliverableMeta | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [text, setText] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    if (target.file || target.url) return;
    let cancelled = false;
    setMeta(null);
    setError(null);
    setText(null);
    setReady(false);
    const base =
      '/api/agent/sessions/' +
      encodeURIComponent(target.sessionId) +
      '/files/' +
      encodeURIComponent(target.key);
    void (async () => {
      try {
        const response = await fetch(base + '?meta=1', { cache: 'no-store' });
        if (!response.ok) {
          throw new Error(
            response.status === 404
              ? '找不到这个作品，可能版本已失效或属于其他会话。'
              : '无法读取作品信息（' + response.status + '）',
          );
        }
        const info = (await response.json()) as DeliverableMeta;
        if (cancelled) return;
        setMeta(info);
        onTitle(target.key, info.filename);
        if (info.kind === 'text' && info.rawUrl) {
          const raw = await fetch(info.rawUrl, { cache: 'no-store' });
          if (!raw.ok) throw new Error('无法读取文本内容（' + raw.status + '）');
          const body = await raw.text();
          if (!cancelled) {
            setText(
              body.length > 400000
                ? body.slice(0, 400000) + '\n\n… 内容较长，已截断；可下载查看完整文件。'
                : body,
            );
          }
        }
      } catch (cause) {
        if (!cancelled) setError(cause instanceof Error ? cause.message : String(cause));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [target, reload, onTitle]);

  if (target.file) return <LocalView file={target.file} />;
  if (target.url) {
    return (
      <iframe
        src={target.url}
        title={target.filename ?? '浏览器页面'}
        className="h-full w-full border-0 bg-white"
        sandbox="allow-scripts allow-forms allow-modals allow-popups"
        allow="fullscreen"
      />
    );
  }

  const title = meta?.filename ?? '作品预览';
  const embedUrl =
    meta?.kind === 'html' && meta.viewUrl
      ? meta.viewUrl + (meta.viewUrl.includes('?') ? '&' : '?') + 'embed=1'
      : null;

  const spinner = (
    <div className="pointer-events-none absolute inset-0 flex items-center justify-center gap-2 bg-slate-100/80 text-xs text-slate-500 dark:bg-slate-900/80 dark:text-slate-400">
      <Loader2 className="size-4 animate-spin" aria-hidden="true" />
      正在准备预览…
    </div>
  );

  let body: React.ReactNode;
  if (error) {
    body = (
      <div className="flex h-full flex-col items-center justify-center gap-3 p-8 text-center">
        <AlertTriangle className="size-8 text-amber-500" aria-hidden="true" />
        <p className="max-w-sm text-sm leading-6 text-slate-600 dark:text-slate-300">{error}</p>
        <div className="flex flex-wrap items-center justify-center gap-2">
          <button
            type="button"
            onClick={() => setReload((value) => value + 1)}
            className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-900/5 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-white/10"
          >
            重新加载
          </button>
          {meta?.downloadUrl ? (
            <a
              href={meta.downloadUrl}
              className="rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-medium text-white transition hover:bg-slate-800 dark:bg-white dark:text-slate-900 dark:hover:bg-slate-200"
            >
              下载文件
            </a>
          ) : null}
        </div>
      </div>
    );
  } else if (!meta) {
    body = spinner;
  } else if (meta.kind === 'html' && embedUrl) {
    body = (
      <>
        <iframe
          key={target.key + ':' + reload}
          src={embedUrl}
          title={meta.filename}
          className="absolute inset-0 h-full w-full border-0 bg-white"
          sandbox="allow-scripts allow-forms allow-modals allow-popups"
          allow="fullscreen"
          onLoad={() => setReady(true)}
        />
        {ready ? null : (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center gap-2 bg-slate-950/75 text-xs text-white">
            <Loader2 className="size-4 animate-spin" aria-hidden="true" />
            正在载入页面…
          </div>
        )}
      </>
    );
  } else if (/\.(docx|xlsx|pptx)$/i.test(meta.filename) && meta.downloadUrl) {
    body = <OfficePreview filename={meta.filename} source={meta.downloadUrl} />;
  } else if (meta.kind === 'text') {
    body =
      text === null ? (
        spinner
      ) : (
        <pre className="h-full w-full overflow-auto whitespace-pre-wrap break-words p-5 font-mono text-[12.5px] leading-6 text-slate-800 dark:text-slate-200">
          {text}
        </pre>
      );
  } else if (meta.kind === 'image' && meta.inlineUrl) {
    body = (
      <div className="h-full w-full overflow-auto p-4">
        <img
          src={meta.inlineUrl}
          alt={meta.filename}
          className="mx-auto max-h-full max-w-full object-contain"
        />
      </div>
    );
  } else if (meta.kind === 'pdf' && meta.inlineUrl) {
    body = (
      <>
        <iframe
          key={target.key + ':' + reload}
          src={meta.inlineUrl}
          title={meta.filename}
          className="absolute inset-0 h-full w-full border-0 bg-white"
          onLoad={() => setReady(true)}
        />
        {ready ? null : spinner}
      </>
    );
  } else {
    body = (
      <div className="flex h-full flex-col items-center justify-center gap-3 p-8 text-center">
        <span className="flex size-14 items-center justify-center rounded-2xl border border-slate-200 bg-white text-slate-500 shadow-sm dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300">
          <FileText className="size-6" aria-hidden="true" />
        </span>
        <div className="max-w-sm text-sm font-medium break-all">{meta.filename}</div>
        <p className="max-w-sm text-xs leading-5 text-slate-500 dark:text-slate-400">
          当前格式无法直接预览，请下载后使用本机应用打开。
        </p>
        {meta.downloadUrl ? (
          <a
            href={meta.downloadUrl}
            className="rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-medium text-white transition hover:bg-slate-800 dark:bg-white dark:text-slate-900 dark:hover:bg-slate-200"
          >
            下载文件
          </a>
        ) : null}
      </div>
    );
  }

  return (
    <section
      aria-label="作品预览"
      className="flex h-full min-w-0 flex-1 flex-col bg-white text-slate-900 dark:bg-slate-950 dark:text-slate-100"
    >
      <header className="flex h-12 shrink-0 items-center gap-2 border-b border-slate-200 px-3 dark:border-slate-800">
        <FileText className="size-4 shrink-0 text-slate-400" aria-hidden="true" />
        <div className="min-w-0 flex-1 leading-tight">
          <div className="truncate text-[13px] font-medium" title={title}>
            {title}
          </div>
          <div className="truncate text-[10px] uppercase tracking-[0.14em] text-slate-400">
            {meta ? KIND_LABEL[meta.kind] : '作品预览'}
          </div>
        </div>
        <button
          type="button"
          onClick={() => {
            setReady(false);
            setReload((value) => value + 1);
          }}
          className={ICON_BUTTON}
          title="刷新预览"
          aria-label="刷新预览"
        >
          <RotateCw className="size-4" aria-hidden="true" />
        </button>
        {meta?.downloadUrl ? (
          <a href={meta.downloadUrl} className={ICON_BUTTON} title="下载文件" aria-label="下载文件">
            <Download className="size-4" aria-hidden="true" />
          </a>
        ) : null}
      </header>
      <div className="relative min-h-0 flex-1 overflow-hidden bg-slate-100 dark:bg-slate-900">
        {body}
      </div>
    </section>
  );
}

function LocalView({ file }: { file: File }) {
  const url = useMemo(() => (typeof URL === 'undefined' ? '' : URL.createObjectURL(file)), [file]);
  const revokeTimers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  const [text, setText] = useState('');
  const [zoom, setZoom] = useState(1);
  const [reload, setReload] = useState(0);
  const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
  const office = ['docx', 'xlsx', 'pptx'].includes(ext);
  const plain = [
    'txt',
    'csv',
    'tsv',
    'md',
    'json',
    'js',
    'ts',
    'css',
    'log',
    'py',
    'xml',
    'yaml',
    'yml',
  ].includes(ext);
  const html = ['htm', 'html'].includes(ext);
  useEffect(() => {
    if (!url) return;
    const timers = revokeTimers.current;
    const pending = timers.get(url);
    if (pending !== undefined) {
      clearTimeout(pending);
      timers.delete(url);
    }
    return () => {
      const timer = setTimeout(() => {
        URL.revokeObjectURL(url);
        timers.delete(url);
      }, 0);
      timers.set(url, timer);
    };
  }, [url]);
  useEffect(() => {
    let cancelled = false;
    if (plain || html) {
      void file
        .slice(0, html ? 32 * 1024 * 1024 : 400000)
        .text()
        .then((value) => {
          if (!cancelled) setText(value);
        });
    }
    return () => {
      cancelled = true;
    };
  }, [file, plain, html]);
  const media = 'h-full w-full object-contain';
  if (office) return <OfficePreview filename={file.name} source={file} />;
  if (plain)
    return (
      <pre className="h-full overflow-auto whitespace-pre-wrap break-words p-6 text-sm">
        {text}
        {file.size > 400000 ? '\n… 仅显示前 400 KB' : ''}
      </pre>
    );
  if (html) {
    if (file.size > 32 * 1024 * 1024)
      return <p className="p-6">网页超过 32 MB，请在浏览器中打开。</p>;
    // A local page is never same-origin with the workspace, even on reload.
    return (
      <div className="flex h-full flex-col">
        <div className="flex items-center gap-2 bg-background px-2 text-xs text-muted-foreground">
          <button
            title="刷新预览"
            aria-label="刷新预览"
            className={ICON_BUTTON}
            onClick={() => setReload((n) => n + 1)}
          >
            <RotateCw size={14} />
          </button>
          本机网页 · 离线预览
        </div>
        {text && (
          <iframe
            key={reload}
            title={file.name}
            className="min-h-0 flex-1 border-0 bg-white"
            sandbox="allow-scripts"
            referrerPolicy="no-referrer"
            srcDoc={
              "<!doctype html><meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; script-src 'unsafe-inline' blob: data:; img-src data: blob:; style-src 'unsafe-inline'; font-src data:; media-src blob: data:; worker-src blob:; base-uri 'none'; form-action 'none'\">" +
              text
            }
          />
        )}
      </div>
    );
  }
  if (!url) return null;
  if (ext === 'pdf') return <iframe src={url} title={file.name} className={media} />;
  if (['mp4', 'webm', 'mov'].includes(ext)) return <video controls className={media} src={url} />;
  if (['mp3', 'm4a', 'wav', 'ogg'].includes(ext))
    return (
      <div className="grid h-full place-content-center">
        <audio controls src={url} />
      </div>
    );
  if (['png', 'jpg', 'jpeg', 'webp', 'gif', 'avif', 'svg', 'bmp'].includes(ext))
    return (
      <div className="flex h-full flex-col">
        <div className="flex items-center justify-center gap-3 bg-background text-xs">
          <button
            className={ICON_BUTTON}
            aria-label="缩小"
            onClick={() => setZoom((n) => Math.max(0.25, n - 0.25))}
          >
            <ZoomOut size={16} />
          </button>
          <button onClick={() => setZoom(1)} title="适应窗口">
            {zoom * 100}%
          </button>
          <button
            className={ICON_BUTTON}
            aria-label="放大"
            onClick={() => setZoom((n) => Math.min(5, n + 0.25))}
          >
            <ZoomIn size={16} />
          </button>
          <a
            href={url}
            download={file.name}
            className={ICON_BUTTON}
            aria-label="下载文件"
            title="下载文件"
          >
            <Download size={16} />
          </a>
        </div>
        <div className="min-h-0 flex-1 overflow-auto">
          <img
            className="mx-auto max-w-none object-contain"
            src={url}
            alt={file.name}
            style={{ width: zoom * 100 + '%', height: zoom * 100 + '%' }}
          />
        </div>
      </div>
    );
  return (
    <div className="grid h-full place-content-center p-6 text-sm">
      暂不支持预览该格式，请用本机应用打开。
    </div>
  );
}

function FilePicker({ sessionId, choose }: { sessionId: string; choose: () => void }) {
  const [files, setFiles] = useState<DeliverableTarget[]>([]);
  const [error, setError] = useState(false);
  useEffect(() => {
    if (!sessionId) return;
    const abort = new AbortController();
    void fetch('/api/agent/sessions/' + encodeURIComponent(sessionId) + '/files', {
      cache: 'no-store',
      signal: abort.signal,
    })
      .then((r) => {
        if (!r.ok) throw Error();
        return r.json();
      })
      .then(setFiles)
      .catch(() => {
        if (!abort.signal.aborted) setError(true);
      });
    return () => abort.abort();
  }, [sessionId]);
  return (
    <div className="mx-auto h-full w-full max-w-xl overflow-y-auto px-6 pt-14 pb-8">
      <h2 className="mb-4 text-lg font-semibold">打开标签页</h2>
      <button
        className="flex w-full items-center gap-4 rounded-xl border border-slate-200 bg-background px-4 py-4 text-left shadow-sm hover:border-slate-400 dark:border-slate-700"
        onClick={choose}
      >
        <FilePlus2 size={22} className="text-teal-600" />
        <span className="flex flex-col gap-1">
          <span className="text-sm font-medium">打开本机文件</span>
          <span className="text-xs text-muted-foreground">
            支持多选 · PPTX、网页、图片、PDF、文档、表格和音视频
          </span>
        </span>
      </button>
      {sessionId && (
        <h3 className="mt-8 mb-2 text-xs text-muted-foreground">
          {error ? '未能读取当前对话的文件' : '当前对话的作品'}
        </h3>
      )}
      {files.map((f) => (
        <button
          key={f.key}
          className="flex w-full items-center gap-2 rounded-lg p-3 text-sm hover:bg-background"
          onClick={() => openDeliverablePreview({ ...f, sessionId })}
        >
          <FileText size={16} />
          <span className="truncate">{f.filename}</span>
          {f.terminal && (
            <span className="ml-auto shrink-0 text-xs text-muted-foreground">本机终端</span>
          )}
        </button>
      ))}
    </div>
  );
}

export function DeliverablePreviewPane({
  hidden = false,
  overlay = false,
}: {
  hidden?: boolean;
  overlay?: boolean;
}) {
  const panel = useDeliverablePreview();
  const [titles, setTitles] = useState<Record<string, string>>({});
  const title = useCallback(
    (key: string, name: string) => setTitles((t) => ({ ...t, [key]: name })),
    [],
  );
  const input = useRef<HTMLInputElement>(null);
  const current = useRef<HTMLButtonElement>(null);
  const content = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!hidden) current.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    content.current?.querySelectorAll<HTMLMediaElement>('video,audio').forEach((el) => {
      if (hidden || el.closest('.hidden')) el.pause();
    });
  }, [panel?.active, hidden]);
  if (!panel) return null;
  const choose = () => input.current?.click();
  function addFiles(files: FileList | null) {
    for (const file of Array.from(files ?? []))
      openDeliverablePreview({
        sessionId: panel!.sessionId,
        key: crypto.randomUUID(),
        file,
        filename: file.name,
      });
  }
  const toggle = panel.expanded ? '还原' : '最大化';
  return (
    <section
      data-testid="deliverable-preview-pane"
      aria-label="侧边面板"
      aria-hidden={hidden}
      className={
        'min-w-0 flex-col bg-slate-100 text-slate-900 dark:bg-slate-900 dark:text-slate-100 ' +
        (hidden ? 'hidden ' : 'flex ') +
        (panel.expanded || overlay ? 'fixed inset-0 z-40 ' : 'relative h-full flex-1 ')
      }
    >
      <input
        ref={input}
        type="file"
        multiple
        hidden
        onChange={(e) => {
          addFiles(e.target.files);
          e.target.value = '';
        }}
      />
      <header className="flex h-[var(--ws-pane-head-h,42px)] shrink-0 items-center gap-1 border-b bg-background px-2">
        <button
          className={ICON_BUTTON}
          title="工作区文件"
          aria-label="工作区文件"
          onClick={() => showPreviewPanel(panel.sessionId, true)}
        >
          <FolderOpen size={16} />
        </button>
        <div className="flex min-w-0 items-center gap-1 overflow-x-auto [scrollbar-width:none]">
          {panel.tabs.map((t) => {
            const name = t.filename || titles[t.key] || '作品预览';
            const active = panel.active === t.key;
            return (
              <div
                key={t.key}
                className={
                  'flex shrink-0 items-center rounded-lg text-xs ' +
                  (active
                    ? 'bg-slate-100 dark:bg-slate-800'
                    : 'text-muted-foreground hover:bg-muted')
                }
              >
                <button
                  ref={active ? current : null}
                  title={name}
                  aria-pressed={active}
                  className="max-w-40 truncate py-2 pr-1 pl-3"
                  onClick={() => openDeliverablePreview(t)}
                >
                  {name}
                </button>
                <button
                  title="关闭标签页"
                  aria-label={'关闭 ' + name}
                  className="rounded p-1.5 hover:bg-black/10"
                  onClick={() => removePreviewTab(t.key)}
                >
                  <X size={13} />
                </button>
              </div>
            );
          })}
        </div>
        <button className={ICON_BUTTON} title="打开标签页" aria-label="打开标签页" onClick={choose}>
          <Plus size={17} />
        </button>
        <span className="flex-1" />
        {!overlay && (
          <button
            className={ICON_BUTTON}
            title={toggle}
            aria-label={toggle}
            onClick={maximizePreview}
          >
            {panel.expanded ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
          </button>
        )}
        <button
          className={ICON_BUTTON}
          title="收起侧边面板"
          aria-label="收起侧边面板"
          onClick={closeDeliverablePreview}
        >
          <PanelRight size={17} />
        </button>
      </header>
      <div ref={content} className="relative min-h-0 flex-1">
        {!panel.active && !hidden && <FilePicker sessionId={panel.sessionId} choose={choose} />}
        {panel.tabs.map((t) => (
          <div
            key={t.key}
            className={'absolute inset-0 flex-col ' + (panel.active === t.key ? 'flex' : 'hidden')}
          >
            <Suspense fallback={<span className="m-auto text-sm">正在加载预览…</span>}>
              {t.terminal ? <TerminalView target={t} /> : <FileView target={t} onTitle={title} />}
            </Suspense>
          </div>
        ))}
      </div>
    </section>
  );
}
