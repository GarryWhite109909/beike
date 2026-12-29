import { beforeEach, describe, expect, it, vi } from 'vitest';

const proxyFetch = vi.hoisted(() => vi.fn());
vi.mock('@/lib/server/proxy-fetch', () => ({ proxyFetch }));

import { searchImages } from '@/lib/image-search';

beforeEach(() => {
  proxyFetch.mockReset();
});

describe('searchImages', () => {
  it('calls the keyless image endpoint and maps returned rows', async () => {
    proxyFetch.mockResolvedValueOnce(
      Response.json({
        data: [
          {
            thumbURL: 'https://img0.baidu.com/it/u=1,2&f=JPEG',
            fromPageTitleEnc: 'Binary star',
            width: 640,
            height: 480,
            replaceUrl: [
              { ObjURL: 'https://gips3.baidu.com/it/u=3,4', FromURL: 'https://example.org/p' },
            ],
          },
          {},
        ],
      }),
    );
    const result = await searchImages({ query: ' binary star ', count: 3 });
    expect(result.query).toBe('binary star');
    expect(result.images).toHaveLength(1);
    expect(result.images[0]).toMatchObject({
      title: 'Binary star',
      thumbnailUrl: 'https://img0.baidu.com/it/u=1,2&f=JPEG',
      imageUrl: 'https://gips3.baidu.com/it/u=3,4',
      pageUrl: 'https://example.org/p',
      width: 640,
      height: 480,
    });
    const [url, init] = proxyFetch.mock.calls[0]!;
    const parsed = new URL(String(url));
    expect(parsed.searchParams.get('word')).toBe('binary star');
    expect(parsed.searchParams.get('rn')).toBe('3');
    expect(init.method).toBe('GET');
    expect(init.headers.Referer).toBe('https://image.baidu.com/');
  });

  it('rejects an empty query and surfaces HTTP failures without vendor bodies', async () => {
    await expect(searchImages({ query: '   ' })).rejects.toThrow('nonempty query');
    proxyFetch.mockResolvedValueOnce(new Response('secret upstream body', { status: 503 }));
    await expect(searchImages({ query: 'q' })).rejects.toThrow('Image search failed (HTTP 503)');
  });

  it('forwards the abort signal to the request', async () => {
    proxyFetch.mockResolvedValueOnce(Response.json({ data: [] }));
    const signal = new AbortController().signal;
    await searchImages({ query: 'q', signal });
    expect(proxyFetch.mock.calls[0]![1].signal).toBe(signal);
  });
});
