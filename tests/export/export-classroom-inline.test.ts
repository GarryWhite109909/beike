import { describe, it, expect } from 'vitest';
import { inlineSceneContent } from '@/lib/export/use-export-classroom';

const fetchImpl = (async (_url: string) => {
  if (_url === 'https://cdn.tailwindcss.com')
    return new Response('/*tw*/', { status: 200, headers: { 'content-type': 'text/javascript' } });
  return new Response('', { status: 404 });
}) as unknown as typeof fetch;

type AnyContent = Record<string, unknown>;

describe('inlineSceneContent', () => {
  it('inlines external assets in an interactive scene content.html', async () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const content: any = {
      type: 'interactive',
      html: '<script src="https://cdn.tailwindcss.com"></script>',
      url: 'https://x',
    };
    const { content: out, report } = await inlineSceneContent(content, { fetchImpl });
    expect((out as unknown as AnyContent).html).toContain('data:text/javascript;base64,');
    expect((out as unknown as AnyContent).html).not.toContain('cdn.tailwindcss.com');
    expect(report.inlined).toContain('https://cdn.tailwindcss.com');
  });

  it('passes through non-interactive scenes untouched (same reference)', async () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const content: any = { type: 'slide', elements: [] };
    const { content: out, report } = await inlineSceneContent(content, { fetchImpl });
    expect(out).toBe(content);
    expect(report.inlined).toEqual([]);
  });

  it('passes through interactive scenes with no html (url-only) untouched', async () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const content: any = { type: 'interactive', url: 'https://x' };
    const { content: out } = await inlineSceneContent(content, { fetchImpl });
    expect(out).toBe(content);
  });

  it('preserves other content fields while replacing html', async () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const content: any = {
      type: 'interactive',
      html: '<img src="https://cdn.tailwindcss.com">',
      widgetType: 'game',
      url: 'u',
    };
    const { content: out } = await inlineSceneContent(content, { fetchImpl });
    expect((out as unknown as AnyContent).widgetType).toBe('game');
    expect((out as unknown as AnyContent).url).toBe('u');
  });

describe('inlineSceneContent offline report', () => {
  const offlineOf = async (html: string, options?: Parameters<typeof inlineSceneContent>[1]) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const content: any = { type: 'interactive', html, url: 'https://x' };
    const { report, offline } = await inlineSceneContent(content, options);
    return { report, offline };
  };

  it('reports a page whose inlining was skipped for scoped import maps', async () => {
    const { offline } = await offlineOf(
      '<script type="importmap">' +
        '{"imports":{"dep":"https://cdn.test/dep.js"},' +
        '"scopes":{"/a/":{"dep":"https://cdn.test/scoped.js"}}}' +
        '</script>' +
        '<script type="module">import { x } from "dep"; console.log(x);</script>',
    );
    expect(offline.broken).toBe(true);
    expect(offline.reasons).toContain('unsupported-importmap-scopes');
  });

  it('reports a module specifier that no import map resolves', async () => {
    const { offline } = await offlineOf(
      '<script type="module">import { x } from "bare-dep"; console.log(x);</script>',
    );
    expect(offline.broken).toBe(false);
    expect(offline.unbundled).toContain('bare-dep');
  });

  it('does not count a fetch failure twice', async () => {
    const { report, offline } = await offlineOf('<img src="https://cdn.test/missing.png">', {
      fetchImpl,
    });
    expect(report.failed.map((failure) => failure.url)).toContain(
      'https://cdn.test/missing.png',
    );
    expect(offline.unbundled).not.toContain('https://cdn.test/missing.png');
  });

  it('stays quiet about media an export skips on purpose', async () => {
    const { report, offline } = await offlineOf(
      '<video src="https://cdn.test/clip.mp4"></video>',
      { fetchImpl, skipMedia: true },
    );
    expect(report.failed).toEqual([]);
    expect(offline.unbundled).toEqual([]);
  });

  it('has nothing to report for a non-interactive scene', async () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const content: any = { type: 'slide', elements: [] };
    const { offline } = await inlineSceneContent(content);
    expect(offline).toEqual({ broken: false, reasons: [], unbundled: [] });
  });
});
});

