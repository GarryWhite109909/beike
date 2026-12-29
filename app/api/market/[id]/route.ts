/**
 * One market item's state.
 *
 *   POST /api/market/:id  { action: 'install' | 'uninstall' | 'enable' | 'disable' }
 *
 * Installing switches the item on. Uninstalling leaves the switch alone, so a
 * later reinstall restores the owner's own choice. A skill is never
 * uninstalled (it ships with the product); only its switch is the owner's.
 */
import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';

import { isAgentRuntimeConfigured } from '@/lib/config/feature-flags';
import { withRequestOwner } from '@/lib/server/identity/with-owner';
import { writeMarketState, type MarketStatePatch } from '@/lib/server/market/store';
import { marketViews } from '@/lib/server/market/view';

export const runtime = 'nodejs';

type Params = { params: Promise<{ id: string }> };

const ACTIONS = ['install', 'uninstall', 'enable', 'disable'] as const;
type Action = (typeof ACTIONS)[number];

function patchFor(action: Action): MarketStatePatch {
  switch (action) {
    case 'install':
      return { installed: true, enabled: true };
    case 'uninstall':
      return { installed: false };
    case 'enable':
      return { enabled: true };
    case 'disable':
      return { enabled: false };
  }
}

export async function POST(req: NextRequest, { params }: Params) {
  if (!isAgentRuntimeConfigured()) return new Response('Not found', { status: 404 });
  const { id } = await params;
  const itemId = decodeURIComponent(id);

  return withRequestOwner(req, async ({ ownerId }, responseHeaders) => {
    let action: unknown;
    try {
      action = (await req.json())?.action;
    } catch {
      return NextResponse.json(
        { error: 'invalid_json', message: 'A JSON body with an action is required.' },
        { status: 400, headers: responseHeaders },
      );
    }
    if (typeof action !== 'string' || !ACTIONS.includes(action as Action)) {
      return NextResponse.json(
        { error: 'unknown_action', message: 'Use install, uninstall, enable or disable.' },
        { status: 400, headers: responseHeaders },
      );
    }

    const before = await marketViews(ownerId);
    const item = before.find((view) => view.id === itemId);
    if (!item) {
      return NextResponse.json(
        { error: 'unknown_item', message: 'This item is not in the catalog.' },
        { status: 404, headers: responseHeaders },
      );
    }
    if (item.type === 'skill' && (action === 'install' || action === 'uninstall')) {
      return NextResponse.json(
        { error: 'skill_always_installed', message: 'A built-in skill can only be enabled or disabled.' },
        { status: 400, headers: responseHeaders },
      );
    }
    if (action === 'install' && item.availability !== 'ready') {
      return NextResponse.json(
        {
          error: 'unavailable',
          message: item.unavailableReason ?? 'This item cannot be installed yet.',
        },
        { status: 409, headers: responseHeaders },
      );
    }

    await writeMarketState(ownerId, itemId, patchFor(action as Action));
    const after = await marketViews(ownerId);
    return NextResponse.json(
      { item: after.find((view) => view.id === itemId) ?? null },
      { headers: responseHeaders },
    );
  });
}