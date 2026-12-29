import { describe, expect, it, vi } from 'vitest';
import type { AgentTool } from '@earendil-works/pi-agent-core';
import { join } from 'node:path';

import { buildGenerationTools } from '@/lib/server/agent-runtime/generation-tools';
import type { CourseDocument, CourseStore } from '@/lib/server/agent-runtime/course-tools';
import { createNativeSkillReadTool, findSkill } from '@/lib/server/agent-runtime/skills';

describe('teaching workflow resources', () => {
  it('loads the teaching reference through the runtime skill reader', async () => {
    const skill = await findSkill('stage-design');
    expect(skill).toBeTruthy();
    const reader = createNativeSkillReadTool([skill!], vi.fn());
    const path = join(skill!.filePath, '..', 'references', 'teaching-workflow.md');
    const read = await reader.execute('read-teaching-workflow', { path });
    expect(read).not.toHaveProperty('isError', true);
    const text = (read.content[0] as { text: string }).text;
    expect(text.length).toBeGreaterThan(0);
    const details = read.details as { offset: number; lines: number; totalLines: number };
    expect(details.offset).toBe(1);
    expect(details.lines).toBe(details.totalLines);
  });
});

// These tests verify the deterministic content handoff and persistence, using
// a fake model. They do not grade a model's pedagogy or rendered slide quality.
describe('learner content across school stages', () => {
  it.each([
    ['小学二年级', '把能浮起来的物品放到左边，并说说你的发现。'],
    ['小学五年级', '画出两种分数的表示方法，并解释它们为何相等。'],
    ['初中八年级', '根据两组实验记录，判断摩擦力是否随接触面积变化。'],
    ['高中二年级', '比较两份史料的立场，并用证据解释结论的限制。'],
    ['大学通识课', '比较用户现有做法，说明这个创业想法还缺什么验证。'],
    ['高职一年级', '按安全步骤排查故障，并记录每一步的判断依据。'],
  ])('passes %s tasks and supplied media into the page model', async (audience, task) => {
    let doc = {
      stage: { id: 'teaching-stage', name: 'Teaching', createdAt: 1, updatedAt: 1 },
      scenes: [],
      outline: { outlines: [], createdAt: 1, updatedAt: 1 },
    } as CourseDocument;
    const store = {
      loadDocument: vi.fn(async () => doc),
      putScene: vi.fn(async (_stageId, scene) => {
        doc.scenes.push(scene);
      }),
      saveDocument: vi.fn(async (next) => {
        doc = next;
      }),
    } as unknown as CourseStore;
    const prompts: string[] = [];
    const aiCall = vi.fn(async (_system: string, user: string) => {
      prompts.push(user);
      return JSON.stringify({
        elements: [
          {
            id: 'supplied-picture',
            type: 'image',
            src: 'img_1',
            left: 60,
            top: 100,
            width: 300,
            height: 220,
          },
        ],
        background: null,
      });
    });
    const generate = buildGenerationTools({
      store,
      stageAccess: async () => ({ kind: 'owned' as const }),
      aiCall,
      generateActions: async () => [],
      onCheckpoint: vi.fn(),
    }).find((tool) => tool.name === 'generate_scene') as AgentTool;
    const brief = `面向${audience}。${task}`;
    const response = await generate.execute('generate-task', {
      stageId: 'teaching-stage',
      order: 1,
      title: task,
      type: 'slide',
      brief,
      materialFacts: [task],
      design: 'White background and a two-column layout',
      media: [{ src: 'ast_teacher_supplied', description: '教师提供的课堂素材' }],
    });
    expect(response).not.toHaveProperty('isError', true);
    expect(prompts[0]).toContain(brief);
    expect(prompts[0]).toContain(task);
    expect(prompts[0]).toContain('教师提供的课堂素材');
    expect(doc.scenes).toHaveLength(1);
    expect(doc.scenes[0].content).toMatchObject({
      type: 'slide',
      canvas: { elements: [expect.objectContaining({ src: 'ast_teacher_supplied' })] },
    });
  });
});
