import { lessons } from '@/components/educator/lessons';

// Shared display catalog. Only IDs cross the wire. All methods live on the server.
export interface LaunchGroup {
  title: string;
  multiple?: boolean;
  choices: Record<string, string>;
}

const exercises = { problems: '精选好题', check: '课前短测', practice: '分层练习册' };
const groups = new Map<string, LaunchGroup[]>([
  [
    'lesson-coach',
    [
      {
        title: '备课重点',
        multiple: true,
        choices: { design: '教学设计', activity: '课堂活动', resources: '教学资源' },
      },
      {
        title: '配套材料',
        multiple: true,
        choices: {
          slides: '教学 PPT',
          ...exercises,
          report: '学情报告',
          model: '交互实验模型',
          video: '科普短片',
        },
      },
      {
        title: '课例参考',
        choices: Object.fromEntries(lessons.map((lesson) => ['lesson-' + lesson.id, lesson.title])),
      },
    ],
  ],
  [
    'ppt-workflow',
    [
      {
        title: '版式模板',
        choices: { lecture: '课堂讲解', evidence: '数据汇报', story: '图文叙事' },
      },
    ],
  ],
  ['learning-diagnosis', [{ title: '配套材料', multiple: true, choices: exercises }]],
  [
    'personalized-study',
    [
      { title: '学习对象', choices: { individual: '一名学生', group: '一组学生' } },
      {
        title: '已有材料',
        choices: {
          answer: '只有选填答案',
          handwriting: '手写步骤待核对',
          steps: '有解题过程',
          scores: '有成绩记录',
          none: '暂时没有作答',
        },
      },
      {
        title: '想生成什么',
        multiple: true,
        choices: {
          plan: '学习计划',
          paper: '定制试卷',
          practice: '分层练习册',
          report: '学情报告',
          check: '课前短测',
        },
      },
    ],
  ],
  [
    'deep-research',
    [
      {
        title: '研究方式',
        choices: { literature: '文献综述', compare: '对比研究', sources: '资料清单' },
      },
    ],
  ],
  [
    'office-writing',
    [{ title: '文档类型', choices: { notice: '通知', minutes: '会议纪要', summary: '工作总结' } }],
  ],
  [
    'data-analysis',
    [
      {
        title: '表格任务',
        choices: { clean: '清洗核对', aggregate: '分组汇总', trend: '趋势分析' },
      },
    ],
  ],
]);

export function launchGroups(skill?: string) {
  return (skill && groups.get(skill)) || [];
}

export function toggleOption(ids: string[], group: LaunchGroup, id: string) {
  if (ids.includes(id)) return ids.filter((value) => value !== id);
  return [...ids.filter((value) => group.multiple || !Object.hasOwn(group.choices, value)), id];
}

export function decodeLaunchOptions(skill: string | undefined, raw: unknown): string[] | null {
  if (raw === undefined) return [];
  const allowed = launchGroups(skill);
  if (
    !Array.isArray(raw) ||
    raw.length > allowed.reduce((n, g) => n + Object.keys(g.choices).length, 0)
  )
    return null;
  const ids = new Set<string>();
  for (const id of raw) {
    if (typeof id !== 'string' || ids.has(id)) return null;
    const group = allowed.find((g) => Object.hasOwn(g.choices, id));
    if (!group || (!group.multiple && Object.keys(group.choices).some((k) => ids.has(k))))
      return null;
    ids.add(id);
  }
  return [...ids];
}
