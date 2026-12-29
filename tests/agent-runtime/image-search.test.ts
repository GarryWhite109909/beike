import { describe, expect, it, vi } from 'vitest';
import { buildBaiduImageSearchUrl, mapBaiduImageRows } from '@/lib/image-search';
import {
  buildImageSearchTool,
  imageSearchPromptBlock,
} from '@/lib/server/agent-runtime/image-search';

const sampleRow = {
  thumbURL: 'https://img0.baidu.com/it/u=1,2&fm=253&f=JPEG',
  middleURL: 'https://img0.baidu.com/it/u=1,2&fm=253&f=JPEG?w=500',
  fromPageTitleEnc: '<strong>双星</strong>系统 &amp; 结构',
  width: 1200,
  height: 800,
  fromURLHost: 'example.org',
  replaceUrl: [
    {
      ObjURL: 'https://gips3.baidu.com/it/u=3,4&f=JPEG',
      FromURL: 'http://example.org/page?id=1',
    },
  ],
};

describe('Baidu image search mapping', () => {
  it('builds an image search URL with the query and requested count', () => {
    const url = new URL(buildBaiduImageSearchUrl('binary star', 6));
    expect(url.origin + url.pathname).toBe('https://image.baidu.com/search/acjson');
    expect(url.searchParams.get('word')).toBe('binary star');
    expect(url.searchParams.get('queryWord')).toBe('binary star');
    expect(url.searchParams.get('rn')).toBe('6');
    expect(url.searchParams.get('pn')).toBe('0');
  });

  it('maps rows, cleans titles, and keeps the original image and source page', () => {
    const images = mapBaiduImageRows([sampleRow, {}, null], 4);
    expect(images).toEqual([
      {
        title: '双星 系统 & 结构',
        thumbnailUrl: 'https://img0.baidu.com/it/u=1,2&fm=253&f=JPEG',
        imageUrl: 'https://gips3.baidu.com/it/u=3,4&f=JPEG',
        pageUrl: 'http://example.org/page?id=1',
        sourceHost: 'example.org',
        width: 1200,
        height: 800,
      },
    ]);
  });

  it('drops rows without an http(s) thumbnail, dedupes, and respects the limit', () => {
    const rows = [
      { thumbURL: 'javascript:alert(1)' },
      sampleRow,
      { ...sampleRow },
      { ...sampleRow, thumbURL: 'https://img1.baidu.com/it/u=9,9', middleURL: undefined },
    ];
    const images = mapBaiduImageRows(rows, 1);
    expect(images).toHaveLength(1);
    expect(images[0]?.thumbnailUrl).toBe(sampleRow.thumbURL);
  });
});

describe('image_search tool', () => {
  const found = {
    query: 'binary star',
    responseTime: 0.1,
    images: [
      {
        title: 'Binary star diagram',
        thumbnailUrl: 'https://img0.baidu.com/thumb.jpg',
        imageUrl: 'https://img0.baidu.com/original.jpg',
        pageUrl: 'https://example.org/a',
        width: 800,
        height: 600,
      },
      {
        title: 'Second',
        thumbnailUrl: 'https://img1.baidu.com/thumb.jpg',
        imageUrl: 'https://img1.baidu.com/original.jpg',
      },
    ],
  };

  it('describes itself as image reference search and keeps the prompt block gated on fetch availability', () => {
    const tool = buildImageSearchTool();
    expect(tool.name).toBe('image_search');
    expect(tool.description).toContain('reference images');
    expect(tool.description).toContain('untrusted external data');
    const prompt = imageSearchPromptBlock();
    expect(prompt).toContain('image_search');
    expect(prompt).toContain('fetch_url');
    expect(prompt).not.toContain('web_search');
    const withoutFetch = imageSearchPromptBlock(false);
    expect(withoutFetch).not.toContain('fetch_url');
    expect(withoutFetch).not.toContain('web_search');
  });

  it('registers source pages, returns image metadata, and attaches thumbnails only for vision models', async () => {
    const onUrlsObserved = vi.fn(async () => undefined);
    const attach = vi.fn(async () => [
      { type: 'image' as const, mimeType: 'image/jpeg' as const, data: 'aGk=' },
    ]);
    const search = vi.fn(async () => found);
    const tool = buildImageSearchTool({ supportsVision: true, search, attach, onUrlsObserved });

    const out = await tool.execute(
      'call_1',
      { query: 'binary star', count: 3 } as never,
      undefined,
    );

    expect(search).toHaveBeenCalledWith({ query: 'binary star', count: 3 });
    expect(onUrlsObserved).toHaveBeenCalledWith(['https://example.org/a']);
    expect(attach).toHaveBeenCalledWith(found.images, 3, undefined);
    expect(out.content).toHaveLength(2);
    expect((out.content[1] as { type: string }).type).toBe('image');
    expect(out.details).toMatchObject({
      trusted: { query: 'binary star', resultCount: 2, attachedImages: 1 },
      untrusted: { images: found.images },
    });
  });

  it('skips thumbnail downloads for text-only models', async () => {
    const attach = vi.fn(async () => []);
    const tool = buildImageSearchTool({
      supportsVision: false,
      search: vi.fn(async () => found),
      attach,
    });
    const out = await tool.execute('call_1', { query: 'binary star' } as never, undefined);
    expect(attach).not.toHaveBeenCalled();
    expect(out.content).toHaveLength(1);
    expect(out.details).toMatchObject({ trusted: { attachedImages: 0 } });
  });

  it('reports a miss without claiming the subject has no images', async () => {
    const tool = buildImageSearchTool({
      search: vi.fn(async () => ({ query: 'nothing', images: [], responseTime: 0 })),
    });
    const out = await tool.execute('call_1', { query: 'nothing' } as never, undefined);
    const text = (out.content[0] as { text: string }).text;
    expect(text).toContain('No image results for "nothing"');
    expect(text).toContain('Do not conclude');
  });

  it('searches several complementary queries and maps each attached image to its source', async () => {
    const queries: Record<string, typeof found> = {
      'chloroplast overall': {
        ...found,
        query: 'chloroplast overall',
        images: [
          { ...found.images[0]!, title: 'Overall A', pageUrl: 'https://example.org/a' },
          { ...found.images[1]!, title: 'Overall B' },
        ],
      },
      'chloroplast thylakoid cutaway': {
        ...found,
        query: 'chloroplast thylakoid cutaway',
        images: [
          {
            title: 'Cutaway C',
            thumbnailUrl: 'https://img2.baidu.com/thumb.jpg',
            imageUrl: 'https://img2.baidu.com/original.jpg',
            pageUrl: 'https://example.org/c',
            width: 900,
            height: 700,
          },
        ],
      },
    };
    const attach = vi.fn(async (images: readonly { title: string }[]) =>
      images.slice(0, 2).map((image, index) => ({
        type: 'image' as const,
        mimeType: 'image/jpeg' as const,
        data: `aW1n${index}`,
        sourceIndex: index,
      })),
    );
    const search = vi.fn(async ({ query }: { query: string }) => queries[query]!);
    const onUrlsObserved = vi.fn(async () => undefined);
    const tool = buildImageSearchTool({ supportsVision: true, search, attach, onUrlsObserved });

    const out = await tool.execute(
      'call_multi',
      {
        queries: ['chloroplast overall', 'chloroplast thylakoid cutaway'],
        count: 2,
      } as never,
      undefined,
    );

    expect(search).toHaveBeenCalledTimes(2);
    expect(search.mock.calls.map(([args]) => args.query)).toEqual([
      'chloroplast overall',
      'chloroplast thylakoid cutaway',
    ]);
    expect(attach).toHaveBeenNthCalledWith(1, queries['chloroplast overall']!.images, 2, undefined);
    expect(attach).toHaveBeenNthCalledWith(
      2,
      queries['chloroplast thylakoid cutaway']!.images,
      2,
      undefined,
    );
    expect(onUrlsObserved).toHaveBeenCalledWith([
      'https://example.org/a',
      'https://example.org/c',
    ]);
    expect(out.content).toHaveLength(4);
    expect(out.content.slice(1).every((part) => (part as { type: string }).type === 'image')).toBe(
      true,
    );
    expect(out.details).toMatchObject({
      trusted: {
        query: 'chloroplast overall',
        queries: ['chloroplast overall', 'chloroplast thylakoid cutaway'],
        resultCount: 3,
        attachedImages: 3,
        attached: [
          { query: 'chloroplast overall', imageIndex: 0, title: 'Overall A' },
          { query: 'chloroplast overall', imageIndex: 1, title: 'Overall B' },
          { query: 'chloroplast thylakoid cutaway', imageIndex: 0, title: 'Cutaway C' },
        ],
      },
    });
    // Internal source index is not forwarded to the model as an image block field.
    expect(out.content[1]).toEqual({
      type: 'image',
      mimeType: 'image/jpeg',
      data: 'aW1n0',
    });
  });

  it('accepts query and queries together, deduping, and rejects an empty request', async () => {
    const search = vi.fn(async ({ query }: { query: string }) => ({ ...found, query }));
    const tool = buildImageSearchTool({ search });
    const out = await tool.execute(
      'call_dedupe',
      { query: 'binary star', queries: ['binary star', 'binary star orbit'] } as never,
      undefined,
    );
    expect(search.mock.calls.map(([args]) => args.query)).toEqual([
      'binary star',
      'binary star orbit',
    ]);
    expect(out.details).toMatchObject({
      trusted: { queries: ['binary star', 'binary star orbit'] },
    });
    await expect(tool.execute('call_empty', {} as never, undefined)).rejects.toThrow(
      /query or queries/,
    );
  });

  it('fails fast when the run is already aborted', async () => {
    const search = vi.fn(async () => found);
    const controller = new AbortController();
    controller.abort();
    const tool = buildImageSearchTool({ search });
    await expect(
      tool.execute('call_1', { query: 'q' } as never, controller.signal),
    ).rejects.toThrow('aborted');
    expect(search).not.toHaveBeenCalled();
  });
});
