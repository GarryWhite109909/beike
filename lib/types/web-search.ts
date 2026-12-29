export interface WebSearchSource {
  title: string;
  url: string;
  content: string;
  score: number;
  /** ISO-ish publication date reported by the provider, when it has one. */
  publishedAt?: string;
  /** Publisher / site name reported by the provider, when it has one. */
  siteName?: string;
}

export interface WebSearchResult {
  answer: string;
  sources: WebSearchSource[];
  query: string;
  responseTime: number;
}

/** Recency window a caller may request for search results. */
export type WebSearchFreshness = 'day' | 'week' | 'month' | 'year';
