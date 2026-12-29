import type { NextRequest } from 'next/server';
import { isAgentRuntimeConfigured } from '@/lib/config/feature-flags';
import { isPBLRoleSession } from '@/lib/pbl/v3/session-kind';
import { withRequestOwner } from '@/lib/server/identity/with-owner';
import { getAgentSessionStore } from '@/lib/server/agent-runtime/store';
import { fileHistory } from '@/lib/server/agent-runtime/work-file-history';
import { terminalFiles, terminalFile } from '@/lib/server/agent-runtime/terminal-files';

export const runtime = 'nodejs';
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  if (!isAgentRuntimeConfigured()) return new Response(null, { status: 404 });
  return withRequestOwner(req, async ({ ownerId }, headers) => {
    const { id } = await params;
    const missing = () => new Response(null, { status: 404, headers });
    if (isPBLRoleSession(id)) return missing();
    const store = await getAgentSessionStore();
    const session = await store.getSession(id);
    if (!session || session.ownerId !== ownerId) return missing();
    headers.set('Cache-Control', 'private, no-store');
    const local = new URL(req.url).searchParams.get('terminal');
    if (local !== null) {
      const result = await terminalFile(id, local).catch(() => null);
      if (!result) return missing();
      headers.set('Content-Type', 'application/octet-stream');
      headers.set(
        'Content-Disposition',
        "attachment; filename*=UTF-8''" + encodeURIComponent(result.filename),
      );
      headers.set('Content-Security-Policy', "default-src 'none'; sandbox");
      headers.set('X-Content-Type-Options', 'nosniff');
      return new Response(result.bytes, { headers });
    }
    const versions = await fileHistory(store, id, req.signal);
    const files = [...versions]
      .reverse()
      .filter(([, v]) => v.confirmed)
      .map(([key, v]) => ({ key, filename: v.filename }));
    return Response.json([...(await terminalFiles(id)), ...files], { headers });
  });
}
