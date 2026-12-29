'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Blocks, Cable, Loader2, Power, Search, Sparkles } from 'lucide-react';

import { Button } from '@/components/ui/button';

type MarketItemType = 'plugin' | 'skill' | 'connector';
type Action = 'install' | 'uninstall' | 'enable' | 'disable';

interface MarketItemView {
  id: string;
  type: MarketItemType;
  name: string;
  title: string;
  summary: string;
  description?: string;
  version: string;
  author: string;
  license?: string;
  homepage?: string;
  tags: string[];
  availability: 'ready' | 'needs-config' | 'reserved';
  unavailableReason?: string;
  provides: { skills: string[]; tools: string[] };
  requires?: { kind: string; label: string; note?: string }[];
  state: { installed: boolean; enabled: boolean };
  effectiveEnabled: boolean;
  providedBy: string[];
}

const TABS: { id: MarketItemType; label: string; hint: string; Icon: typeof Blocks }[] = [
  { id: 'plugin', label: '插件', hint: '一组技能与工具，装好即可用', Icon: Blocks },
  { id: 'skill', label: '技能', hint: 'agent 可以读取的专业工作流', Icon: Sparkles },
  { id: 'connector', label: '连接器', hint: '外部服务，需要授权或尚未接入', Icon: Cable },
];

const AVAILABILITY_LABEL: Record<MarketItemView['availability'], string> = {
  ready: '可用',
  'needs-config': '需要配置',
  reserved: '尚未接入',
};

export function MarketPage() {
  const [items, setItems] = useState<MarketItemView[]>([]);
  const [tab, setTab] = useState<MarketItemType>('plugin');
  const [scope, setScope] = useState<'discover' | 'mine'>('discover');
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [message, setMessage] = useState('');

  useEffect(() => {
    let cancelled = false;
    void fetch('/api/market')
      .then(async (response) => {
        if (!response.ok) throw new Error('unavailable');
        return (await response.json()) as { items?: MarketItemView[] };
      })
      .then((body) => {
        if (!cancelled) setItems(Array.isArray(body.items) ? body.items : []);
      })
      .catch(() => {
        if (!cancelled) setMessage('市场需要已配置的 agent 运行时与数据库。');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const act = useCallback(async (item: MarketItemView, action: Action) => {
    setBusyId(item.id);
    setMessage('');
    try {
      const response = await fetch(`/api/market/${encodeURIComponent(item.id)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action }),
      });
      const body = (await response.json().catch(() => ({}))) as {
        item?: MarketItemView | null;
        message?: string;
      };
      if (!response.ok) {
        setMessage(body.message ?? '这一步没有成功，请稍后再试。');
        return;
      }
      if (body.item) {
        const updated = body.item;
        setItems((current) => current.map((entry) => (entry.id === updated.id ? updated : entry)));
      }
    } catch {
      setMessage('网络异常，市场状态没有改变。');
    } finally {
      setBusyId(null);
    }
  }, []);

  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return items.filter((item) => {
      if (item.type !== tab) return false;
      if (scope === 'mine' && !(item.state.installed && item.effectiveEnabled)) return false;
      if (!needle) return true;
      return `${item.title}${item.summary}${item.tags.join('')}${item.author}`
        .toLowerCase()
        .includes(needle);
    });
  }, [items, tab, scope, query]);

  return (
    <main className="ws-canvas min-w-0 flex-1 overflow-y-auto" data-testid="market-page">
      <div className="mx-auto w-full max-w-[1160px] px-5 pb-16 pt-8 sm:px-8">
        <header className="mb-6">
          <p className="text-sm text-muted-foreground">知序 · 能力市场</p>
          <h1 className="mt-1 text-2xl font-semibold">给 agent 装上老师真正需要的能力</h1>
          <p className="mt-2 max-w-2xl text-sm text-muted-foreground">
            插件把技能和工具打包并可默认预装；技能是 agent 能读取的专业工作流；连接器接入外部服务。
            安装状态按账号保存，随时可以停用。
          </p>
        </header>

        <div
          className="mb-4 flex flex-wrap items-center gap-2"
          role="tablist"
          aria-label="市场分类"
        >
          {TABS.map(({ id, label, hint, Icon }) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={tab === id}
              onClick={() => setTab(id)}
              className={`flex items-center gap-2 rounded-lg border px-3 py-2 text-sm transition-colors ${
                tab === id
                  ? 'border-primary bg-primary/10 text-primary'
                  : 'border-border hover:bg-muted'
              }`}
            >
              <Icon size={16} />
              <span className="font-medium">{label}</span>
              <span className="hidden text-xs text-muted-foreground sm:inline">{hint}</span>
            </button>
          ))}
        </div>

        <div className="mb-5 flex flex-wrap items-center gap-3">
          <label className="flex items-center gap-2 rounded-lg border border-border px-3 py-1.5 text-sm">
            <Search size={15} />
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="搜索名称、标签或作者…"
              aria-label="搜索市场"
              className="w-48 bg-transparent outline-none"
            />
          </label>
          <div className="flex rounded-lg border border-border p-0.5 text-sm">
            {(['discover', 'mine'] as const).map((value) => (
              <button
                key={value}
                type="button"
                aria-pressed={scope === value}
                onClick={() => setScope(value)}
                className={`rounded-md px-3 py-1 ${
                  scope === value ? 'bg-primary/10 text-primary' : 'hover:bg-muted'
                }`}
              >
                {value === 'discover' ? '发现' : '我的'}
              </button>
            ))}
          </div>
          <span className="text-xs text-muted-foreground" aria-live="polite">
            {loading ? '正在读取…' : `共 ${visible.length} 项`}
          </span>
        </div>

        {message && (
          <p
            className="mb-4 rounded-lg border border-border bg-muted/40 px-3 py-2 text-sm"
            role="status"
          >
            {message}
          </p>
        )}

        <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3" aria-label="市场条目">
          {visible.map((item) => {
            const busy = busyId === item.id;
            const installable = item.availability === 'ready';
            const statusLabel =
              item.type === 'skill'
                ? item.effectiveEnabled
                  ? '已启用'
                  : '已停用'
                : AVAILABILITY_LABEL[item.availability];
            const statusTone =
              item.type === 'skill'
                ? item.effectiveEnabled
                  ? 'bg-primary/10 text-primary'
                  : 'bg-muted text-muted-foreground'
                : installable
                  ? 'bg-primary/10 text-primary'
                  : 'bg-muted text-muted-foreground';
            return (
              <article
                key={item.id}
                className="flex h-full flex-col rounded-xl border border-border p-4"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <h2 className="text-base font-medium leading-snug">{item.title}</h2>
                    {item.type === 'skill' && (
                      <p className="mt-0.5 font-mono text-[11px] text-muted-foreground">
                        /{item.name}
                      </p>
                    )}
                  </div>
                  <span className={`shrink-0 rounded px-1.5 py-0.5 text-[11px] ${statusTone}`}>
                    {statusLabel}
                  </span>
                </div>
                <p className="mt-2 line-clamp-3 text-sm leading-relaxed text-muted-foreground">
                  {item.summary}
                </p>
                {item.description && (
                  <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
                    {item.description}
                  </p>
                )}
                {item.type !== 'skill' && item.tags.length > 0 && (
                  <div className="mt-3 flex flex-wrap gap-1">
                    {item.tags.map((tag) => (
                      <span key={tag} className="rounded bg-muted px-1.5 py-0.5 text-[11px]">
                        {tag}
                      </span>
                    ))}
                  </div>
                )}
                <dl className="mt-3 space-y-1 text-xs text-muted-foreground">
                  {item.type === 'skill' ? (
                    <div className="flex gap-2">
                      <dt className="shrink-0">用法</dt>
                      <dd>在对话里输入 /{item.name} 即可</dd>
                    </div>
                  ) : (
                    <div className="flex gap-2">
                      <dt className="shrink-0">来源</dt>
                      <dd>
                        {item.homepage ? (
                          <a
                            href={item.homepage}
                            target="_blank"
                            rel="noreferrer"
                            className="underline"
                          >
                            {item.author}
                          </a>
                        ) : (
                          item.author
                        )}
                        {item.license ? ` · ${item.license}` : ''} · v{item.version}
                      </dd>
                    </div>
                  )}
                  {item.type !== 'skill' && item.provides.skills.length > 0 && (
                    <div className="flex gap-2">
                      <dt className="shrink-0">技能</dt>
                      <dd>{item.provides.skills.join('、')}</dd>
                    </div>
                  )}
                  {item.provides.tools.length > 0 && (
                    <div className="flex gap-2">
                      <dt className="shrink-0">工具</dt>
                      <dd>{item.provides.tools.join('、')}</dd>
                    </div>
                  )}
                  {item.requires?.map((requirement) => (
                    <div key={requirement.label} className="flex gap-2">
                      <dt className="shrink-0">需要</dt>
                      <dd>
                        {requirement.label}
                        {requirement.note ? `（${requirement.note}）` : ''}
                      </dd>
                    </div>
                  ))}
                </dl>
                {!installable && item.unavailableReason && (
                  <p className="mt-3 rounded-lg bg-muted/50 px-2 py-1.5 text-xs text-muted-foreground">
                    {item.unavailableReason}
                  </p>
                )}
                {item.type === 'skill' && !item.state.enabled && item.providedBy.length > 0 && (
                  <p className="mt-3 text-xs text-muted-foreground">
                    由已安装的插件提供，保持启用。
                  </p>
                )}
                <div className="mt-auto flex flex-wrap items-center gap-2 pt-4">
                  {item.type !== 'skill' && !item.state.installed && (
                    <Button
                      size="sm"
                      disabled={busy || !installable}
                      onClick={() => act(item, 'install')}
                    >
                      {busy ? <Loader2 className="size-3.5 animate-spin" /> : null}
                      安装
                    </Button>
                  )}
                  {item.type !== 'skill' && item.state.installed && (
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={busy}
                      onClick={() => act(item, 'uninstall')}
                    >
                      卸载
                    </Button>
                  )}
                  {item.state.installed && (
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={busy}
                      onClick={() => act(item, item.state.enabled ? 'disable' : 'enable')}
                    >
                      <Power className="size-3.5" />
                      {item.state.enabled ? '停用' : '启用'}
                    </Button>
                  )}
                </div>
              </article>
            );
          })}
        </section>

        {!loading && visible.length === 0 && (
          <p className="mt-8 text-sm text-muted-foreground">这个筛选下还没有条目。</p>
        )}
      </div>
    </main>
  );
}
