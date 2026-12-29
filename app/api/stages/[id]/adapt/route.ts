import type { NextRequest } from 'next/server';
import { isDocumentWriteRefusedError } from '@openmaic/storage';
import { callLLM } from '@/lib/ai/llm';
import { isServerPersistenceConfigured } from '@/lib/config/feature-flags';
import { adaptRequest, checkSchema } from '@/lib/educator/adaptation';
import { ownerWriteErrorResponse } from '@/lib/persistence/owner-merges';
import { getOwnerScopedDocumentStore } from '@/lib/server/agent-runtime/owner-scoped-documents';
import { ownerApiError, ownerJson, ownerNotFound } from '@/lib/server/agent-runtime/route-response';
import { apiError, modelAuthorizationResponse } from '@/lib/server/api-response';
import {
  adaptationBlocker,
  adaptationPreview,
  buildAdaptedCourse,
  checkPrompt,
  revisionOf,
  sceneExcerpt,
} from '@/lib/server/course-adaptation';
import { withRequestOwner } from '@/lib/server/identity/with-owner';
import { resolveModelFromRequest } from '@/lib/server/resolve-model';
import { resolveStageAccess } from '@/lib/server/stage-access';

export const runtime = 'nodejs';
type Params = { params: Promise<{ id: string }> };

async function handle(req: NextRequest, { params }: Params) {
  if (!isServerPersistenceConfigured()) return new Response('Not found', { status: 404 });
  const parsed =
    req.method === 'POST' ? adaptRequest.safeParse(await req.json().catch(() => null)) : null;
  if (parsed && !parsed.success)
    return apiError('INVALID_REQUEST', 400, '请核对新课名、插入位置和题目。');
  const input = parsed?.data;
  const { id } = await params;
  return withRequestOwner(req, async (principal, headers) => {
    headers.set('Cache-Control', 'private, no-store');
    // Shared course links can be viewed by ID. Adapting is owner-only.
    const access = await resolveStageAccess(id);
    if (!access || access.ownerId !== principal.ownerId) return ownerNotFound(headers);
    const store = await getOwnerScopedDocumentStore(principal);
    const doc = await store.loadDocument(id);
    if (!doc) return ownerNotFound(headers);
    const blocked = adaptationBlocker(doc);
    if (blocked) return ownerApiError('INVALID_REQUEST', 422, blocked, headers);
    if (!input) return ownerJson(adaptationPreview(doc), 200, headers);
    const page = doc.scenes.find((s) => s.id === input.sceneId);
    if (revisionOf(doc) !== input.revision || !page)
      return ownerApiError(
        'RUN_STATE_CONFLICT',
        409,
        '原课已变更，请重新打开改课窗口核对页面。',
        headers,
      );

    if (input.action === 'suggest') {
      try {
        const { model, thinkingConfig, serverManaged } = await resolveModelFromRequest(
          req,
          'scene-content:quiz',
        );
        const result = await callLLM(
          {
            model,
            system: checkPrompt,
            prompt: JSON.stringify({
              title: page.title,
              excerpt: sceneExcerpt(page),
              note: input.note,
            }),
            abortSignal: req.signal,
          },
          'scene-content',
          undefined,
          thinkingConfig,
          { serverManaged, preserveAbortSignal: true },
        );
        const check = checkSchema.parse(JSON.parse(result.text));
        return ownerJson({ check }, 200, headers);
      } catch (error) {
        if (modelAuthorizationResponse(error)) throw error;
        return ownerApiError('GENERATION_FAILED', 502, '未能生成有效题目，请重试或手写。', headers);
      }
    }

    const copy = buildAdaptedCourse(doc, input.sceneId, input.name, input.check);
    try {
      await store.createDocument(copy);
    } catch (error) {
      const response = ownerWriteErrorResponse(error, headers);
      if (response) return response;
      if (isDocumentWriteRefusedError(error))
        return ownerApiError('CREATE_REFUSED', 403, '当前账号不能新建课程。', headers);
      throw error;
    }
    return ownerJson({ id: copy.stage.id }, 201, headers);
  });
}

export { handle as GET, handle as POST };
