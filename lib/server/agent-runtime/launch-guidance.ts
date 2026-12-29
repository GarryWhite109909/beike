import { lessons } from '@/components/educator/lessons';
import { decodeLaunchOptions, launchGroups } from '@/lib/agent-runtime/launch-options';
import type { LoadedSkill } from './skills';

const methods: Record<string, string> = {
  design: '对齐教学目标、活动与评价，核对总时长。',
  activity: '给出可直接使用的材料、操作、预期反应和分支追问。',
  resources: '按教学环节组织资源，区分自制与有出处的材料。',
  slides: '制作可编辑教学演示，学生页与讲者提示分开。',
  problems: '按辨析和迁移挑题，列来源、入选理由、解法与追问。区分原题、改编和自编。',
  check: '用短题区分前置知识、误解和迁移，附答案、预计用时和重教判据。',
  practice: '围绕同一难点逐步撤去提示，附进入条件、解析和延迟复测。',
  report: '核对样本与缺考，匿名报告有证据的差异和复测办法。仅有总分不推断错因。',
  model: '提供能独立打开的交互作品，检验两组条件和复位效果。',
  video: '核对原理、时长与镜头。明确区分可拍摄分镜与实际生成的影片。',
  individual: '按知识点记录个人掌握证据。',
  group: '按具体作答灵活分组，保留个体差异。',
  answer: '先用一道追问区分解题思路，允许记不清。',
  handwriting: '转写清晰步骤，标记并核对影响判断的疑点。',
  steps: '定位首处有证据的偏差，给验证题。',
  scores: '核对满分、实得分和考点，只有总分时先设计短测。',
  none: '先做起点短测，等真实反馈再调整难度。',
  plan: '结合可用时间安排间隔练习、达标条件和复测后的调整。',
  paper: '按考点、分值、层次和用时编制细目表，分开学生卷与评分细则。',
  lecture: '米白底、深墨标题、青色重点。先提问题，中部大图或例题，底部留一句检验问题。讲解放备注。',
  evidence:
    '白底、藏蓝文字、琥珀色标关键差异。结论标题、主图、紧邻数据的标注与来源，保留单位和基期。',
  story: '深色整幅主视觉与浅底细节页交替。用单一焦点引导视线，短标题放在留白区，逐页推进因果。',
  literature: '明确检索范围、纳入排除理由和证据分歧。',
  compare: '用同一口径逐项比较，注明不可比项。',
  sources: '只列去重的来源、可访问位置和各自用途。',
  notice: '逐项核对对象、时间地点、行动要求和反馈渠道。',
  minutes: '分离决定、待议与行动项，标清责任人和期限。',
  summary: '按目标对照成果、证据与后续行动。',
  clean: '保留原值与异常行，记录每种修正的依据。',
  aggregate: '核对分组键、分母与总计。',
  trend: '统一时间粒度和基期，标注缺期与异常点。',
};
const companions: Record<string, string> = {
  slides: 'ppt-workflow',
  paper: 'exam-authoring',
  check: 'exam-authoring',
  practice: 'exam-authoring',
  report: 'data-analysis',
  model: 'interactive-lab',
  video: 'science-explainer-video',
};

export function lessonExample(id: string) {
  const lesson = lessons.find((item) => 'lesson-' + item.id === id);
  if (lesson)
    return (
      '参考课例《' +
      lesson.title +
      '》。保留当前课题，只迁移提问方法。' +
      [
        lesson.question,
        lesson.options[lesson.best][0],
        lesson.talk,
        lesson.check,
        lesson.evidence,
      ].join('\n')
    );
}

export function launchGuidance(
  skill: LoadedSkill | null,
  raw: unknown,
  available: readonly LoadedSkill[],
) {
  const options = skill?.source === 'builtin' && decodeLaunchOptions(skill.name, raw);
  if (!skill || !options) return { prompt: '', skills: [] };
  const groups = launchGroups(skill.name);
  const lines = options.map((id) => {
    const label = groups.find((g) => Object.hasOwn(g.choices, id))!.choices[id];
    const example = lessonExample(id);
    if (example) return example;
    return label + '。' + methods[id];
  });
  const skills = available.filter(
    (s) => s.source === 'builtin' && options.some((id) => companions[id] === s.name),
  );
  return {
    skills,
    prompt:
      '\n<launch_choices>\n本轮选择的功能是 ' +
      skill.name +
      '。按此理解简短主题，正文中的限制和更正优先，只在可用工具范围内执行。\n' +
      lines.join('\n') +
      '\n</launch_choices>\n',
  };
}
