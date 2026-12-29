import { describe, expect, it, vi } from 'vitest';
import { resolveTaskIntent } from '@/lib/server/agent-runtime/resolve-task-intent';
import { listSkills } from '@/lib/server/agent-runtime/skills';
import type { ResolvedModel } from '@/lib/server/resolve-model';

const classify = vi.hoisted(() => vi.fn());
vi.mock('@/lib/ai/llm', () => ({ callLLM: classify }));

async function run(text: string, response: string, selected?: string, previous?: string) {
  classify.mockResolvedValueOnce({ text: response });
  const { intent, preparation } = await resolveTaskIntent({
    text,
    selected,
    previous,
    skills: await listSkills(),
    connection: { model: {} } as ResolvedModel,
    signal: new AbortController().signal,
  });
  return [preparation, intent.map((skill) => skill.name)];
}

describe('semantic selection with installed skills', () => {
  it('loads the analysis and source skills with their localized titles', async () => {
    const skills = await listSkills();
    expect(skills.find((s) => s.name === 'data-analysis')?.title).toBe('数据分析与核对');
    expect(skills.find((s) => s.name === 'deep-research')?.title).toBe('深度调研');
  });
  it.each([
    ['明天的浮力公开课，开头到收尾替我排好', '["lesson"]', true, ['lesson-coach']],
    ['备一节课', '[]', true, ['lesson-coach']],
    ['帮我备一节课', '["lesson"]', true, ['lesson-coach']],
    ['找一篇公开课的报道', '["research"]', false, ['deep-research']],
    ['帮我搜一下备课资料', '["lesson"]', false, ['deep-research']],
    ['只查资料，不用备一节课', '["research","lesson"]', false, ['deep-research']],
    [
      '先搜一下资料，再帮我备一节课',
      '["research","lesson"]',
      true,
      ['deep-research', 'lesson-coach'],
    ],
    ['我想了解考试命题这个概念', '[]', false, []],
    ['请只给我一点提示', '["tutor"]', false, ['learning-diagnosis']],
    ['比较这两个季度的销售额', '["data"]', false, ['data-analysis']],
    ['课堂上学生看不懂截面，有什么好办法？', '[]', false, []],
    ['我想让学生移动切面，转到背后看', '["simulation"]', false, ['interactive-lab']],
    ['帮我搜一下可交互的3D模型', '["simulation"]', false, ['deep-research']],
    ['让学生切换史料做判断', '["inquiry"]', false, ['interactive-inquiry']],
    ['只修改上一份 Word 的落款', '["writing"]', false, ['office-writing']],
    ['修改刚才那个课堂的第三页', '["courseEdit"]', false, ['pro-editing']],
    ['帮我建一个带学生角色的互动课堂', '["classroom"]', false, ['stage-design']],
    ['帮我查一下互动课堂案例', '["classroom"]', false, ['deep-research']],
    ['帮我搜一下课件修改教程', '["courseEdit"]', false, ['deep-research']],
    [
      '先查一下资料，再修改刚才的课件',
      '["research","courseEdit"]',
      false,
      ['deep-research', 'pro-editing'],
    ],
    ['把数据做成 Excel 工作簿', 'invalid', false, ['data-analysis']],
    ['生成一个跨表汇总', 'invalid', false, ['data-analysis']],
    ['如何做 Excel 工作簿', 'invalid', false, []],
    ['帮我搜一下制作 Excel 的教程', 'invalid', false, ['deep-research']],
    ['起草周报', '["writing"]', false, ['office-writing']],
    ['做个滑块联动抛物线', 'invalid', false, ['interactive-inquiry']],
    ['让学生移动切平面', 'invalid', false, ['interactive-lab']],
    ['让学生拆开日晷并拖动各个部件', 'invalid', false, ['interactive-lab']],
    ['做个能剖开看内部的火山', 'invalid', false, ['interactive-lab']],
    ['只讨论怎么做个能剖开看内部的火山', 'invalid', false, []],
    ['帮我搜一下可旋转的三维模型', 'invalid', false, ['deep-research']],
    ['做个情境推演', 'invalid', false, ['interactive-inquiry']],
    ['做个声音实验', 'invalid', false, ['interactive-inquiry']],
    ['帮我搜一下声音实验资料', 'invalid', false, ['deep-research']],
    [
      '先搜一下资料，再设计一个三维模型',
      '["research","simulation"]',
      false,
      ['deep-research', 'interactive-lab'],
    ],
    ['帮我做一个打点计时器。', 'invalid', false, ['interactive-lab']],
    ['解释打点计时器的原理', 'invalid', false, []],
    ['翻译“帮我做一个打点计时器”', 'invalid', false, []],
    ['帮我搜一下打点计时器资料', 'invalid', false, ['deep-research']],
    ['帮我试讲浮力', 'invalid', false, ['teach-aloud']],
    [
      '复盘课堂实录，再示范怎么讲',
      '["reviewLesson","rehearse"]',
      false,
      ['teacher-style-distillation', 'teach-aloud'],
    ],
    [
      '核对数据，再做成汇报 PPT',
      '["data","slides"]',
      false,
      ['data-analysis', 'ppt-workflow', 'slide-copy-editor'],
    ],
    ['生成科普短片', '["scienceVideo"]', false, ['science-explainer-video']],
    ['普通对话', '["constructor"]', false, []],
    ['备一节数学课', 'invalid', true, ['lesson-coach']],
    ['帮我搜一下教学设计', 'invalid', false, ['deep-research']],
    ['不要备课，帮我核实这条新闻', '["verify","lesson"]', false, ['fact-check']],
  ] as const)('routes %s', async (text, reply, enabled, names) => {
    expect(await run(text, reply)).toEqual([enabled, names]);
  });
  it('skips the extra model round for greetings', async () => {
    const calls = classify.mock.calls.length;
    const result = await resolveTaskIntent({
      text: '你好！',
      skills: await listSkills(),
      connection: { model: {} } as ResolvedModel,
      signal: new AbortController().signal,
    });
    expect(result).toEqual({ preparation: false, intent: [] });
    expect(classify).toHaveBeenCalledTimes(calls);
  });
  it('uses concise context for a short follow-up', async () => {
    classify.mockResolvedValueOnce({ text: '["inquiry"]' });
    const result = await resolveTaskIntent({
      text: '第二个，就按这个做',
      recent: ['旧信息', '古代交通', '八年级'],
      previous: '怎么展示？',
      reply: '一、3D。二、交互地图。',
      skills: await listSkills(),
      connection: { model: {} } as ResolvedModel,
      signal: new AbortController().signal,
    });
    expect(JSON.parse(classify.mock.lastCall![0].prompt)).toEqual({
      current: '第二个，就按这个做',
      previous: '怎么展示？',
      recent: ['古代交通', '八年级'],
      reply: '一、3D。二、交互地图。',
    });
    expect(result.intent.map((s) => s.name)).toEqual(['interactive-inquiry']);
  });
  it('retains explicit choices without adding a second planner', async () => {
    expect(await run('大学物理', '["lesson"]', 'university-lesson-plan')).toEqual([true, []]);
    expect(await run('不要备课', '["lesson"]', 'lesson-coach')).toEqual([false, []]);
  });
  it('separates the previous instruction from the current one', async () => {
    expect(await run('只要出处', '["research"]', undefined, '帮我备一节课')).toEqual([
      false,
      ['deep-research'],
    ]);
    expect(JSON.parse(classify.mock.lastCall![0].prompt)).toEqual({
      previous: '帮我备一节课',
      current: '只要出处',
    });
  });
  it('falls back on model timeout and propagates cancellations', async () => {
    const args = {
      text: '帮我备一节课',
      skills: await listSkills(),
      connection: { model: {} } as ResolvedModel,
    };
    classify.mockRejectedValueOnce(new Error('timeout'));
    expect(
      (await resolveTaskIntent({ ...args, signal: new AbortController().signal })).preparation,
    ).toBe(true);
    await expect(resolveTaskIntent({ ...args, signal: AbortSignal.abort() })).rejects.toThrow();
  });
});
