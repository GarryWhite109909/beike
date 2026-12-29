import type { NextRequest } from 'next/server';
import { isPBLRoleSession } from '@/lib/pbl/v3/session-kind';
import { isAgentRuntimeConfigured } from '@/lib/config/feature-flags';
import { getAgentSessionStore } from '@/lib/server/agent-runtime/store';
import { withRequestOwner } from '@/lib/server/identity/with-owner';
import { findPublishedFile, prepareWorkFile } from '@/lib/server/agent-runtime/publish-file';
import {
  buildInlineViewer,
  deliverableKind,
  imageContentType,
  isHtmlDeliverable,
} from '@/lib/server/agent-runtime/file-viewer';

export const runtime = 'nodejs';

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string; key: string }> },
) {
  if (!isAgentRuntimeConfigured()) return new Response('Not found', { status: 404 });
  return withRequestOwner(req, async ({ ownerId }, headers) => {
    const { id, key } = await params;
    const missing = () => new Response('Not found', { status: 404, headers });
    if (isPBLRoleSession(id)) return missing();
    const store = await getAgentSessionStore();
    const meta = await store.getSession(id);
    if (!meta || meta.ownerId !== ownerId) return missing();
    const file = await findPublishedFile(store, id, key, req.signal);
    if (!file) return missing();

    const query = new URL(req.url).searchParams;
    const encodedName = encodeURIComponent(file.filename).replaceAll('(', '%28').replaceAll(')', '%29');
    const baseHref = '/api/agent/sessions/' + encodeURIComponent(id) + '/files/' + encodeURIComponent(key);
    const kind = deliverableKind(file.filename);
    headers.set('Cache-Control', 'private, no-store');
    headers.set('X-Content-Type-Options', 'nosniff');
    headers.set('Referrer-Policy', 'no-referrer');

    // Lightweight description used by the workspace's right-hand preview pane.
    if (query.get('meta') === '1') {
      headers.set('Content-Type', 'application/json; charset=utf-8');
      return new Response(
        JSON.stringify({
          sessionId: id,
          key,
          filename: file.filename,
          kind,
          bytes: Buffer.byteLength(file.content),
          viewUrl: kind === 'html' ? baseHref + '?view=1' : null,
          rawUrl: kind === 'text' ? baseHref + '?raw=1' : null,
          inlineUrl: kind === 'image' || kind === 'pdf' ? baseHref + '?inline=1' : null,
          downloadUrl: baseHref + '?download=1',
        }),
        { headers },
      );
    }

    if (query.get('raw') === '1' && kind === 'text') {
      headers.set('Content-Type', 'text/plain; charset=utf-8');
      headers.set('Content-Disposition', "inline; filename*=UTF-8''" + encodedName);
      return new Response(file.content, { headers });
    }

    const preview =
      isHtmlDeliverable(file.filename) &&
      query.get('view') === '1' &&
      query.get('download') !== '1';
    const embed = preview && query.get('embed') === '1';
    const inline =
      (kind === 'image' || kind === 'pdf') && query.get('inline') === '1';

    const body = await prepareWorkFile(file, req.signal);
    let contentType = 'application/octet-stream';
    let disposition = 'attachment';
    const format = file.filename.endsWith('.docx')
      ? 'wordprocessingml.document'
      : file.filename.endsWith('.xlsx')
        ? 'spreadsheetml.sheet'
        : undefined;
    if (preview) {
      contentType = 'text/html; charset=utf-8';
      disposition = 'inline';
    } else if (inline && kind === 'image') {
      contentType = imageContentType(file.filename) ?? 'application/octet-stream';
      disposition = 'inline';
    } else if (inline && kind === 'pdf') {
      contentType = 'application/pdf';
      disposition = 'inline';
    } else if (format) {
      contentType = 'application/vnd.openxmlformats-officedocument.' + format;
    }
    headers.set('Content-Type', contentType);
    headers.set('Content-Disposition', disposition + "; filename*=UTF-8''" + encodedName);
    const output = preview && !embed && typeof body === 'string' ? buildInlineViewer(body, file.filename) : body;
    return new Response(typeof output === 'string' ? output : new Uint8Array(output), { headers });
  });
}
