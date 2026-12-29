import { describe, expect, it, vi } from 'vitest';
import type { AgentTool } from '@earendil-works/pi-agent-core';

import type { CourseStore } from '@/lib/server/agent-runtime/course-tools';
import { buildCourseAllowlist } from '@/lib/server/agent-runtime/course-tools';
import { buildGenerationTools } from '@/lib/server/agent-runtime/generation-tools';
import {
  auditSlideLayout,
  auditSlides,
  buildSlideAuditTools,
  formatSlideAuditReport,
  SLIDE_AUDIT_TOOL_NAME,
} from '@/lib/server/agent-runtime/slide-layout-audit';
import type { Scene } from '@/lib/types/stage';

const LONG_COPY =
  '<p style="font-size:18px;">这是一段很长的说明文字，用来验证文本溢出预检是否能够工作。</p><p style="font-size:18px;">第二段仍然很长，继续检查页面上的文字是否超出了文本框。</p><p style="font-size:18px;">第三段同样需要被估算，不能让文字压到下面的内容。</p>';

function text(overrides: Record<string, unknown> = {}) {
  return {
    id: 'text_1',
    type: 'text',
    left: 100,
    top: 100,
    width: 300,
    height: 80,
    rotate: 0,
    content: '<p style="font-size:18px;">可读的正文内容</p>',
    defaultFontName: 'Inter',
    defaultColor: '#222222',
    ...overrides,
  };
}

function slide(
  elements: Record<string, unknown>[],
  background: unknown = { type: 'solid', color: '#ffffff' },
) {
  return {
    id: 'scene-a',
    stageId: 'stage-test',
    order: 1,
    title: 'Test slide',
    type: 'slide',
    content: {
      type: 'slide',
      canvas: {
        id: 'canvas-a',
        viewportSize: 1000,
        viewportRatio: 0.5625,
        theme: {
          backgroundColor: '#ffffff',
          themeColors: ['#1976d2'],
          fontColor: '#222222',
          fontName: 'Inter',
        },
        background,
        elements,
      },
    },
    actions: [],
  } as unknown as Scene;
}

const codes = (scene: Scene) => auditSlideLayout(scene).map((finding) => finding.code);

describe('auditSlideLayout', () => {
  it('finds nothing mechanical on a clean, readable slide', () => {
    const scene = slide([
      text({
        left: 60,
        width: 880,
        height: 100,
        content:
          '<p style="font-size:18px;">• First point</p><p style="font-size:18px;">• Second point</p>',
      }),
    ]);
    expect(auditSlideLayout(scene)).toEqual([]);
    expect(formatSlideAuditReport(auditSlides([scene]))).toContain('No mechanical issues detected');
  });

  it('ignores non-slide pages', () => {
    const quiz = {
      id: 'quiz',
      order: 1,
      title: 'Quiz',
      type: 'quiz',
      content: { type: 'quiz', questions: [] },
    } as unknown as Scene;
    expect(auditSlideLayout(quiz)).toEqual([]);
    expect(auditSlides([quiz]).pages).toEqual([]);
  });

  it('flags text that probably outgrows its box and points at the patch target', () => {
    const scene = slide([
      text({ id: 'long_body', width: 300, height: 70, content: LONG_COPY }),
      text({
        id: 'other',
        left: 500,
        top: 200,
        width: 300,
        height: 80,
        content: '<p style="font-size:18px;">另一段正常文字</p>',
      }),
    ]);
    const findings = auditSlideLayout(scene);
    expect(findings.map((finding) => finding.code)).toContain('text-overflow-likely');
    const overflow = findings.find((finding) => finding.code === 'text-overflow-likely')!;
    expect(overflow).toMatchObject({
      severity: 'warning',
      elementId: 'long_body',
      elementIndex: 0,
      pointer: '/content/canvas/elements/0',
    });
    expect(overflow.message).toContain('likely overflows');
    expect(overflow.message).toContain('line(s)');
  });

  it('separates canvas clipping from crossing the 50px safe margin', () => {
    expect(codes(slide([text({ left: -10, top: 80 })]))).toContain('text-clipped');
    expect(codes(slide([text({ left: 20, top: 80 })]))).toEqual(['text-outside-safe-area']);
    expect(codes(slide([text({ left: 60, top: 100, width: 960 })]))).toContain('text-clipped');
  });

  it('warns about body text below the projection minimum', () => {
    const content = '<p style="font-size:12px;">这一段说明文字太小了，不适合投影。</p>';
    expect(codes(slide([text({ height: 60, content })]))).toContain('text-too-small');
  });

  it('checks contrast against the text fill and against a shape that fully contains the text', () => {
    const lowOnOwnFill = slide([
      text({ width: 500, height: 100, fill: '#f4f4f4', defaultColor: '#8a8a8a' }),
    ]);
    const lowFinding = auditSlideLayout(lowOnOwnFill).find(
      (finding) => finding.code === 'text-low-contrast',
    )!;
    expect(lowFinding.suggestedColor).toMatch(/^#[0-9A-F]{6}$/);
    const repaired = slide([
      text({
        width: 500,
        height: 100,
        fill: '#f4f4f4',
        defaultColor: lowFinding.suggestedColor,
      }),
    ]);
    expect(codes(repaired)).not.toContain('text-low-contrast');

    const highOnOwnFill = slide([
      text({ width: 500, height: 100, fill: '#f4f4f4', defaultColor: '#222222' }),
    ]);
    expect(codes(highOnOwnFill)).not.toContain('text-low-contrast');

    const container = {
      id: 'panel',
      type: 'shape',
      left: 80,
      top: 80,
      width: 500,
      height: 200,
      rotate: 0,
      viewBox: [100, 100],
      path: 'M 0 0 L 100 0 L 100 100 L 0 100 Z',
      fixedRatio: false,
      fill: '#1e3a8a',
    };
    const onPanel = slide([
      container,
      text({ left: 110, top: 110, width: 400, height: 90, defaultColor: '#1e3a8a' }),
    ]);
    expect(codes(onPanel)).toContain('text-low-contrast');

    const onImage = slide(
      [text({ left: 110, top: 110, width: 400, height: 90, defaultColor: '#8a8a8a' })],
      { type: 'image', image: { src: 'ast_photo', size: 'cover' } },
    );
    expect(codes(onImage)).not.toContain('text-low-contrast');
  });

  it('flags overlapping text boxes but not a clean pair', () => {
    const overlapping = slide([
      text({ id: 'a', left: 100, top: 100, width: 300, height: 60 }),
      text({
        id: 'b',
        left: 150,
        top: 110,
        width: 300,
        height: 60,
        content: '<p style="font-size:18px;">重叠的另一个文字框</p>',
      }),
    ]);
    expect(codes(overlapping)).toContain('text-overlap');

    const apart = slide([
      text({ id: 'a', left: 60, top: 100, width: 300, height: 60 }),
      text({ id: 'b', left: 500, top: 100, width: 300, height: 60 }),
    ]);
    expect(codes(apart)).not.toContain('text-overlap');
  });

  it('reports shape labels as text without treating the shape itself as an overlap', () => {
    const label = slide([
      {
        id: 'card',
        type: 'shape',
        left: 80,
        top: 100,
        width: 400,
        height: 180,
        rotate: 0,
        viewBox: [100, 100],
        path: 'M 0 0 L 100 0 L 100 100 L 0 100 Z',
        fixedRatio: false,
        fill: '#e8f0fe',
        text: {
          content: '<p style="font-size:20px;">卡片标签</p>',
          defaultFontName: 'Inter',
          defaultColor: '#17324d',
          align: 'middle',
        },
      },
    ]);
    expect(auditSlideLayout(label)).toEqual([]);
  });
});

describe('audit_slide_layout tool', () => {
  it('is part of the always-on course allowlist', () => {
    expect(buildCourseAllowlist().has(SLIDE_AUDIT_TOOL_NAME)).toBe(true);
  });

  it('audits one page or the whole deck and returns structured findings', async () => {
    const first = slide([text({ id: 'long_body', width: 300, height: 70, content: LONG_COPY })]);
    const second = {
      ...slide([
        text({
          id: 'ok',
          left: 60,
          top: 100,
          width: 880,
          height: 100,
          content: '<p style="font-size:18px;">正常页面</p>',
        }),
      ]),
      id: 'scene-b',
      order: 2,
      title: 'Second slide',
    } as Scene;
    const doc = {
      stage: { id: 'stage-test', name: 'Test' },
      scenes: [first, second],
      outline: { outlines: [], createdAt: 1, updatedAt: 1 },
    };
    const store = { loadDocument: vi.fn(async () => doc) } as unknown as CourseStore;
    const [tool] = buildSlideAuditTools({ store }) as AgentTool<never, never>[];

    const one = await tool.execute('audit-one', { stageId: 'stage-test', sceneId: '1' } as never);
    expect((one as { isError?: boolean }).isError).toBeUndefined();
    expect(one.content[0]).toMatchObject({ type: 'text' });
    const oneText = (one.content[0] as { text: string }).text;
    expect(oneText).toContain('1 slide(s)');
    expect(oneText).toContain('text-overflow-likely');
    expect(oneText).toContain('/content/canvas/elements/0');
    expect(one.details).toMatchObject({ warnings: 1, errors: 0 });

    const all = await tool.execute('audit-all', { stageId: 'stage-test' } as never);
    expect((all.content[0] as { text: string }).text).toContain('2 slide(s)');
    expect(all.details).toMatchObject({ warnings: 1, errors: 0 });

    const quizOnly = await tool.execute('audit-quiz', {
      stageId: 'stage-test',
      sceneId: 'not-a-slide',
    } as never);
    expect(quizOnly).toMatchObject({ isError: true, details: { error: 'scene-not-found' } });
  });
});

describe('generate_scene layout preflight', () => {
  it('appends a layout preflight note to the persisted-page receipt', async () => {
    let doc = {
      stage: { id: 'stage-test', name: 'Test', createdAt: 1, updatedAt: 1 },
      scenes: [] as Scene[],
      outline: { outlines: [], createdAt: 1, updatedAt: 1 },
    };
    const store = {
      loadDocument: vi.fn(async () => doc),
      putScene: vi.fn(async (_stageId: string, scene: Scene) => {
        doc = { ...doc, scenes: [...doc.scenes.filter((item) => item.id !== scene.id), scene] };
      }),
      saveDocument: vi.fn(async (next: typeof doc) => {
        doc = next;
      }),
    } as unknown as CourseStore;
    const aiCall = vi.fn(async () =>
      JSON.stringify({
        background: { type: 'solid', color: '#ffffff' },
        elements: [text({ id: 'long_body', width: 300, height: 70, content: LONG_COPY })],
      }),
    );
    const tools = buildGenerationTools({
      store,
      stageAccess: async () => ({ kind: 'owned' as const }),
      onCheckpoint: vi.fn(),
      aiCall,
      generateActions: async () => [],
    });
    const generate = tools.find((tool) => tool.name === 'generate_scene')!;
    const result = await generate.execute('generate-one', {
      stageId: 'stage-test',
      order: 1,
      title: 'Layout check',
      type: 'slide',
      brief: 'Show the layout preflight.',
    } as never);
    expect(result).not.toMatchObject({ isError: true });
    const textResult = (result.content[0] as { text: string }).text;
    expect(textResult).toContain('persisted.');
    expect(textResult).toContain('Layout preflight: 1 probable issue(s)');
    expect(textResult).toContain('text-overflow-likely');
    expect(result.details).toMatchObject({
      layoutFindings: [{ code: 'text-overflow-likely', severity: 'warning' }],
    });
  });
});
