import type { NextRequest } from 'next/server';
import { isServerPersistenceConfigured } from '@/lib/config/feature-flags';
import { getOwnerScopedDocumentStore } from '@/lib/server/agent-runtime/owner-scoped-documents';
import { ownerJson, ownerNotFound } from '@/lib/server/agent-runtime/route-response';
import { withRequestOwner } from '@/lib/server/identity/with-owner';
import { buildInteractiveDownload } from '@/lib/server/agent-runtime/interactive-download';

export const runtime = 'nodejs';

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  if (!isServerPersistenceConfigured()) return new Response('Not found', { status: 404 });
  return withRequestOwner(req, async ({ ownerId }, headers) => {
    const { id } = await params;
    const sceneId = new URL(req.url).searchParams.get('scene');
    const store = await getOwnerScopedDocumentStore(ownerId);
    const doc = await store.loadDocument(id);
    const scene = doc?.scenes.find((item) => item.id === sceneId);
    if (scene?.type !== 'interactive') return ownerNotFound(headers);
    const file = await buildInteractiveDownload(id, scene, req.signal);
    if (!file.ok) return ownerJson({ error: file.reason }, 422, headers);
    const name =
      Array.from(scene.title.toWellFormed().replace(/[\\/:*?"<>|\x00-\x1F]/g, '_'))
        .slice(0, 80)
        .join('') || 'model';
    const responseHeaders = new Headers(headers);
    responseHeaders.set('Cache-Control', 'private, no-store');
    responseHeaders.set('Content-Type', 'text/html; charset=utf-8');
    responseHeaders.set('X-Content-Type-Options', 'nosniff');
    responseHeaders.set(
      'Content-Disposition',
      `attachment; filename="model.html"; filename*=UTF-8''${encodeURIComponent(name).replace(/'/g, '%27')}.html`,
    );
    return new Response(file.html, { headers: responseHeaders });
  });
}
