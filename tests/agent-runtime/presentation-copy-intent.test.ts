import { describe, expect, it } from 'vitest';

import { intentSkillsForText } from '@/lib/server/agent-runtime/skill-intent';
import type { LoadedSkill } from '@/lib/server/agent-runtime/skills';

const builtin = (id: string): LoadedSkill => ({
  id,
  name: id,
  description: `${id} skill`,
  content: `# ${id}`,
  filePath: `/skills/${id}/SKILL.md`,
  constraints: null,
  source: 'builtin',
});

const skills = [
  builtin('ppt-workflow'),
  builtin('slide-copy-editor'),
  builtin('teaching-deck-architect'),
  builtin('stage-design'),
];
const ids = (text: string, available: readonly LoadedSkill[] = skills) =>
  intentSkillsForText(text, available).map((skill) => skill.id);

describe('presentation copy intent', () => {
  it.each([
    '给我制作一份关于创新创业教育的PPT',
    '这份PPT文案太像AI了，帮我重写得有条理些',
    '请检查整份演示文稿的标题、逻辑和内容',
  ])('preloads the copy workflow for %s', (text) => {
    expect(ids(text)).toEqual(['ppt-workflow', 'slide-copy-editor']);
  });
  it.each([
    '给我制作一份关于创新创业教育的PPT，我要给大学生上课',
    '根据这个主题设计课堂讲稿和幻灯片',
    '做一份大学生创新创业课程课件，安排目录和课堂练习',
    '把这个培训讲义改成适合课堂讲授的幻灯片',
  ])('preloads both copy review and teaching architecture for %s', (text) => {
    expect(ids(text)).toEqual(['ppt-workflow', 'slide-copy-editor', 'teaching-deck-architect']);
  });

  it.each([
    '这张图片放在PPT哪一页？',
    'PPT文件多大？',
    '这页还空白吗？',
    '这个课件的逻辑是什么？',
    '这份PPT讲了什么内容？',
  ])('stays out of incidental mentions such as %s', (text) => expect(ids(text)).toEqual([]));

  it('does not name a skill that is unavailable', () => {
    expect(ids('帮我重做这份PPT', [builtin('stage-design')])).toEqual([]);
  });

  it('keeps the existing copy preload when the workflow skill is not installed', () => {
    expect(ids('帮我制作一份PPT', [builtin('slide-copy-editor')])).toEqual(['slide-copy-editor']);
  });
});
