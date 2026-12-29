/**
 * The market catalog with this owner's state.
 *
 *   GET /api/market -> { items: [{ id, type, title, state, effectiveEnabled, ... }] }
 *
 * One endpoint for all three tabs, so a plugin, the skills it provides and a
 * connector can never disagree about what is installed.
 */
import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';

import { isAgentRuntimeConfigured } from '@/lib/config/feature-flags';
import { withRequestOwner } from '@/lib/server/identity/with-owner';
import { marketViews } from '@/lib/server/market/view';

export const runtime = 'nodejs';

export async function GET(req: NextRequest) {
  if (!isAgentRuntimeConfigured()) return new Response('Not found', { status: 404 });
  return withRequestOwner(req, async ({ ownerId }, responseHeaders) => {
    const items = await marketViews(ownerId);
    return NextResponse.json({ items }, { headers: responseHeaders });
  });
}