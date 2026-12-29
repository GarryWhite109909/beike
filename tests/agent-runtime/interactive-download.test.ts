import { readFile, writeFile } from 'node:fs/promises';
import { describe, expect, it, vi } from 'vitest';
import type { NextRequest } from 'next/server';
import { GET } from '@/app/api/stages/[id]/scenes/download/route';
import { buildInteractiveDownload } from '@/lib/server/agent-runtime/interactive-download';
import type { Scene } from '@/lib/types/stage';

const store = vi.hoisted(() => ({ loadDocument: vi.fn() }));
vi.mock('@/lib/config/feature-flags', () => ({ isServerPersistenceConfigured: () => true }));
vi.mock('@/lib/server/identity/with-owner', () => ({
  withRequestOwner: (_req: unknown, run: Function) =>
    run({ ownerId: 'teacher' }, new Headers({ 'set-cookie': 'session=test' })),
}));
vi.mock('@/lib/server/agent-runtime/owner-scoped-documents', () => ({
  getOwnerScopedDocumentStore: (ownerId: string) => {
    expect(ownerId).toBe('teacher');
    return store;
  },
}));

const scene = (html: string) =>
  ({
    id: 'model',
    type: 'interactive',
    title: '打点计时器',
    content: { type: 'interactive', html },
  }) as Extract<Scene, { type: 'interactive' }>;
const request = () =>
  GET(
    new Request('https://example.test/api/stages/demo/scenes/download?scene=model') as NextRequest,
    { params: Promise.resolve({ id: 'demo' }) },
  );
describe('single interactive file', () => {
  it('does not expose another course or a missing page', async () => {
    for (const doc of [null, { scenes: [] }, { scenes: [{ id: 'model', type: 'slide' }] }]) {
      store.loadDocument.mockResolvedValueOnce(doc);
      const result = await request();
      expect(result.status).toBe(404);
      expect(result.headers.get('set-cookie')).toBe('session=test');
    }
  });
  it('withholds downloads with unresolved scripts', async () => {
    store.loadDocument.mockResolvedValueOnce({
      scenes: [scene('<script src="https://example.test/no.js"></script>')],
    });
    expect((await request()).status).toBe(422);
  });
  it('embeds the deployed Three.js module and its controls', async () => {
    const source =
      '<script type="importmap">{"imports":{"three":"/vendor/interactive/three@0.160.0/build/three.module.js","three/addons/":"/vendor/interactive/three@0.160.0/examples/jsm/"}}</script><script type="module">import * as THREE from "three";import { OrbitControls } from "three/addons/controls/OrbitControls.js";document.body.textContent=THREE.REVISION+" "+OrbitControls.name;</script>';
    const result = await buildInteractiveDownload('class', scene(source));
    if (!result.ok) throw Error(result.reason);
    expect(result.html).toContain('base64,');
    if (process.env.WRITE_HTML_FIXTURES) await writeFile('output/three-test.html', result.html);
  });
  it('delivers only the current page with the same owner cookie and a sandbox', async () => {
    const html = await readFile('public/learning-plaza/ticker-timer-3d.html', 'utf8');
    store.loadDocument.mockResolvedValueOnce({
      scenes: [scene(html), { id: 'other', title: 'OTHER_PAGE_SENTINEL' }],
    });
    const response = await request();
    expect(response.status).toBe(200);
    expect(response.headers.get('content-disposition')).toContain('attachment');
    expect(response.headers.get('set-cookie')).toBe('session=test');
    const file = await response.text();
    expect(file).toContain('sandbox="allow-scripts"');
    expect(file).not.toContain('OTHER_PAGE_SENTINEL');
    if (process.env.WRITE_HTML_FIXTURES) await writeFile('output/timer-offline.html', file);
  });
});
