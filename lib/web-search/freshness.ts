import type { WebSearchFreshness } from '@/lib/types/web-search';

const FRESHNESS_MS: Record<WebSearchFreshness, number> = {
  day: 24 * 60 * 60 * 1000,
  week: 7 * 24 * 60 * 60 * 1000,
  month: 31 * 24 * 60 * 60 * 1000,
  year: 366 * 24 * 60 * 60 * 1000,
};

export function isWebSearchFreshness(value: unknown): value is WebSearchFreshness {
  return value === 'day' || value === 'week' || value === 'month' || value === 'year';
}

/** ISO yyyy-mm-dd start date used by providers that filter by publish date. */
export function freshnessStartDate(freshness: WebSearchFreshness, now = new Date()): string {
  return new Date(now.getTime() - FRESHNESS_MS[freshness]).toISOString().slice(0, 10);
}

/**
 * Best-effort recency filter applied after a provider responds. Sources without
 * a parseable date are kept (the provider may simply not report dates), while
 * sources dated outside the window are dropped so the model never presents old
 * pages as recent results.
 */
export function filterSourcesByFreshness<T extends { publishedAt?: string }>(
  sources: readonly T[],
  freshness: WebSearchFreshness | undefined,
  nowMs = Date.now(),
): T[] {
  if (!freshness) return [...sources];
  const cutoff = nowMs - FRESHNESS_MS[freshness];
  return sources.filter((source) => {
    if (!source.publishedAt) return true;
    const published = Date.parse(source.publishedAt);
    return !Number.isFinite(published) || published >= cutoff;
  });
}
