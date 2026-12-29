import { randomUUID } from 'node:crypto';
import { NextRequest } from 'next/server';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { GET, POST } from '@/app/api/stages/[id]/adapt/route';
import { getServerPersistenceProvider } from '@/lib/persistence/server-provider';
import { getOwnerScopedDocumentStore } from '@/lib/server/agent-runtime/owner-scoped-documents';
import { gradeChoiceQuestions } from '@/lib/quiz/grading';

vi.mock('@/lib/server/identity/resolve', async () =>
  (await import('../helpers/owner-resolution-mock')).ownerResolveModule(
    (req) => req.headers.get('x-test-owner') ?? 'user:teacher',
  ),
);

const contractUrl = process.env.PG_CONTRACT_URL;
describe.skipIf(!contractUrl)('parallel-class copy on PostgreSQL', () => {
  const schema = 'adapt_' + randomUUID().replaceAll('-', '');
  let admin: Pool;
  let pool: Pool;

  beforeAll(async () => {
    admin = new Pool({ connectionString: contractUrl });
    await admin.query('CREATE SCHEMA ' + schema);
    pool = new Pool({ connectionString: contractUrl, options: '-c search_path=' + schema });
    const url = new URL(contractUrl!);
    url.searchParams.set('application_name', schema);
    vi.stubEnv('DATABASE_URL', url.href);
    vi.stubEnv('ASSET_S3_BUCKET', '');
    await getServerPersistenceProvider(url.href, () => pool);
  }, 30000);
  afterAll(async () => {
    vi.unstubAllEnvs();
    await pool?.end();
    await admin.query('DROP SCHEMA IF EXISTS ' + schema + ' CASCADE');
    await admin.end();
  });

  it('persists a separate playable quiz and keeps the original after deleting the copy', async () => {
    const store = await getOwnerScopedDocumentStore('user:teacher');
    const id = 'stage-source';
    await store.createDocument({
      stage: { id, name: '物理', createdAt: 1, updatedAt: 1 },
      scenes: [
        {
          id: 'experiment',
          stageId: id,
          title: '实验',
          order: 1,
          type: 'interactive',
          content: { type: 'interactive', html: '<p>纸带</p>' },
        },
      ],
      outline: { generationComplete: true, outlines: [] },
    });
    const original = await store.loadDocument(id);
    const url = 'http://localhost/api/stages/stage-source/adapt';
    const params = { params: Promise.resolve({ id }) };
    expect(
      (await GET(new NextRequest(url, { headers: { 'x-test-owner': 'user:other' } }), params))
        .status,
    ).toBe(404);
    const preview = await GET(new NextRequest(url), params);
    expect(preview.status).toBe(200);
    const { revision } = await preview.json();
    const result = await POST(
      new NextRequest(url, {
        method: 'POST',
        body: JSON.stringify({
          action: 'create',
          revision,
          sceneId: 'experiment',
          name: '二班',
          check: {
            question: '2 + 2 = ?',
            options: ['3', '4', '5'],
            answer: 'B',
            analysis: '两组各有两个。',
          },
        }),
      }),
      params,
    );
    expect(result.status).toBe(201);
    const { id: copyId } = await result.json();
    const copy = await store.loadDocument(copyId);
    expect(copy?.scenes).toHaveLength(2);
    expect(copy?.scenes[0].content).toEqual(original?.scenes[0].content);
    const quiz = copy?.scenes[1].content;
    if (quiz?.type !== 'quiz') throw new Error('Expected a quiz');
    const key = quiz.questions[0].id;
    expect(gradeChoiceQuestions(quiz.questions, { [key]: 'A' })[0].correct).toBe(false);
    expect(gradeChoiceQuestions(quiz.questions, { [key]: 'B' })[0].correct).toBe(true);
    await store.deleteDocument(copyId);
    expect(await store.loadDocument(copyId)).toBeNull();
    expect(await store.loadDocument(id)).toEqual(original);
  });
});
