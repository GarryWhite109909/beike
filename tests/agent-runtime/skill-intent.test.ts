/**
 * Intent-based skill preload — the request decides, not the handle.
 *
 * The gap these pin (see skill-intent.ts): a teacher never types
 * `/interactive-lab`. They ask for a 3D model, and whether the 3D workflow ever
 * reached the model came down to whether it chose to read a skill.
 */
import { readFile } from 'node:fs/promises';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/server/agent-runtime/config', () => ({
  agentRuntimeConfig: { skillsDir: '/nonexistent' },
}));
vi.mock('@/lib/server/agent-runtime/user-skills', () => ({
  listUserSkills: vi.fn(async () => []),
}));

import { intentSkillsForText } from '@/lib/server/agent-runtime/skill-intent';
import { buildSkillPreload } from '@/lib/server/agent-runtime/skill-preload';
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

const SKILLS = [
  builtin('interactive-lab'),
  builtin('stage-design'),
  builtin('slide-craft'),
  builtin('exam-authoring'),
  builtin('homework-grading'),
  builtin('curriculum-alignment'),
];
const MODEL = { api: 'openai-completions', provider: 'openai', id: 'x' };

const ids = (skills: readonly LoadedSkill[]) => skills.map((skill) => skill.id);

const preload = (text: string, overrides: Partial<Parameters<typeof buildSkillPreload>[0]> = {}) =>
  buildSkillPreload({
    text,
    skills: SKILLS,
    transcript: [],
    model: MODEL,
    readSkillFile: async (skill) => `# ${skill.id}\n\nbody of ${skill.id}\n`,
    ...overrides,
  });

const withIntent = (
  text: string,
  overrides: Partial<Parameters<typeof buildSkillPreload>[0]> = {},
) => preload(text, { intent: intentSkillsForText(text, SKILLS), ...overrides });

describe('intentSkillsForText', () => {
  it('loads the 3D workflow for the ask a teacher actually types', () => {
    expect(ids(intentSkillsForText('帮我做一个打点计时器实验的3D建模', SKILLS))).toEqual([
      'interactive-lab',
    ]);
  });

  it.each([
    '3D模型',
    '3 D 模型',
    '３Ｄ模型',
    '分析这个3D模型',
    '用数据模型生成一个3D模型',
    '帮我做一个电磁铁的三维模型',
    '做一个立体模型，看看细胞结构',
    '帮我建模一个滑轮组',
    '把这个实验装置做成可以拆解的',
    '用显微镜的模型讲一下',
  ])('fires on %s', (text) => {
    expect(ids(intentSkillsForText(text, SKILLS))).toEqual(['interactive-lab']);
  });

  it.each([
    '不要做3D模型，只要文字',
    '帮我讲一下概率模型',
    '这个数学建模题怎么做',
    '画一个实验装置的操作步骤流程图',
    '写一段函数模型的代码',
    '帮我把这一页排版一下',
  ])('stays out of %s', (text) => {
    expect(intentSkillsForText(text, SKILLS)).toEqual([]);
  });

  it('claims nothing when the skill is not installed', () => {
    expect(intentSkillsForText('帮我做一个3D建模', [builtin('stage-design')])).toEqual([]);
  });

  it('is total: junk text and an empty skill list return nothing', () => {
    expect(intentSkillsForText('', SKILLS)).toEqual([]);
    expect(intentSkillsForText('3D建模', [])).toEqual([]);
  });
});

describe('buildSkillPreload with an intent skill', () => {
  it('injects the real workflow for a plain apparatus request', async () => {
    const result = await withIntent('帮我做个打点计时器的模型', {
      readSkillFile: async (skill) =>
        readFile('skills/agent-runtime/' + skill.id + '/SKILL.md', 'utf8'),
    });
    expect(ids(result.injected)).toEqual(['interactive-lab']);
    for (const term of [
      'web_search',
      'fetch_url',
      'figures:true',
      'publish_file',
      'modelCheck',
      'three.js',
      '拆解',
      '拖动零件',
      '双击聚焦',
      '独立 HTML',
      'verify_scene',
      'visualization3d',
      '复位',
    ]) {
      expect(JSON.stringify(result.messages)).toContain(term);
    }
  });

  it('injects it without a handle, and keeps requested empty', async () => {
    const result = await withIntent('帮我做一个打点计时器实验的3D建模');
    expect(result.requested).toEqual([]);
    expect(ids(result.injected)).toEqual(['interactive-lab']);
    expect(ids(result.intent)).toEqual(['interactive-lab']);
    expect(result.messages).toHaveLength(2);
    expect(result.text).toBe('帮我做一个打点计时器实验的3D建模');
  });

  it('queues it behind a skill the user did name, and never into requested', async () => {
    const result = await withIntent('/stage-design 帮我做一个3D建模');
    expect(ids(result.requested)).toEqual(['stage-design']);
    expect(ids(result.injected)).toEqual(['stage-design', 'interactive-lab']);
    expect(ids(result.intent)).toEqual(['interactive-lab']);
  });

  it('loads a skill once when the user also typed its handle', async () => {
    const result = await withIntent('/interactive-lab 帮我做一个3D建模');
    expect(ids(result.requested)).toEqual(['interactive-lab']);
    expect(ids(result.injected)).toEqual(['interactive-lab']);
    expect(result.intent).toEqual([]);
  });

  it('lets a cap push the intent skill out, and says where to read it', async () => {
    const result = await withIntent('/stage-design 帮我做一个3D建模', { maxCount: 1 });
    expect(ids(result.injected)).toEqual(['stage-design']);
    expect(result.deferred).toEqual([]);
    expect(result.intent).toEqual([]);
    expect(result.text).toContain('interactive-lab');
    expect(result.text).toContain('Read them with the `read` tool');
    expect(result.text).not.toContain('The user also named these skills');
  });

  it('changes nothing when no intent is passed', async () => {
    const result = await preload('帮我做一个打点计时器实验的3D建模');
    expect(result.injected).toEqual([]);
    expect(result.messages).toEqual([]);
    expect(result.intent).toEqual([]);
  });
});

describe('intentSkillsForText — the teacher asks a teacher never types as a handle', () => {
  it.each([
    '帮我出一套八年级物理单元卷',
    '根据这一章出几道题',
    '帮我组一套期中试卷',
    '做一份双向细目表',
    '出 5 道计算题',
  ])('loads the exam workflow for %s', (text) => {
    expect(ids(intentSkillsForText(text, SKILLS))).toEqual(['exam-authoring']);
  });

  it.each(['帮我批改这批作业', '把这几份卷子判一下', '给这些作业写评语'])(
    'loads the grading workflow for %s',
    (text) => {
      expect(ids(intentSkillsForText(text, SKILLS))).toEqual(['homework-grading']);
    },
  );

  it.each(['这道题符合课标吗', '帮我把教学目标对齐课标条目', '这个内容超纲了吗'])(
    'loads the alignment workflow for %s',
    (text) => {
      expect(ids(intentSkillsForText(text, SKILLS))).toEqual(['curriculum-alignment']);
    },
  );

  it.each([
    '这道题怎么做',
    '帮我讲一下牛顿第二定律',
    '按课标帮我设计一节课',
    '帮我把这一页排版一下',
  ])('stays out of %s', (text) => {
    expect(intentSkillsForText(text, SKILLS)).toEqual([]);
  });

  it('claims nothing when the teacher switched the skill off in the market', () => {
    const withoutExam = SKILLS.filter((skill) => skill.id !== 'exam-authoring');
    expect(intentSkillsForText('帮我出一套单元卷', withoutExam)).toEqual([]);
  });
});

describe('workbench outcomes', () => {
  const catalog = [
    ...SKILLS,
    ...[
      'deep-research',
      'data-analysis',
      'learning-diagnosis',
      'lesson-coach',
      'ppt-workflow',
      'slide-copy-editor',
      'teaching-deck-architect',
    ].map(builtin),
  ];
  it.each([
    ['帮我做一个“双星系统”模型', ['interactive-lab']],
    ['帮我做个打点计时器的模型', ['interactive-lab']],
    ['不要备课，不要角色，只做行星系统模型', ['interactive-lab']],
    ['给现有课程增加双星系统互动环节，制作可交互模型', ['interactive-lab']],
    ['写一个网页', []],
    ['帮我分析这个表格', ['data-analysis']],
    ['解释双星系统', []],
    ['解释双星系统模型', []],
    ['帮我做一个回归模型', []],
    ['帮我备一节双星系统的课', ['lesson-coach']],
    ['帮我备课，双星系统', ['lesson-coach']],
    ['请根据这份教材备课', ['lesson-coach']],
    ['备课：八年级浮力', ['lesson-coach']],
    ['帮我搜一下初三数学试卷和批改作业的资料', ['deep-research']],
    ['查找教学设计、课件和教案', ['deep-research']],
    ['帮我搜一下备课资料', ['deep-research']],
    ['先搜一下双星资料，然后帮我备课', ['deep-research', 'lesson-coach']],
    ['翻译“请帮我备课”', []],
    ['不要备课，解释浮力', []],
    ['帮我写教学设计', ['lesson-coach']],
    ['备一节课', ['lesson-coach']],
    ['帮我备一节课', ['lesson-coach']],
    ['帮我搜一下如何备一节课', ['deep-research']],
    ['不要帮我备一节课，只搜资料', ['deep-research']],
    ['翻译“备一节课”', []],
    ['二分搜索怎么实现', []],
    ['实现一个搜索框', []],
    ['这道题怎么做', ['learning-diagnosis']],
    ['请分析错因', ['learning-diagnosis']],
    ['什么是备课', []],
    ['制作双星系统教学 PPT', ['ppt-workflow', 'slide-copy-editor', 'teaching-deck-architect']],
  ])('routes %s', (text, expected) =>
    expect(ids(intentSkillsForText(text as string, catalog))).toEqual(expected),
  );
});
