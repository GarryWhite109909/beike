import { it, expect, vi } from 'vitest';
import type { NextRequest } from 'next/server';
import { GET } from '@/app/api/agent/sessions/[id]/files/[key]/route';
import { buildPublishFileTool } from '@/lib/server/agent-runtime/publish-file';
const store = vi.hoisted(() => ({ getSession: vi.fn(), readEventsAfter: vi.fn() }));
vi.mock('@/lib/server/agent-runtime/store', () => ({ getAgentSessionStore: () => store }));
vi.mock('@/lib/config/feature-flags', () => ({ isAgentRuntimeConfigured: () => true }));
vi.mock('@/lib/server/identity/with-owner', () => ({
  withRequestOwner: (
    _req: unknown,
    fn: (ctx: { ownerId: string }, headers: Headers) => unknown,
  ) => fn({ ownerId: 'owner' }, new Headers()),
}));
const file = { filename: '双星.txt', content: 'hello' };
const req = new Request('http://localhost/') as NextRequest;
async function download() {
  const result = await buildPublishFileTool('s1').execute('c', file as never);
  const key = (result.details as { href: string }).href.split('/').at(-1)!;
  return GET(req, { params: Promise.resolve({ id: 's1', key }) });
}
it('does not read events for a different owner', async () => {
  store.getSession.mockResolvedValue({ ownerId: 'other' });
  expect((await download()).status).toBe(404);
  expect(store.readEventsAfter).not.toHaveBeenCalled();
});
it('downloads only the owner file as an attachment', async () => {
  store.getSession.mockResolvedValue({ ownerId: 'owner' });
  store.readEventsAfter.mockResolvedValue([
    {
      id: 1,
      type: 'message_end',
      data: {
        message: {
          role: 'assistant',
          content: [{ type: 'toolCall', name: 'publish_file', arguments: file }],
        },
      },
    },
  ]);
  const res = await download();
  expect(res.status).toBe(200);
  expect(res.headers.get('Content-Disposition')).toContain(encodeURIComponent(file.filename));
  expect(res.headers.get('Cache-Control')).toContain('no-store');
  expect(await res.text()).toBe(file.content);
});

it('opens HTML deliverables inline in the in-app viewer and keeps download=1 as an attachment', async () => {
  store.getSession.mockResolvedValue({ ownerId: 'owner' });
  const htmlFile = {
    filename: '双星.html',
    content: '<!doctype html><html><head><title>双星</title></head><body><p id="note">hello</p></body></html>',
  };
  store.readEventsAfter.mockResolvedValue([
    {
      id: 1,
      type: 'message_end',
      data: {
        message: {
          role: 'assistant',
          content: [{ type: 'toolCall', name: 'publish_file', arguments: htmlFile }],
        },
      },
    },
  ]);
  const published = await buildPublishFileTool('s1').execute('c', htmlFile as never);
  const href = (published.details as { href: string }).href;
  const key = href.split('/').at(-1)!;
  expect((published.details as { previewHref: string }).previewHref).toBe(href + '?view=1');
  expect(JSON.stringify(published.content)).toContain('?view=1');
  expect(JSON.stringify(published.content)).toContain('?download=1');
  const preview = await GET(new Request('http://localhost/?view=1') as NextRequest, {
    params: Promise.resolve({ id: 's1', key }),
  });
  expect(preview.status).toBe(200);
  expect(preview.headers.get('Content-Type')).toContain('text/html');
  expect(preview.headers.get('Content-Disposition')).toMatch(/^inline/);
  const viewer = await preview.text();
  expect(viewer).toContain('返回知序');
  expect(viewer).toContain('下载 HTML');
  expect(viewer).toContain('?download=1');
  expect(viewer).toContain('sandbox="allow-scripts"');
  expect(viewer).not.toContain('Content-Disposition: attachment');
  const download = await GET(new Request('http://localhost/?download=1') as NextRequest, {
    params: Promise.resolve({ id: 's1', key }),
  });
  expect(download.headers.get('Content-Disposition')).toMatch(/^attachment/);
  expect(await download.text()).not.toContain('zx-bar');
});

it('returns preview metadata, toolbar-free embed mode and raw text for the right-hand pane', async () => {
  store.getSession.mockResolvedValue({ ownerId: 'owner' });
  const callEvent = (source: { filename: string; content: string }) => [
    {
      id: 1,
      type: 'message_end',
      data: {
        message: {
          role: 'assistant',
          content: [{ type: 'toolCall', name: 'publish_file', arguments: source }],
        },
      },
    },
  ];
  const htmlFile = {
    filename: '双星.html',
    content: '<!doctype html><html><head><title>双星</title></head><body><p id="note">hello</p></body></html>',
  };
  const published = await buildPublishFileTool('s1').execute('c', htmlFile as never);
  const htmlKey = (published.details as { href: string }).href.split('/').at(-1)!;
  store.readEventsAfter.mockResolvedValue(callEvent(htmlFile));
  const meta = await GET(new Request('http://localhost/?meta=1') as NextRequest, {
    params: Promise.resolve({ id: 's1', key: htmlKey }),
  });
  expect(meta.status).toBe(200);
  const info = (await meta.json()) as {
    filename: string;
    kind: string;
    viewUrl: string;
    downloadUrl: string;
  };
  expect(info).toMatchObject({ filename: '双星.html', kind: 'html' });
  expect(info.viewUrl).toBe('/api/agent/sessions/s1/files/' + htmlKey + '?view=1');
  expect(info.downloadUrl).toBe('/api/agent/sessions/s1/files/' + htmlKey + '?download=1');
  const embed = await GET(new Request('http://localhost/?view=1&embed=1') as NextRequest, {
    params: Promise.resolve({ id: 's1', key: htmlKey }),
  });
  expect(embed.headers.get('Content-Type')).toContain('text/html');
  expect(embed.headers.get('Content-Disposition')).toMatch(/^inline/);
  const embedded = await embed.text();
  expect(embedded).toContain('sandbox="allow-scripts"');
  expect(embedded).not.toContain('zx-bar');

  const noteFile = { filename: 'notes.md', content: '# 双星\n\n等质量双星绕共同质心转动。' };
  const notePublished = await buildPublishFileTool('s1').execute('c', noteFile as never);
  const noteKey = (notePublished.details as { href: string }).href.split('/').at(-1)!;
  store.readEventsAfter.mockResolvedValue(callEvent(noteFile));
  const noteMeta = await GET(new Request('http://localhost/?meta=1') as NextRequest, {
    params: Promise.resolve({ id: 's1', key: noteKey }),
  });
  const noteInfo = (await noteMeta.json()) as { kind: string; rawUrl: string };
  expect(noteInfo.kind).toBe('text');
  expect(noteInfo.rawUrl).toBe('/api/agent/sessions/s1/files/' + noteKey + '?raw=1');
  const raw = await GET(new Request('http://localhost/?raw=1') as NextRequest, {
    params: Promise.resolve({ id: 's1', key: noteKey }),
  });
  expect(raw.headers.get('Content-Type')).toContain('text/plain');
  expect(raw.headers.get('Content-Disposition')).toMatch(/^inline/);
  expect(await raw.text()).toBe(noteFile.content);
});
