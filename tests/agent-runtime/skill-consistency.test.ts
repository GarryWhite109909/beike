import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const readSkill = (id: string) =>
  readFileSync(join(process.cwd(), 'skills/agent-runtime', id, 'SKILL.md'), 'utf8');

describe('skill instructions match the current runtime contract', () => {
  it('pptx-import uses real patch_stage ops instead of retired action op names', () => {
    const md = readSkill('pptx-import');
    expect(md).not.toMatch(/insert_speech|set_speech|set_spotlight/);
    expect(md).toContain('/actions/-');
    expect(md).toContain('op:"remove"');
    expect(md).toContain('type":"speech"');
    expect(md).toContain('type":"spotlight"');
  });

  it('science-explainer-video does not drag in the standalone 3D deliverable workflow', () => {
    const md = readSkill('science-explainer-video');
    expect(md).not.toContain('加载 `interactive-lab` 的核验流程');
    expect(md).not.toContain('video_generation');
    expect(md).toContain('generate_video');
    expect(md).toContain('image_search');
  });

  it('stage-design names a single primary style skill', () => {
    const md = readSkill('stage-design');
    expect(md).toContain('Choose at most ONE primary topic or style skill');
    expect(md).not.toContain('`deep-research`,');
  });

  it('ppt-workflow clarifies the teaching-deck three-skill division', () => {
    const md = readSkill('ppt-workflow');
    expect(md).toContain('teaching-deck-architect');
    expect(md).toContain('slide-copy-editor');
    expect(md).toContain('图像内容返回的缩略图');
    expect(md).toContain('image_search');
    const architect = readSkill('teaching-deck-architect');
    expect(architect).toContain('`ppt-workflow` owns the end-to-end production loop');
  });

  it('keeps interactive-lab generic and free of task-specific worked examples', () => {
    const lab = readSkill('interactive-lab');
    expect(lab).toContain('最多 16 项');
    expect(lab).toContain('references/review.md');
    const review = readFileSync(
      join(process.cwd(), 'skills/agent-runtime/interactive-lab/references/review.md'),
      'utf8',
    );
    expect(review).not.toContain('打点计时器');
    expect(review).not.toContain('```');
    expect(review).toContain('最多 16 项');
    const classroom = readFileSync(
      join(process.cwd(), 'skills/agent-runtime/interactive-lab/references/classroom.md'),
      'utf8',
    );
    expect(classroom).not.toContain('打点计时器');
  });

  it('interactive-lab and fact-check reflect available tools', () => {
    const lab = readSkill('interactive-lab');
    expect(lab).toContain('local_terminal');
    expect(lab).not.toContain('不假定有本地终端');
    const fact = readSkill('fact-check');
    expect(fact).toContain('`image_search`');
  });
});
