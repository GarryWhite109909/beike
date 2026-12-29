import { isPBLRoleSession } from '@/lib/pbl/v3/session-kind';
import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';

import { HOST_AGENT_LIFECYCLE as LIFECYCLE } from '@/lib/agent-runtime/lifecycle';
import {
  hasPendingPermissionRequest,
  pendingPermissionRequests,
  resolvePermissionDecision,
} from '@/lib/server/agent-runtime/permission-requests';
import { getAgentSessionStore } from '@/lib/server/agent-runtime/store';
import { isAgentRuntimeConfigured } from '@/lib/config/feature-flags';
import { withRequestOwner } from '@/lib/server/identity/with-owner';

export const runtime = 'nodejs';

const MAX_PERMISSION_EVENTS = 2_000;
const MAX_REASON_LENGTH = 2_000;

interface PermissionRequestEvent {
  requestId?: unknown;
  toolCallId?: unknown;
  toolName?: unknown;
  input?: unknown;
  contract?: unknown;
}

interface PermissionResponseEvent {
  requestId?: unknown;
  decision?: unknown;
  reason?: unknown;
}

function pendingFromEvents(
  events: readonly { type: string; data: unknown }[],
): Array<Record<string, unknown>> {
  const responses = new Set<string>();
  for (const event of events) {
    if (event.type !== LIFECYCLE.permissionResponse && event.type !== LIFECYCLE.permissionDecision)
      continue;
    const data = (event.data ?? {}) as PermissionResponseEvent;
    if (typeof data.requestId === 'string') responses.add(data.requestId);
  }
  return events.flatMap((event) => {
    if (event.type !== LIFECYCLE.permissionRequest) return [];
    const data = (event.data ?? {}) as PermissionRequestEvent;
    if (typeof data.requestId !== 'string' || responses.has(data.requestId)) return [];
    return [
      {
        requestId: data.requestId,
        toolCallId: typeof data.toolCallId === 'string' ? data.toolCallId : data.requestId,
        toolName: typeof data.toolName === 'string' ? data.toolName : 'unknown',
        ...(data.input !== undefined ? { input: data.input } : {}),
        ...(data.contract !== undefined ? { contract: data.contract } : {}),
      },
    ];
  });
}

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  if (!isAgentRuntimeConfigured()) return new Response('Not found', { status: 404 });

  return withRequestOwner(req, async ({ ownerId }, responseHeaders) => {
    const { id } = await params;
    if (isPBLRoleSession(id))
      return new Response('Not found', { status: 404, headers: responseHeaders });
    const store = await getAgentSessionStore();
    const meta = await store.getSession(id);
    if (!meta || meta.ownerId !== ownerId) {
      return new Response('Not found', { status: 404, headers: responseHeaders });
    }
    const last = await store.lastEventSeq(id);
    const events = await store.readEventsAfter(id, Math.max(0, last - MAX_PERMISSION_EVENTS));
    const durable = pendingFromEvents(events);
    const live = pendingPermissionRequests(id);
    const byId = new Map(durable.map((request) => [String(request.requestId), request]));
    for (const item of live) {
      const request = item.request;
      if (!byId.has(request.requestId)) {
        byId.set(request.requestId, {
          requestId: request.requestId,
          toolCallId: request.toolCallId,
          toolName: request.toolName,
          input: request.input,
          contract: request.contract,
        });
      }
    }
    return NextResponse.json({ requests: [...byId.values()] }, { headers: responseHeaders });
  });
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  if (!isAgentRuntimeConfigured()) return new Response('Not found', { status: 404 });

  return withRequestOwner(req, async ({ ownerId }, responseHeaders) => {
    const { id } = await params;
    if (isPBLRoleSession(id))
      return new Response('Not found', { status: 404, headers: responseHeaders });
    const store = await getAgentSessionStore();
    const meta = await store.getSession(id);
    if (!meta || meta.ownerId !== ownerId) {
      return new Response('Not found', { status: 404, headers: responseHeaders });
    }
    if (meta.status !== 'running') {
      return NextResponse.json(
        { error: 'permission requests can only be answered while the session is running' },
        { status: 409, headers: responseHeaders },
      );
    }

    let body: { requestId?: unknown; decision?: unknown; reason?: unknown } = {};
    try {
      body = ((await req.json()) ?? {}) as typeof body;
    } catch {
      return NextResponse.json(
        { error: 'invalid JSON body' },
        { status: 400, headers: responseHeaders },
      );
    }
    const requestId = typeof body.requestId === 'string' ? body.requestId.trim() : '';
    const decision = body.decision;
    const reason =
      typeof body.reason === 'string' ? body.reason.trim().slice(0, MAX_REASON_LENGTH) : '';
    if (!requestId || (decision !== 'allow' && decision !== 'deny')) {
      return NextResponse.json(
        { error: 'requestId and decision (allow or deny) are required' },
        { status: 400, headers: responseHeaders },
      );
    }
    let localPending = hasPendingPermissionRequest(id, requestId);
    if (!localPending) {
      const last = await store.lastEventSeq(id);
      const events = await store.readEventsAfter(id, Math.max(0, last - MAX_PERMISSION_EVENTS));
      localPending = pendingFromEvents(events).some((request) => request.requestId === requestId);
    }
    if (!localPending) {
      return NextResponse.json(
        { error: 'permission request is no longer pending' },
        { status: 409, headers: responseHeaders },
      );
    }

    const seq = await store.appendControlEvent(id, {
      ts: Date.now(),
      type: LIFECYCLE.permissionResponse,
      data: { requestId, decision, ...(reason ? { reason } : {}) },
    });
    if (seq === null) return new Response('Not found', { status: 404, headers: responseHeaders });
    resolvePermissionDecision(id, requestId, {
      decision,
      ...(reason ? { reason } : {}),
    });
    return NextResponse.json(
      { id, requestId, decision, seq },
      { status: 202, headers: responseHeaders },
    );
  });
}
