import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ArrowLeft, ExternalLink, Sparkles } from 'lucide-react';
import { getShowcaseSample } from '@/lib/showcase/samples';

/**
 * One sample work, on its own browsable page.
 *
 * A card on the home composer opens this route instead of a transient modal,
 * so the URL can be shared, refreshed, opened in another tab, or read by the
 * in-app browser — the same way a teacher would open a reference work.
 */
export default async function ShowcasePage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const sample = getShowcaseSample(id);
  if (!sample) notFound();

  return (
    <main className="flex h-dvh flex-col bg-slate-50 text-slate-900">
      <header className="flex shrink-0 flex-wrap items-center gap-2.5 border-b border-slate-200 bg-white px-3 py-2.5 sm:px-4">
        <Link
          href="/workspace"
          className="inline-flex shrink-0 items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[13px] text-slate-600 transition hover:bg-slate-100 hover:text-slate-900"
        >
          <ArrowLeft className="size-4" aria-hidden="true" />
          返回工作台
        </Link>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="rounded-full bg-sky-50 px-2.5 py-0.5 text-[11px] font-semibold text-sky-700">
              {sample.tag}
            </span>
            <h1 className="truncate text-[15px] font-semibold">{sample.title}</h1>
          </div>
          <p className="mt-0.5 truncate text-xs text-slate-500">{sample.note}</p>
        </div>
        <a
          href={sample.src}
          target="_blank"
          rel="noreferrer"
          className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-[13px] text-slate-600 transition hover:bg-slate-100 hover:text-slate-900"
        >
          <ExternalLink className="size-3.5" aria-hidden="true" />
          新窗口打开
        </a>
        <Link
          href={'/workspace?sample=' + encodeURIComponent(sample.id)}
          className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-sky-700 px-3 py-1.5 text-[13px] font-medium text-white transition hover:opacity-90"
        >
          <Sparkles className="size-3.5" aria-hidden="true" />
          用这个做一个
        </Link>
      </header>
      <iframe
        title={sample.title}
        src={sample.src}
        className="min-h-0 w-full flex-1 border-0 bg-white"
      />
    </main>
  );
}
