import { describe, expect, it } from 'vitest';
import { formatSearchResultsAsContext } from '@/lib/web-search/format';
import { filterSourcesByFreshness, freshnessStartDate } from '@/lib/web-search/freshness';

const base = {
  answer: '',
  query: 'q',
  responseTime: 0.1,
};

describe('formatSearchResultsAsContext', () => {
  it('returns an empty string when there is no answer and no source', () => {
    expect(formatSearchResultsAsContext({ ...base, sources: [] })).toBe('');
  });

  it('keeps site, date and a long excerpt for every source, and marks results untrusted', () => {
    const long = 'word '.repeat(400);
    const text = formatSearchResultsAsContext({
      ...base,
      answer: 'Short answer',
      sources: [
        {
          title: 'Binary star',
          url: 'https://example.org/binary',
          content: long,
          score: 1,
          publishedAt: '2026-12-01T00:00:00.000Z',
          siteName: 'Example Org',
        },
      ],
    });
    expect(text).toContain('Short answer');
    expect(text).toContain(
      '1. [Binary star](https://example.org/binary) (Example Org · 2026-12-01T00:00:00.000Z)',
    );
    expect(text).toContain('word word word');
    // Old 200-char truncation would cut this excerpt well before its end.
    expect(text).toContain('word word word word word word');
    expect(text.length).toBeGreaterThan(500);
    expect(text).toContain('untrusted external data');
    expect(text).toContain('fetch_url');
  });

  it('caps the number of sources', () => {
    const sources = Array.from({ length: 20 }, (_, i) => ({
      title: `S${i}`,
      url: `https://example.org/${i}`,
      content: 'x',
      score: 1,
    }));
    const text = formatSearchResultsAsContext({ ...base, sources });
    expect(text).toContain('12. [S11]');
    expect(text).not.toContain('13. [S12]');
  });
});

describe('filterSourcesByFreshness', () => {
  const now = Date.parse('2026-12-17T00:00:00.000Z');
  const sources = [
    { title: 'recent', publishedAt: '2026-12-10T00:00:00.000Z' },
    { title: 'old', publishedAt: '2026-01-01T00:00:00.000Z' },
    { title: 'undated' },
  ];

  it('keeps sources inside the window and undated sources', () => {
    expect(filterSourcesByFreshness(sources, 'month', now).map((s) => s.title)).toEqual([
      'recent',
      'undated',
    ]);
  });

  it('drops stale dated sources for tighter windows', () => {
    expect(filterSourcesByFreshness(sources, 'week', now).map((s) => s.title)).toEqual([
      'recent',
      'undated',
    ]);
    expect(filterSourcesByFreshness(sources, 'year', now).map((s) => s.title)).toEqual([
      'recent',
      'old',
      'undated',
    ]);
  });

  it('returns all sources unchanged when no freshness is requested', () => {
    expect(filterSourcesByFreshness(sources, undefined, now)).toEqual(sources);
  });

  it('computes an ISO start date for providers that filter by publish date', () => {
    expect(freshnessStartDate('week', new Date(now))).toBe('2026-12-10');
  });
});
