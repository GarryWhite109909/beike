/**
 * Intent-based skill preload — the REQUEST decides, not the handle the user
 * happened to type.
 *
 * ## The gap this closes
 *
 * `interactive-lab` carries the whole 3D workflow: the three.js decision, the
 * page contract, the acceptance criteria and the failure modes that make a page
 * fail them. A teacher never types its handle. They write "帮我做一个打点计时器
 * 实验的3D建模", and whether the workflow reached the model came down to whether
 * the model chose to `read` a skill whose description happened to match. The
 * page was then built without the contract and failed acceptance afterwards —
 * the exact "页面很烂" outcome the workflow exists to prevent.
 *
 * So the turn's intent force-loads it, through the one path that already exists
 * (`buildSkillPreload`'s synthesized `read`), with the caps and the transcript
 * dedupe applying unchanged. Nothing here is a second delivery mechanism.
 *
 * Object-intent routing is shared with scene generation. A standalone
 * simulation may also be requested without any 3D vocabulary.
 *
 * ## What it deliberately does not do
 *
 *  - It never invents a skill. A rule names an installed skill; when that skill
 *    is not installed, or was detached for this message, nothing is loaded and
 *    nothing is claimed.
 *  - It does not touch `requested`. That field answers "what did the user
 *    choose", which is a different question, and the outline-constraint pointer
 *    reads it.
 */
import { requestsVisualization3d } from '@openmaic/generation';

import { requestsPreparation, requestsResearch } from '@/lib/agent-runtime/task-intent';
import type { LoadedSkill } from './skills';

/** One intent rule: a predicate over the user's text, and the skill it requires. */
interface IntentRule {
  /** The request, as the user wrote it. */
  matches: (text: string) => boolean;
  /** Installed skill name (a builtin skill's id is its directory name). */
  skill: string;
}

/**
 * The intents that cannot be served without a skill.
 *
 * Short on purpose. An entry here spends context on every turn it matches, so
 * a rule earns its place only when the turn's output is WRONG without it, not
 * when a skill would merely help. `science-formula-lab` deliberately has no
 * rule: it would fire on most science questions, and a formula answer is
 * better with it rather than wrong without it, so its description carries the
 * matching instead.
 */

/**
 * 命题 / 出题 / 组卷 / 一套题 — the words a teacher uses for a paper.
 *
 * Without the skill the items come back with invented difficulty numbers,
 * filler distractors and no 双向细目表. Narrow on purpose: "这道题怎么做" is
 * solving an existing item (`learning-diagnosis`), not authoring one.
 */
const asksForAnExamPaper = (text: string): boolean =>
  /(命题|出题|组卷|拟题|双向细目表|试卷|单元卷|模拟卷|测验卷|练习卷|期中卷|期末卷|出\s*[一二三四五六七八九十两几\d]+\s*[道套份]|出题目)/.test(
    text,
  );

/**
 * 批改 / 判卷 / 写评语 — grading, not explaining one item.
 *
 * Without the skill the feedback degrades into labels ("粗心"), whole-item
 * right/wrong scoring and student names leaking into text meant for parents.
 */
const asksForGrading = (text: string): boolean =>
  /(批改|批作业|批一下|判卷|判作业|判一下|判分|阅卷|改作业|作业批改|(?:写|给|补|加|改)[^。！？\n]{0,6}评语|评语怎么写)/.test(
    text,
  );

/**
 * 课标 / 课程标准 + an alignment verb, or a plain 超纲 question.
 *
 * The failure this prevents is a fabricated clause number: a plausible-looking
 * 条目编号 that no standard contains. Requiring the verb keeps ordinary
 * "按课标设计一节课" requests on `k12-core-literacy-planning` alone.
 */
const asksForStandardAlignment = (text: string): boolean =>
  /(超纲|超出课标)/.test(text) ||
  (/(课标|课程标准)/.test(text) &&
    /(对齐|检索|条目|对应|依据|符合|引用|出处|核实|查一下|查一查)/.test(text));

/** A complete deck's narrative and copy need their own review pass. */
const asksForPresentationCopyWork = (text: string): boolean => {
  const subject = /(ppt|课件|演示文稿|幻灯片|slides?)/i;
  // A question about a deck's meaning or content is not a request to produce or rewrite it.
  if (
    /(?:是什么|什么意思|讲的是什么|讲了什么|说了什么|在说什么|为什么|怎么理解|如何理解|哪一页|多大|多少字)/.test(
      text,
    )
  ) {
    return false;
  }
  const action =
    /(制作|做一份|做个|做一个|做.{0,20}(?:ppt|课件)|生成|重做|改成|转成|转为|改写|优化|修改|编辑|设计|评审|审阅|检查|润色|文案|大纲|叙事|逻辑|内容)/i;
  return subject.test(text) && action.test(text);
};
/** Teaching context needs an explicit learning path before slide-level copy. */
const asksForTeachingPresentation = (text: string): boolean =>
  asksForPresentationCopyWork(text) &&
  /(授课|课程|课堂|讲课|教学|学生|教案|课时|大学生|高校|高职|培训|教学设计)/i.test(text);
// Skill discovery only. Never infer a document write or a classroom from a noun.
const asksForInquiry = (text: string) =>
  !/(?:不要|不用|别做|如何|建议|可行吗|适合吗|只想了解|只要文字|三维|3D|立体|切平面)/i.test(text) &&
  /(?:做|生成|搭建|让学生|实现|开发|制作|给我|希望学生).{0,55}(?:互动探究|声音实验|听辨.{0,12}(?:频率|音色|音高)|调节水位|逐步执行.{0,12}排序|交互地图|叠加地图|情境推演|互动时间轴|证据对读|分支(?:对话|剧情)|切换史料|滑块|拖动.{0,18}(?:函数|抛物线|曲线|系数|顶点)|可交互.{0,10}(?:图表|时间线|函数图像))/.test(
    text,
  );

const asksForModel = (input: string) => {
  const text = input.normalize('NFKC').replace(/3\s+d/gi, '3D');
  if (
    /^(?:请)?(?:帮我)?(?:解释|介绍|说明|翻译|什么是|为什么|如何|怎么)|(?:原理|是什么|怎么用|如何使用|怎么工作)[？?。]?$/.test(
      text.trim(),
    ) &&
    !/(?:再|并|然后).*(?:做|制作|搭建)/.test(text)
  )
    return false;
  if (
    asksForInquiry(text) ||
    /(?:有什么好办法|适合吗|可行吗|有必要吗|只想了解|只要建议|先别做|先不做|只讨论)/.test(text)
  )
    return false;
  if (
    /(?:让学生|做|生成|给我|希望学生).{0,50}(?:拖动切平面|移动切平面|旋转.{0,12}观察背面|从背面看|立体剖面|(?:拆开|拆解|分层).{0,12}(?:拖动|放大观察)|(?:剖开|剖切).{0,8}看内部)/.test(
      text,
    )
  )
    return true;
  // Load the workflow even for a bare or mixed 3D request. The skill itself
  // respects requests for explanations, review, and other output formats.
  if (
    /(?:3d|三维|立体)\s*(?:模型|建模|model)/i.test(text) &&
    !/(?:不要|无需|不用|别)\s*(?:制作|做|生成)?\s*(?:3d|三维|立体)/i.test(text)
  )
    return true;
  if (
    /(?:不要|无需|不用|别)(?:制作|做|生成)?\s*(?:模型|建模|模拟|3D|三维|立体)|(?:数学|回归|数据|语言|概率|预测|训练|商业|盈利|算法|概念|经济|统计|机器学习|深度学习|AI|大)模型|模型配置|配置模型|(?:解释|分析|介绍|比较|评价|讲解).{0,20}模型[？?。]?$/i.test(
      text,
    )
  )
    return false;
  return (
    requestsVisualization3d(text) ||
    /(?:做|制作|搭建|构建|生成|设计|建立|实现|创建|开发|绘制|给我)[^。！？\n]{0,55}(?:模型|交互仿真|动态模拟|模拟器|交互模拟)|(?:可交互|可运行|可旋转|可拆解|动态)模型/.test(
      text,
    )
  );
};
const asksForDiagnosis = (text: string) =>
  /(?:这|那|第[一二三四五六七八九十\d]+)道?题(?:怎么[做解]|如何解|哪里错|错在哪)|(?:讲解|解答|解一下|帮我解|分析错因|诊断错因).{0,10}(?:这道题|这题|本题|错题)|(?:分析|诊断|找出).{0,14}错因/.test(
    text,
  );

const INTENT_RULES: readonly IntentRule[] = [
  {
    matches: (text) => /(?:帮我|请|给我|来)(?:模拟)?(?:试讲|示范讲解|试讲一下)/.test(text),
    skill: 'teach-aloud',
  },
  {
    matches: (text) => /(?:复盘|点评|分析).{0,12}(?:课堂实录|这节课的提问|授课过程)/.test(text),
    skill: 'teacher-style-distillation',
  },
  {
    matches: (text) => /(?:做|制作|生成|写).{0,20}科普(?:短片|视频|分镜)/.test(text),
    skill: 'science-explainer-video',
  },
  {
    matches: (text) => /(?:制定|定制|做|安排|设计).{0,12}(?:学习计划|复习计划|分层练习)/.test(text),
    skill: 'personalized-study',
  },
  {
    matches: (text) =>
      (!/(?:不要|不用|先别|怎么|如何|只问|只要解释)/.test(text) &&
        /(?:做|建|生成|导出|整理|修改|转成|制作).{0,24}(?:excel|xlsx|工作簿|跨表汇总)/i.test(
          text,
        )) ||
      /(?:分析|核对|汇总|统计|对比|清洗).{0,14}(?:表格|数据|报表|销售额|成绩|明细)|(?:数据|表格|报表|成绩).{0,8}(?:分析|汇总|核对|统计|清洗)/.test(
        text,
      ),
    skill: 'data-analysis',
  },
  {
    matches: asksForPresentationCopyWork,
    skill: 'ppt-workflow',
  },
  {
    matches: asksForPresentationCopyWork,
    skill: 'slide-copy-editor',
  },
  {
    matches: asksForTeachingPresentation,
    skill: 'teaching-deck-architect',
  },
  {
    matches: asksForInquiry,
    skill: 'interactive-inquiry',
  },
  {
    matches: (text) =>
      /(?:写|起草|整理|生成|润色|修改|导出).{0,24}(?:会议纪要|通知|邮件|工作总结|周报|申请书|word文档|docx)/i.test(
        text,
      ),
    skill: 'office-writing',
  },
  {
    matches: asksForModel,
    skill: 'interactive-lab',
  },
  {
    matches: requestsPreparation,
    skill: 'lesson-coach',
  },
  {
    matches: asksForAnExamPaper,
    skill: 'exam-authoring',
  },
  {
    matches: asksForGrading,
    skill: 'homework-grading',
  },
  { matches: asksForDiagnosis, skill: 'learning-diagnosis' },
  {
    matches: asksForStandardAlignment,
    skill: 'curriculum-alignment',
  },
];

/**
 * The installed skills this turn's request requires, in rule order.
 *
 * Total: unknown text, an uninstalled skill and a detached skill all return `[]`
 * rather than throwing, because a preload that can fail is a turn that fails
 * before the model has said anything.
 */
export function intentSkillsForText(text: string, skills: readonly LoadedSkill[]): LoadedSkill[] {
  const out: LoadedSkill[] = [];
  const seen = new Set<string>();
  // Search terms can themselves be task names ("找批改作业的论文").
  // Leave explicit additional work to its own matching rules.
  if (requestsResearch(text)) {
    const research = skills.find((entry) => entry.name === 'deep-research');
    if (research) {
      out.push(research);
      seen.add(research.id);
    }
    if (
      !requestsPreparation(text) &&
      !/(?:然后|接着|并|再|之后|同时|据此|用它).{0,12}(?:做|制作|生成|设计|写|批改|组卷|出题|创建|搭建)/.test(
        text,
      )
    )
      return out;
  }
  if (/^(?:请)?(?:帮我)?(?:翻译|把.{0,80}翻译成)/.test(text.trim())) return out;
  for (const rule of INTENT_RULES) {
    if (!rule.matches(text)) continue;
    const skill = skills.find((entry) => entry.name === rule.skill || entry.id === rule.skill);
    if (!skill || seen.has(skill.id)) continue;
    seen.add(skill.id);
    out.push(skill);
  }
  return out;
}
