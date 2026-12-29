import 'server-only';

import { searchWithBaidu } from './baidu';
import { searchWithBocha } from './bocha';
import { searchWithBrave } from './brave';
import { searchWithClaude } from './claude';
import { searchWithDeepSeek } from './deepseek';
import { searchWithDoubao } from './doubao';
import { searchWithExa } from './exa';
import { filterSourcesByFreshness } from './freshness';
import { searchWithFirecrawl } from './firecrawl';
import { searchWithKimi } from './kimi';
import { searchWithMiniMax } from './minimax';
import { searchWithSearxng } from './searxng';
import { searchWithTavily } from './tavily';
import type { WebSearchFreshness, WebSearchResult } from '@/lib/types/web-search';
import type { WebSearchProviderId } from './types';

export { formatSearchResultsAsContext } from './format';
export { filterSourcesByFreshness, freshnessStartDate, isWebSearchFreshness } from './freshness';

export async function searchWeb(params: {
  providerId: WebSearchProviderId;
  query: string;
  apiKey?: string;
  maxResults?: number;
  freshness?: WebSearchFreshness;
  baseUrl?: string;
  claudeModelId?: string;
  signal?: AbortSignal;
}): Promise<WebSearchResult> {
  const {
    providerId,
    query,
    apiKey = '',
    maxResults,
    freshness,
    baseUrl,
    claudeModelId,
    signal,
  } = params;

  const abortOptions = signal ? { signal } : {};
  const freshOptions = freshness ? { freshness } : {};

  let result: WebSearchResult;
  switch (providerId) {
    case 'baidu':
      result = await searchWithBaidu({
        query,
        apiKey,
        maxResults,
        baseUrl,
        ...abortOptions,
      });
      break;
    case 'bocha':
      result = await searchWithBocha({
        query,
        apiKey,
        maxResults,
        baseUrl,
        ...freshOptions,
        ...abortOptions,
      });
      break;
    case 'brave':
      result = await searchWithBrave({
        query,
        apiKey: apiKey || undefined,
        maxResults,
        baseUrl,
        ...freshOptions,
        ...abortOptions,
      });
      break;
    case 'claude':
      result = await searchWithClaude({
        query,
        apiKey,
        modelId: claudeModelId,
        baseUrl,
        maxResults,
        ...abortOptions,
      });
      break;
    case 'deepseek':
      result = await searchWithDeepSeek({ query, apiKey, maxResults, baseUrl, ...abortOptions });
      break;
    case 'doubao':
      result = await searchWithDoubao({ query, apiKey, maxResults, baseUrl, ...abortOptions });
      break;
    case 'exa':
      result = await searchWithExa({
        query,
        apiKey,
        maxResults,
        baseUrl,
        ...freshOptions,
        ...abortOptions,
      });
      break;
    case 'firecrawl':
      result = await searchWithFirecrawl({ query, apiKey, maxResults, baseUrl, ...abortOptions });
      break;
    case 'kimi':
      result = await searchWithKimi({ query, apiKey, maxResults, baseUrl, ...abortOptions });
      break;
    case 'minimax':
      result = await searchWithMiniMax({ query, apiKey, maxResults, baseUrl, ...abortOptions });
      break;
    case 'searxng':
      result = await searchWithSearxng({
        query,
        maxResults,
        baseUrl,
        ...freshOptions,
        ...abortOptions,
      });
      break;
    case 'tavily':
      result = await searchWithTavily({
        query,
        apiKey,
        maxResults,
        baseUrl,
        ...freshOptions,
        ...abortOptions,
      });
      break;
    default: {
      const exhaustive: never = providerId;
      throw new Error(`Unsupported web search provider: ${exhaustive}`);
    }
  }

  // Providers that do not filter by date natively still report publication
  // dates (DeepSeek, Doubao, MiniMax, ...); drop clearly stale hits here.
  if (freshness) {
    return { ...result, sources: filterSourcesByFreshness(result.sources, freshness) };
  }
  return result;
}
