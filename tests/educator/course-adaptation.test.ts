import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { validateAppScene } from '@/lib/document-store/validators';
import type { AppDocument } from '@/lib/document-store';
import { adaptationBlocker, revisionOf } from '@/lib/server/course-adaptation';
import { GET, POST } from '@/app/api/stages/[id]/adapt/route';

const mocks = vi.hoisted(() => ({
  access: vi.fn(),
  loadDocument: vi.fn(),
  createDocument: vi.fn(),
  llm: vi.fn(),
}));
vi.mock('@/lib/config/feature-flags', () => ({ isServerPersistenceConfigured: () => true }));
vi.mock('@/lib/server/stage-access', () => ({ resolveStageAccess: mocks.access }));
vi.mock('@/lib/server/agent-runtime/owner-scoped-documents', () => ({
  getOwnerScopedDocumentStore: async () => mocks,
}));
vi.mock('@/lib/server/identity/with-owner', () => ({
  withRequestOwner: (
    _req: unknown,
    handler: (principal: object, headers: Headers) => Promise<Response>,
  ) => handler({ ownerId: 'owner' }, new Headers({ 'x-owner-test': 'ok' })),
}));
vi.mock('@/lib/server/resolve-model', () => ({
  resolveModelFromRequest: async () => ({ model: {} }),
}));
vi.mock('@/lib/ai/llm', () => ({ callLLM: mocks.llm }));

const doc: AppDocument = {
  stage: { id: 'old', name: '物理', createdAt: 1, updatedAt: 2 },
  scenes: [
    {
      id: 'later',
      stageId: 'old',
      order: 2,
      title: '其他页面',
      type: 'quiz',
      content: { type: 'quiz', questions: [] },
    },
    {
      id: 'first',
      stageId: 'old',
      order: 1,
      title: '读纸带',
      type: 'interactive',
      content: { type: 'interactive', html: '<b>HTML</b>' },
      actions: [{ type: 'speech', id: 'talk', text: '比较点距', audioId: 'asset-id' }],
    },
  ],
  outline: {
    generationComplete: true,
    producer: 'server-job',
    producerRef: 'private-run',
    outlines: [],
  },
};
const check = {
  question: '谁在加速？',
  options: ['甲', '乙', '都在加速'],
  answer: 'B',
  analysis: '乙的点距逐渐增大。',
};
const target = { sceneId: 'first', revision: revisionOf(doc) };
const save = { ...target, action: 'create', name: '二班', check };
const suggest = { ...target, action: 'suggest', note: '学生混淆了速度和加速度' };
const url = 'http://localhost/api/stages/old/adapt';
const params = { params: Promise.resolve({ id: 'old' }) };
const get = () => GET(new NextRequest(url), params);
const post = (body: unknown) =>
  POST(new NextRequest(url, { method: 'POST', body: JSON.stringify(body) }), params);

describe('平行班改课', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.access.mockResolvedValue({ ownerId: 'owner' });
    mocks.loadDocument.mockResolvedValue(doc);
    mocks.llm.mockResolvedValue({ text: JSON.stringify(check) });
  });

  it('does not read, generate or copy foreign courses even when public', async () => {
    mocks.access.mockResolvedValue({ ownerId: 'other', isPublic: true });
    for (const res of [await get(), await post(suggest), await post(save)]) {
      expect(res.status).toBe(404);
      expect(res.headers.get('x-owner-test')).toBe('ok');
    }
    expect(mocks.loadDocument).not.toHaveBeenCalled();
    expect(mocks.llm).not.toHaveBeenCalled();
    expect(mocks.createDocument).not.toHaveBeenCalled();
  });

  it('orders the preview and sends only selected page text and notes to the model', async () => {
    const preview = await (await get()).json();
    expect(preview.pages[0]).toEqual({ id: 'first', title: '读纸带', excerpt: '比较点距' });
    expect(preview.revision).toBe(target.revision);
    expect(await (await post(suggest)).json()).toEqual({ check });
    expect(JSON.parse(mocks.llm.mock.calls[0][0].prompt)).toEqual({
      title: '读纸带',
      excerpt: '比较点距',
      note: suggest.note,
    });
    expect(mocks.createDocument).not.toHaveBeenCalled();
  });

  it('inserts one valid quiz into a new completed course without mutating the original', async () => {
    const before = structuredClone(doc);
    const response = await post(save);
    expect(response.status).toBe(201);
    const copy: AppDocument = mocks.createDocument.mock.calls[0][0];
    expect(await response.json()).toEqual({ id: copy.stage.id });
    expect(copy.stage.id).not.toBe('old');
    expect(copy.stage.name).toBe('二班');
    expect(copy.scenes.map((s) => s.title)).toEqual(['读纸带', '随堂检测', '其他页面']);
    expect(copy.scenes.map((s) => s.order)).toEqual([1, 2, 3]);
    expect(
      copy.scenes.every((s) => s.stageId === copy.stage.id && !['first', 'later'].includes(s.id)),
    ).toBe(true);
    expect(copy.scenes[0].actions).toEqual(doc.scenes[1].actions);
    expect(validateAppScene(copy.scenes[1])).toMatchObject({ valid: true });
    expect(copy.scenes[1].content).toMatchObject({
      questions: [
        {
          answer: ['B'],
          options: [
            { value: 'A', label: '甲' },
            { value: 'B', label: '乙' },
            { value: 'C', label: '都在加速' },
          ],
        },
      ],
    });
    expect(copy.outline).toMatchObject({ generationComplete: true });
    expect(JSON.stringify(copy)).not.toContain('private-run');
    expect(doc).toEqual(before);
    expect(mocks.llm).not.toHaveBeenCalled();
  });

  it('rejects stale drafts even when only page text changed', async () => {
    const changed = structuredClone(doc);
    changed.scenes[0].title = '改动';
    mocks.loadDocument.mockResolvedValue(changed);
    expect((await post(save)).status).toBe(409);
    expect((await post(suggest)).status).toBe(409);
    expect(mocks.createDocument).not.toHaveBeenCalled();
    expect(mocks.llm).not.toHaveBeenCalled();
  });

  it('refuses malformed suggestions, duplicate choices and client-supplied course bodies', async () => {
    mocks.llm.mockResolvedValue({ text: '{}' });
    expect((await post(suggest)).status).toBe(502);
    for (const bad of [
      { ...save, stage: doc.stage },
      { ...save, check: { ...check, options: ['甲', ' 甲', '乙'] } },
      { ...save, check: { ...check, answer: 'D' } },
      { ...save, name: ' ' },
    ])
      expect((await post(bad)).status).toBe(400);
    expect(mocks.createDocument).not.toHaveBeenCalled();
  });

  it('does not silently discard projects or unfinished pages', async () => {
    expect(adaptationBlocker({ ...doc, scenes: [] })).toBeTruthy();
    expect(adaptationBlocker({ ...doc, outline: { generationComplete: false } })).toBeTruthy();
    const project = { ...doc, scenes: [{ type: 'pbl' }] } as AppDocument;
    mocks.loadDocument.mockResolvedValue(project);
    expect((await get()).status).toBe(422);
    expect((await post(save)).status).toBe(422);
    expect(mocks.createDocument).not.toHaveBeenCalled();
  });
});
