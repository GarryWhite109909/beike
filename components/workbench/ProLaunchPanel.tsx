'use client';

import '@/components/educator/studio.css';
import { getShowcaseSample, type ShowcaseSample } from '@/lib/showcase/samples';

/**
 * The Pro launch face — the back of the homepage card.
 *
 * The design lineage is the spike's S7→S9 subtraction, and what survives here
 * is deliberately little: ONE composer. No headline
 * (the wordmark above the card is the headline — a second one was the
 * two-stacked-headlines problem), no search toggle (the agent decides when to
 * search; a capability the user cannot predict is not a control). The composer
 * also carries attachment, course-reference, and skill-menu affordances.
 *
 * Submitting creates the session here and opens it in `/workspace`. This is the
 * only launch composer, so an intermediate route would only duplicate its
 * draft, attachment and error handling.
 *
 * The rules, since the next person will want to add something:
 *  1. One visual focus, and one border — the composer IS the card.
 *  2. A control states itself or it is an icon; a question the user cannot
 *     answer yet is not a control at all.
 *  3. Prose is not a feature. The agent's first chat message answers "what
 *     will this do" better, in the place where it matters.
 */
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ComponentType,
} from 'react';
import {
  ArrowUp,
  ArrowUpRight,
  ChevronLeft,
  ChevronRight,
  Sparkles,
  SquareArrowOutUpRight,
  X,
  Ellipsis,
  ClipboardList,
  ClipboardCheck,
  BookOpenText,
  Presentation,
  MessageSquareText,
  Atom,
  FileText,
  Table2,
  Search,
  Clapperboard,
  UsersRound,
} from 'lucide-react';
import { toast } from 'sonner';
import { useI18n } from '@/lib/hooks/use-i18n';
import { teachingContext } from '@/components/educator/TeachingSuggestions';
import { cn } from '@/lib/utils/cn';
import { composerFilesFromClipboard } from '@/lib/workbench/composer-file-transfer';
import { visibleAttachments } from '@/lib/workbench/composer-attachments';
import { createWorkbenchSession, type WorkbenchMaterial } from '@/lib/workbench/session-store';
import {
  COMPOSER_SEND_ARIA_KEYSHORTCUTS,
  composerKeyEventOf,
  shouldSendComposerKey,
} from '@/lib/workbench/composer-keys';
import {
  AtSignButton,
  AttachButton,
  SkillButton,
  SkillSlashMenu,
  VoiceButton,
  useComposerMaterials,
  useMaterialMentions,
  useMaterialSeed,
  type AgentSkillInfo,
  type ComposerMaterials,
  type MaterialSeed,
} from '@/components/workbench/compose-extras';
import { insertSkillHandle, seedSlashQuery } from '@/lib/workbench/composer-skills';
import { takePromptSeed, type PromptSeed } from '@/lib/workbench/prompt-seed';
import { resolveComposerMenu } from '@/lib/workbench/composer-menus';
import {
  ComposerInput,
  focusComposerWhenShown,
  type ComposerInputHandle,
} from '@/components/workbench/composer-input';
import { useInlineMentions } from '@/components/workbench/use-inline-mentions';
import {
  expandMentions,
  stripMentions,
  type InlineMention,
} from '@/lib/workbench/composer-mentions';
import {
  blockSentence,
  ComposerAttachments,
  ComposerDropLabel,
  useComposerFileDrop,
} from '@/components/workbench/composer-attachments';
import { CourseMentionMenu } from '@/components/workbench/course-mention-menu';
import { stagedMaterialOf } from '@/lib/workbench/material-mention';
import {
  orderCourseMentionCandidates,
  replaceCourseMention,
  type CourseMentionSource,
} from '@/lib/workbench/course-mention';
import {
  addCourseRef,
  makeCourseRef,
  removeCourseRef,
  type CourseRef,
} from '@/lib/workbench/course-refs';

export type { PromptSeed } from '@/lib/workbench/prompt-seed';

/** Stable identity, so the `@` memo does not re-run on every parentless render. */
const NO_COURSE_OPTIONS: readonly CourseMentionSource[] = [];

/** The composer's editable box, by the test id it already carries. */
const PROMPT_TEST_ID = 'pro-launch-prompt';
interface LaunchExample {
  /** Short subject or technology label shown on the case card. */
  readonly tag: string;
  /** Concrete request that fills the composer when clicked. */
  readonly prompt: string;
}

interface LaunchTask {
  readonly label: string;
  readonly description: string;
  readonly icon: ComponentType<{ size?: number; className?: string }>;
  /** Optional internal routing hint; the UI never depends on a skill existing. */
  readonly skill?: string;
  readonly hint: string;
  /** Ids of existing works (lib/showcase/samples.ts) the teacher can open and browse. */
  readonly samples?: readonly string[];
  /** Example questions used when no existing work is available yet. */
  readonly examples: readonly LaunchExample[];
}

const primaryTasks: readonly LaunchTask[] = [
  {
    label: '备课',
    description: '教学设计 · 学案 · 课堂活动',
    icon: BookOpenText,
    skill: 'lesson-coach',
    hint: '说说学段、课题和课时，或附上教材 / 教参…',
    examples: [
      {
        tag: '高中物理',
        prompt: '给高一物理《速度》备一节45分钟的课，包含情境导入、探究活动和随堂检测。',
      },
      {
        tag: '初中语文',
        prompt: '把《荷塘月色》这一课改成适合阅读基础较弱班级的教学设计，重点放在品读语言。',
      },
      {
        tag: '复习课',
        prompt: '把这一单元的内容整合成一节40分钟的复习课，带知识结构图和易错点。',
      },
    ],
  },
  {
    label: '做PPT',
    description: '可编辑课件 · 讲稿',
    icon: Presentation,
    skill: 'ppt-workflow',
    hint: '说说学段、课题、课时和风格，或附上学校模板…',
    examples: [
      {
        tag: '数学',
        prompt: '把《一次函数》做成15页课堂讲解PPT，每页附一段讲稿。',
      },
      {
        tag: '地理',
        prompt: '为八年级地理《中国的地形》做一份数据汇报风格的课件，配两张示意图。',
      },
      {
        tag: '说课/家长会',
        prompt: '把这份《速度》教案转成12页说课课件，每页配讲稿和版面建议。',
      },
    ],
  },
  {
    label: '出题练习',
    description: '分层练习 · 单元卷 · 变式题',
    icon: ClipboardList,
    skill: 'exam-authoring',
    hint: '说说学段、知识点、题量和难度，或附上原题…',
    examples: [
      {
        tag: '分层练习',
        prompt: '为《二次函数》出一份分层练习（基础 / 提高 / 拓展），附答案与解析。',
      },
      {
        tag: '单元测试',
        prompt: '按中考题型为《欧姆定律》出一份45分钟的单元测试，并标注每题知识点和难度。',
      },
      {
        tag: '错题变式',
        prompt: '根据这3道错题，各出2道同知识点变式题，难度稍作变化。',
      },
    ],
  },
  {
    label: '批改讲评',
    description: '作业批改 · 错因分析 · 讲评课',
    icon: ClipboardCheck,
    skill: 'homework-grading',
    hint: '上传学生作业 / 试卷照片，说清年级和题目…',
    examples: [
      {
        tag: '作业批改',
        prompt: '上传这份五年级数学作业照片，标出错题、分析错因，并给出讲评要点。',
      },
      {
        tag: '试卷讲评',
        prompt: '根据这份单元测试成绩和答题情况，整理班级共性错题，生成一节20分钟的试卷讲评课。',
      },
      {
        tag: '作文批改',
        prompt: '批改这10篇初二英语作文，按内容、语法、结构给分档评语，并汇总共性问题。',
      },
    ],
  },
  {
    label: '互动教具',
    description: '3D · 动态几何 · 地图与实验模拟',
    icon: Atom,
    skill: 'interactive-lab',
    hint: '描述想让学生拖动、调参或观察的模型…',
    samples: ['ticker-timer-3d', 'experiment-studio'],
    examples: [
      {
        tag: '3D 模型',
        prompt: '做一个正方体被平面切开的3D模型：拖动切平面，同时显示截面的真实形状。',
      },
      {
        tag: '地理地图',
        prompt: '做一张四川盆地等高线地形图：调节水位高度，看河流与淹没范围怎么变化。',
      },
      {
        tag: '动态几何',
        prompt:
          '做一个动态几何演示：拖动点改变三角形，观察中线交点位置，或让割线逼近切线看斜率变化。',
      },
      {
        tag: '音频实验',
        prompt: '做一个声音听辨实验：实时显示声波，拖动滑块改变音高和音色，让学生对比听感。',
      },
      {
        tag: '编程调试',
        prompt: '做一个冒泡排序调试器：单步执行每一轮比较，高亮交换的两个数并显示变量变化。',
      },
      {
        tag: '体育分析',
        prompt: '上传一段立定跳远视频，叠加起跳角度、关键帧和轨迹，比较两次动作的差异。',
      },
      {
        tag: '文本校勘',
        prompt: '做一个古诗改字对照页：替换诗中某个字，并排显示两版原文、注释和意境差异说明。',
      },
      {
        tag: '模拟决策',
        prompt:
          '做一个城市规划模拟游戏：在预算限制下调整交通和绿地，观察拥堵、污染和居民满意度的变化。',
      },
      {
        tag: '数据探究',
        prompt: '做一个数据新闻互动页：改变样本比例，实时看统计图和结论是否还成立。',
      },
      {
        tag: '历史情境',
        prompt: '设计一个历史分支对话：学生扮演调查记者，围绕同一事件选择不同追问，走向不同结论。',
      },
      {
        tag: '天文轨道',
        prompt: '做一个双星系统模型：拖动两颗恒星的质量比，观察轨道、周期和速度的变化。',
      },
      {
        tag: '数学实验',
        prompt: '做一个函数图像与参数实验：拖动 a 改变抛物线开口，实时显示顶点和对称轴。',
      },
      {
        tag: '电路仿真',
        prompt: '做一个串联 / 并联电路实验：点击开关，观察灯泡亮灭和电流表读数的变化。',
      },
      {
        tag: '分子结构',
        prompt: '做一个甲烷分子球棍模型：可以旋转、拆解，并标注键角和原子类型。',
      },
      {
        tag: '生物生态',
        prompt: '做一个草原生态系统模拟：调整草、兔、鹰的数量，观察食物链和种群波动。',
      },
      {
        tag: '地图填图',
        prompt: '做一个中国地形填图游戏：拖动山脉和河流名称到正确位置，给出对错反馈。',
      },
      {
        tag: '音乐乐理',
        prompt: '做一个五线谱与钢琴键联动演示：点击琴键，显示音名、唱名和波形。',
      },
      {
        tag: '课堂互动',
        prompt: '做一个课堂随机点名与分组转盘：导入学生名单，一键抽取或分成若干小组。',
      },
    ],
  },
  {
    label: '写材料',
    description: '通知 · 总结 · 家长信 · 发言稿',
    icon: FileText,
    skill: 'office-writing',
    hint: '说清写给谁、什么场合、要多长…',
    examples: [
      {
        tag: '家长会通知',
        prompt: '写一份周五家长会的通知，说清时间、地点和需要家长准备的事项。',
      },
      {
        tag: '教学总结',
        prompt: '把这学期物理教学情况整理成一份1500字的教学工作总结。',
      },
      {
        tag: '家长信',
        prompt: '起草一份期中考试后的家长信，语气温和，附上三条家庭配合建议。',
      },
      {
        tag: '学生评语',
        prompt: '给这30名学生各写两条期末评语，语气温暖具体，不出现模板套话。',
      },
      {
        tag: '会议纪要',
        prompt: '把这份教研组会议记录整理成会议纪要，列出决议事项和负责人。',
      },
    ],
  },
];

const moreGroups: readonly { readonly title: string; readonly items: readonly LaunchTask[] }[] = [
  {
    title: '班级与家校',
    items: [
      {
        label: '班级事务',
        description: '座位表 · 值日表 · 班级活动 · 家长会方案',
        icon: UsersRound,
        hint: '说清班级、人数和要安排的事…',
        examples: [
          {
            tag: '座位表',
            prompt: '按身高、视力和同桌互补把45名学生排成6列座位表，并标出需要关注的位置。',
          },
          {
            tag: '班级活动',
            prompt: '设计一份运动会班级入场式和后勤分工方案，列出时间节点和负责人。',
          },
          {
            tag: '家长会',
            prompt: '帮我规划一次40分钟的家长会流程，含开场、成绩说明、互动环节和结束语。',
          },
        ],
      },
      {
        label: '家校沟通',
        description: '家长信 · 学生评语 · 沟通要点',
        icon: MessageSquareText,
        hint: '说清对象、场合和想表达的重点…',
        examples: [
          {
            tag: '成绩反馈',
            prompt: '家长会上如何反馈孩子成绩下滑？帮我写一段温和、可操作的沟通要点。',
          },
          {
            tag: '行为沟通',
            prompt: '孩子上课经常走神，写一段与家长沟通的谈话提纲，语气建设性。',
          },
        ],
      },
    ],
  },
  {
    title: '教研成长',
    items: [
      {
        label: '查资料与研究',
        description: '梳理观点 · 对比版本 · 列出可查证来源',
        icon: Search,
        skill: 'deep-research',
        hint: '说清要查的问题、时间范围或资料类型…',
        examples: [
          {
            tag: '课题调研',
            prompt: '梳理近五年“大单元教学”的主要观点和争议，列出可查证的参考来源。',
          },
          {
            tag: '教材对比',
            prompt: '对比人教版和北师大版《一次函数》章节的编排差异。',
          },
        ],
      },
      {
        label: '模拟试讲',
        description: 'AI 讲给你听 · 随时插问 · 教师视角复盘',
        icon: MessageSquareText,
        skill: 'teach-aloud',
        hint: '想听哪一段？可以指定学生基础和时长…',
        examples: [
          {
            tag: '试讲演练',
            prompt: '面向初二学生试讲《一次函数》第一课时，讲完停在第一个检测问题等我回答。',
          },
          {
            tag: '改讲法',
            prompt: '把《速度》这段试讲改成更贴近学生生活的导入，并说明修改理由。',
          },
        ],
      },
      {
        label: '微课与科普视频',
        description: '脚本 · 分镜 · AI 视频',
        icon: Clapperboard,
        skill: 'science-explainer-video',
        hint: '说清知识点、目标年级和时长…',
        examples: [
          {
            tag: '科普短片',
            prompt: '为“牛顿第一定律”写一段2分钟科普短片脚本，并生成分镜和配音视频。',
          },
          {
            tag: '微课',
            prompt: '把“光合作用”做成3分钟微课视频，面向初一学生。',
          },
        ],
      },
      {
        label: '教研与评课',
        description: '课堂实录分析 · 听评课记录 · 改进建议',
        icon: UsersRound,
        skill: 'teacher-style-distillation',
        hint: '贴入课堂实录或上传教案，说说想重点看什么…',
        examples: [
          {
            tag: '课堂复盘',
            prompt: '根据我上传的课堂实录文字，梳理提问和评价方式，给出3条改进建议。',
          },
          {
            tag: '听评课记录',
            prompt: '帮我写一份公开课听评课记录，包含亮点、问题和改进建议。',
          },
        ],
      },
    ],
  },
  {
    title: '办公事务',
    items: [
      {
        label: '处理表格数据',
        description: '成绩统计 · 质量分析 · 名单整理',
        icon: Table2,
        skill: 'data-analysis',
        hint: '上传表格，说明需要比较什么、如何汇总…',
        examples: [
          {
            tag: '成绩分析',
            prompt: '把这份成绩表按班级统计均分、优秀率和低分率，并画出对比图。',
          },
          {
            tag: '名单整理',
            prompt: '把这份学生名单按班级分组、去重并生成汇总表。',
          },
        ],
      },
    ],
  },
];

/**
 * One card under the composer: a work that exists (its cover is real, and it
 * can be browsed), or a way of asking that fills the composer.
 */
type LaunchCard =
  | { readonly kind: 'sample'; readonly sample: ShowcaseSample }
  | {
      readonly kind: 'prompt';
      readonly tag: string;
      readonly prompt: string;
      readonly tone: number;
    };

/** A category's cards: its works first, then its example questions. */
function taskCards(task: LaunchTask): readonly LaunchCard[] {
  const samples = (task.samples ?? [])
    .map((id) => getShowcaseSample(id))
    .filter((sample): sample is ShowcaseSample => !!sample)
    .map((sample) => ({ kind: 'sample' as const, sample }));
  const prompts = task.examples.map((example, index) => ({
    kind: 'prompt' as const,
    tag: example.tag,
    prompt: example.prompt,
    tone: index % 5,
  }));
  return [...samples, ...prompts];
}

/**
 * What "推荐" shows: the works that exist, then one question from each of the
 * everyday categories — enough to see what this is for without reading a menu.
 */
const RECOMMENDED_CARDS: readonly LaunchCard[] = [
  ...primaryTasks.flatMap(taskCards).filter((card) => card.kind === 'sample'),
  ...primaryTasks.slice(0, 4).map((task, index) => ({
    kind: 'prompt' as const,
    tag: task.examples[0]!.tag,
    prompt: task.examples[0]!.prompt,
    tone: index % 5,
  })),
];

function LaunchCardView({
  card,
  disabled,
  onPick,
}: {
  readonly card: LaunchCard;
  readonly disabled: boolean;
  readonly onPick: (prompt: string) => void;
}) {
  if (card.kind === 'sample') {
    const { sample } = card;
    return (
      <div className="wsc-card">
        <button
          type="button"
          className="wsc-card-main"
          disabled={disabled}
          onClick={() => onPick(sample.prompt)}
        >
          <span className="wsc-card-cover">
            <img src={sample.cover} alt="" loading="lazy" />
          </span>
          <span className="wsc-card-body">
            <span className="wsc-card-title">{sample.title}</span>
            <span className="wsc-card-note">{sample.note}</span>
          </span>
        </button>
        <a
          className="wsc-card-link"
          href={`/showcase/${encodeURIComponent(sample.id)}`}
          data-testid={`pro-launch-sample-${sample.id}`}
        >
          浏览作品
          <SquareArrowOutUpRight aria-hidden="true" />
        </a>
      </div>
    );
  }
  return (
    <button
      type="button"
      className={cn('wsc-card', `wsc-tone-${card.tone}`)}
      disabled={disabled}
      onClick={() => onPick(card.prompt)}
    >
      <span className="wsc-card-cover wsc-card-cover-text">
        <strong>{card.tag}</strong>
        <ArrowUpRight aria-hidden="true" />
      </span>
      <span className="wsc-card-body">
        <span className="wsc-card-note">{card.prompt}</span>
      </span>
    </button>
  );
}

export function ProLaunchPanel({
  autoFocus = false,
  focusSignal = 0,
  variant = 'default',
  courseOptions = NO_COURSE_OPTIONS,
  onSessionCreated,
  onSessionCreatedAfterLeaving,
  materialSeed,
  onMaterialSeedConsumed,
  promptSeed,
  onPromptSeedConsumed,
}: {
  autoFocus?: boolean;
  /** Increment to clear the draft/attachments and focus this existing composer. */
  focusSignal?: number;
  variant?: 'default' | 'workspace';
  /**
   * What the `@` picker may name, newest first — the workspace's own course list,
   * handed down rather than fetched here (the shell already has it).
   *
   * Empty means no picker at all: `@` with nothing to offer is a menu that only
   * ever says "no matches". There is deliberately no `activeCourseId` or session
   * scope on this surface — the home face has no classroom pane beside it and no
   * conversation yet, so the ordering degrades to "recent, newest first" on its
   * own rather than through a special case.
   */
  courseOptions?: readonly CourseMentionSource[];
  /** Opens the new conversation through the workspace's client-owned pane controller. */
  onSessionCreated: (sessionId: string) => void;
  /**
   * The conversation was created after this composer left the tree (its POST
   * was in flight). The host decides whether that leaving was the teacher
   * moving on; without it, such an answer is dropped.
   */
  onSessionCreatedAfterLeaving?: (sessionId: string) => void;
  /** A knowledge base hand-over; this composer takes the ones for `home`. */
  materialSeed?: MaterialSeed | null;
  onMaterialSeedConsumed?: (key: number) => void;
  /**
   * An example picked outside the composer (the first-run tour): its text
   * replaces the draft and, with `send`, is sent. Taken once per key, ever (see
   * `lib/workbench/prompt-seed.ts`); the host drops it on `onPromptSeedConsumed`.
   */
  promptSeed?: PromptSeed | null;
  onPromptSeedConsumed?: (key: number) => void;
}) {
  const { t, locale } = useI18n();
  const teacherHome = variant === 'workspace' && locale === 'zh-CN';
  const [task, setTask] = useState<LaunchTask>();
  const [prompt, setPrompt] = useState('');
  const [more, setMore] = useState(false);
  const chipsRef = useRef<HTMLDivElement | null>(null);
  /** Which way the chip row can still scroll: an arrow appears only then. */
  const [chipsScroll, setChipsScroll] = useState({ left: false, right: false });
  const hint = !task && teachingContext(undefined, prompt);
  const chooseTask = useCallback((next?: LaunchTask) => {
    setTask(next);
    setMore(false);
  }, []);

  useEffect(() => {
    const el = chipsRef.current;
    if (!el) return;
    const measure = () =>
      setChipsScroll({
        left: el.scrollLeft > 1,
        right: el.scrollLeft + el.clientWidth < el.scrollWidth - 1,
      });
    measure();
    el.addEventListener('scroll', measure, { passive: true });
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => {
      el.removeEventListener('scroll', measure);
      observer.disconnect();
    };
  }, [task, more]);

  const scrollChips = (direction: 1 | -1) => {
    chipsRef.current?.scrollBy({ left: direction * 240, behavior: 'smooth' });
  };

  /** What the feed shows: the chosen category's cards, or the recommended mix. */
  const feedCards = task ? taskCards(task) : RECOMMENDED_CARDS;
  const [submitting, setSubmitting] = useState(false);
  /** Invalidates a slow create when this panel is reset or sends again. */
  const requestGeneration = useRef(0);
  /** A create is in flight from this composer (see `submit`). */
  const sending = useRef(false);
  /** This panel left the tree: a slow create's answer goes to the host. */
  const left = useRef(false);
  /** The draft an Escape closed the `@` menu on — same rule as the chat composer. */
  const [mentionDismissed, setMentionDismissed] = useState<string | null>(null);
  const inputRef = useRef<ComposerInputHandle | null>(null);
  const [speechActive, setSpeechActive] = useState(false);
  const handleTranscription = useCallback((text: string) => {
    inputRef.current?.insertTranscription(text);
  }, []);

  const focusWhenShown = useCallback(() => focusComposerWhenShown(inputRef, PROMPT_TEST_ID), []);

  useEffect(() => {
    if (autoFocus) return focusWhenShown();
  }, [autoFocus, focusWhenShown]);

  useLayoutEffect(() => {
    left.current = false;
    return () => {
      left.current = true;
    };
  }, []);

  // Durable materials (upload first, referenced at session creation) and
  // the `/` skill menu.
  const materials = useComposerMaterials();
  // Read by the mention hook's drop handler, which is declared before it is.
  useEffect(() => {
    materialsRef.current = materials;
  });
  /**
   * Where the caret goes after a skill handle is written into the draft — the
   * same one-shot DOM instruction the conversation composer uses.
   */
  const pendingCaret = useRef<number | null>(null);
  /**
   * Where the caret is in the box — the other half of both triggers (the token
   * around it is what opens a menu). Reported by `ComposerInput`; the two
   * programmatic moves set it themselves. Same wiring as `WorkbenchChat`.
   */
  const [caret, setCaret] = useState(0);
  const [caretBesideChip, setCaretBesideChip] = useState(false);
  const reportCaret = useCallback((next: number, besideChip: boolean) => {
    setCaret(next);
    setCaretBesideChip(besideChip);
  }, []);
  /**
   * Put text in the box, caret at its end. Same one door as `WorkbenchChat`, for
   * the same reason: the draft and the caret the triggers read must never describe
   * two different states.
   */
  const replacePrompt = useCallback((text: string) => {
    setPrompt(text);
    setCaret(text.length);
  }, []);
  /** Mirrors `mentionDismissed`: see `WorkbenchChat` for why a pick needs it. */
  const [slashDismissed, setSlashDismissed] = useState<string | null>(null);
  /**
   * Classrooms named for this first message.
   *
   * Local state, not the owner-fenced refs store: that store exists because the
   * element picker lives on the other side of the workspace and two conversations
   * must never see each other's drafts. This composer is one instance with no
   * conversation behind it yet, so there is nothing to fence it against. The
   * refs are sent with session creation.
   */
  const [courseRefs, setCourseRefs] = useState<readonly CourseRef[]>([]);
  /**
   * The `@` picks, written into the draft as inline mentions; taking one out of
   * the text takes its reference with it.
   */
  const materialsRef = useRef<Pick<ComposerMaterials, 'remove' | 'addExisting'> | null>(null);
  /** What an `@` pick staged, for the undo that brings its chip back. */
  const pickedMaterials = useRef(new Map<string, WorkbenchMaterial>());
  const inlineMentions = useInlineMentions(
    useCallback((dropped: InlineMention) => {
      if (dropped.kind === 'course') {
        setCourseRefs((current) => removeCourseRef(current, dropped.id));
      } else {
        materialsRef.current?.remove(dropped.id);
      }
    }, []),
    useCallback((revived: InlineMention) => {
      if (revived.kind === 'course') {
        const ref = makeCourseRef(revived.id, revived.name);
        if (ref) setCourseRefs((current) => addCourseRef(current, ref));
      } else {
        const material = pickedMaterials.current.get(revived.id);
        if (material) materialsRef.current?.addExisting(material);
      }
    }, []),
  );
  const [mentionOpen, setMentionOpen] = useState(false);
  const [pickerQuery, setPickerQuery] = useState('');
  // One popover at a time, one rule for both composers. The `@` menu's two
  // ways in: the keystroke and the `@` button.
  const {
    menu: openMenu,
    slash,
    mention,
  } = resolveComposerMenu({
    draft: prompt,
    caret,
    caretBesideChip,
    slashDismissedOn: slashDismissed,
    mentionDismissedOn: mentionDismissed,
    courseMenuRequested: mentionOpen,
    // Classrooms, or the knowledge base when materials are enabled.
    courseMenuAvailable: courseOptions.length > 0 || materials.enabled,
  });
  const mentionQuery = mentionOpen ? pickerQuery : (mention?.query ?? '');
  const mentionMenuOpen = openMenu === 'course';
  const mentionMenuId = useId();
  /**
   * Every way out of the picker, in one place — Escape, a press outside it, a
   * pick, a submit. Closing never touches the draft; it only stops the `@` token
   * already in it from reopening what was dismissed.
   */
  const closeMention = useCallback(() => {
    setMentionOpen(false);
    setMentionDismissed(prompt);
    inputRef.current?.focus();
  }, [prompt]);
  /** The toolbar opens the same picker with a dedicated search field. */
  const openMention = useCallback(() => {
    inputRef.current?.focus();
    setMentionDismissed(null);
    setPickerQuery('');
    setMentionOpen(true);
  }, []);
  /**
   * What every pick leaves behind. Mid-sentence picks are possible, so the
   * caret goes back to the gap the token left. Same rule as
   * `WorkbenchChat.finishMentionPick`.
   */
  const finishMentionPick = (pick?: Parameters<typeof inlineMentions.add>[3]) => {
    const removal = !mentionOpen && mention ? replaceCourseMention(prompt, mention) : null;
    let next = removal?.draft ?? prompt;
    let nextCaret = removal?.caret ?? inputRef.current?.selectionStart ?? prompt.length;
    // The pick goes into the sentence where the `@` was, as an inline mention.
    const written = pick ? inlineMentions.add(next, nextCaret, nextCaret, pick) : null;
    if (written) {
      next = written.draft;
      nextCaret = written.caret;
    }
    if (next !== prompt) {
      pendingCaret.current = nextCaret;
      setCaret(nextCaret);
      setPrompt(next);
    }
    // The mention just written must not reopen the menu it came from.
    setMentionDismissed(next);
    setMentionOpen(false);
    setSlashDismissed(next);
    inputRef.current?.focus();
  };
  // No conversation yet: nothing is attached, so no row is marked as such.
  const materialMentions = useMaterialMentions({
    open: mentionMenuOpen,
    enabled: materials.enabled,
    query: mentionQuery,
    sessionId: null,
    staged: materials.materials,
  });
  const untitledCourse = t('workspace.untitledCourse');
  const mentionCandidates = useMemo(
    () =>
      !mentionMenuOpen
        ? []
        : orderCourseMentionCandidates({
            query: mentionQuery,
            // No classroom pane on this surface, so the ordering falls through
            // to "recent".
            activeCourseId: null,
            courses: courseOptions,
            referencedIds: courseRefs.map((ref) => ref.stageId),
            untitled: untitledCourse,
          }),
    [courseOptions, courseRefs, mentionQuery, mentionMenuOpen, untitledCourse],
  );
  // A course is only ever named in the text; a material picked from the `@`
  // menu is too, so it has no card.
  const mentionedMaterial = (materialId: string) => inlineMentions.has('material', materialId);
  const drop = useComposerFileDrop({
    enabled: materials.enabled,
    disabled: submitting,
    onFiles: materials.addFiles,
  });
  // A drag over an empty composer shows its drop slot where the cards go.
  const hasComposerExtras =
    materials.notice !== null ||
    drop.dragging ||
    visibleAttachments(materials.attachments, mentionedMaterial).length > 0;

  /**
   * Write `/skill-name ` into the draft and leave NO menu open behind it. Same
   * function, same discipline as `WorkbenchChat.loadSkill` — an input box is an
   * input box.
   */
  const loadSkill = useCallback(
    (picked: AgentSkillInfo) => {
      chooseTask();
      // The live selection: the element is the freshest answer either way.
      const at = inputRef.current?.selectionStart ?? null;
      setPrompt((current) => {
        const next = insertSkillHandle(current, picked.name, at ?? current.length);
        pendingCaret.current = next.caret;
        setCaret(next.caret);
        setMentionOpen(false);
        setMentionDismissed(next.draft);
        setSlashDismissed(next.draft);
        return next.draft;
      });
    },
    [chooseTask],
  );
  /**
   * The skill button's way in — same shape as `WorkbenchChat.openSkillMenu`:
   * seed a `/` at the caret and the menu machinery opens the slash menu over
   * the input with the full list.
   */
  const openSkillMenu = useCallback(() => {
    inputRef.current?.focus();
    // Same rule as `WorkbenchChat.openSkillMenu`: clear the dismissal, then
    // look at the token — a live one reopens, a missing one gets seeded
    // (normalized, so a word-end caret still yields a real query token).
    setSlashDismissed(null);
    if (slash !== null) return;
    const seed = seedSlashQuery(prompt, inputRef.current?.selectionStart ?? prompt.length);
    if (!seed) return;
    pendingCaret.current = seed.caret;
    setCaret(seed.caret);
    setPrompt(seed.draft);
  }, [prompt, slash]);
  /** The slash menu's one exit — mirrors `closeMention` (see `WorkbenchChat`). */
  const closeSkillMenu = useCallback(() => {
    setSlashDismissed(prompt);
  }, [prompt]);

  useEffect(() => {
    const caret = pendingCaret.current;
    if (caret === null) return;
    pendingCaret.current = null;
    const input = inputRef.current;
    if (!input) return;
    input.focus();
    input.setSelectionRange(caret, caret);
  }, [prompt]);

  useEffect(() => {
    if (focusSignal === 0) return;
    chooseTask();
    requestGeneration.current += 1;
    sending.current = false;
    setSubmitting(false);
    replacePrompt('');
    setCourseRefs([]);
    inlineMentions.reset();
    setMentionOpen(false);
    setMentionDismissed(null);
    // Both dismissal memories go with the draft they named.
    setSlashDismissed(null);
    materials.clear();
    const cancelFocus = focusWhenShown();
    return cancelFocus;
    // `materials.clear` is intentionally event-like; depending on its fresh
    // object identity would rerun this reset after every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusSignal]);

  const seedKey = promptSeed?.key;
  useEffect(() => {
    // A seed is an event: taken once per key for the page's lifetime, so a
    // remount of this composer or a second effect run never repeats it.
    if (!promptSeed || !takePromptSeed(promptSeed.key)) return;
    chooseTask();
    onPromptSeedConsumed?.(promptSeed.key);
    pendingCaret.current = promptSeed.text.length;
    replacePrompt(promptSeed.text);
    setMentionDismissed(null);
    setSlashDismissed(null);
    if (promptSeed.send) void submit(promptSeed.text);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [seedKey]);

  // After the reset above: arriving from the knowledge base remounts this
  // composer with a non-zero `focusSignal`, and that reset runs in the same
  // commit -- declared first, it clears before the material is staged.
  // While the material handed over is waiting for the gate, a send would
  // leave without it: the button and Enter (via `submit`) both wait.
  const awaitingMaterial = useMaterialSeed({
    seed: materialSeed,
    targeted: materialSeed?.target.kind === 'home',
    materials,
    onConsumed: onMaterialSeedConsumed,
  });

  // A message needs words of its own, not only mentions; what is sent is the
  // draft with each mention written out in full (the references go as before).
  const hasWords = !!stripMentions(prompt, inlineMentions.mentions);
  /**
   * Everything but the attachments allows a send. Then a failed upload, or one
   * still on its way, holds it -- the same rule as the conversation composer:
   * the send button explains why it is unavailable.
   * A file still being parsed or transcribed does not hold it.
   */
  const readyButAttachments =
    hasWords && !submitting && !speechActive && !awaitingMaterial && openMenu === null;
  const attachmentBlockReason = materials.sendBlock
    ? blockSentence(materials.sendBlock, t)
    : undefined;
  const canSend = readyButAttachments && !attachmentBlockReason;

  async function submit(seededText?: string) {
    const text = seededText ?? expandMentions(prompt, inlineMentions.mentions);
    const ready = seededText ? !!seededText.trim() : hasWords;
    // `submitting` is render state: two calls before the next render would both
    // read false. The ref is what actually admits one create at a time.
    if (
      !ready ||
      sending.current ||
      submitting ||
      (!seededText && speechActive) ||
      awaitingMaterial
    ) {
      return;
    }
    if (materials.sendBlock) return;
    sending.current = true;
    setMentionOpen(false);
    setSubmitting(true);
    const generation = ++requestGeneration.current;
    try {
      const session = await createWorkbenchSession({
        prompt: text,
        ...(teacherHome && task && !seededText && task.skill ? { skill: task.skill } : {}),
        ...(materials.materials.length ? { materials: materials.materials } : {}),
        ...(courseRefs.length ? { courseRefs } : {}),
      });
      // A create that was overtaken (the composer was reset meanwhile) or whose
      // composer left still made a conversation: hand it to the host, which
      // lists it, rather than dropping it unseen.
      if (requestGeneration.current !== generation || left.current) {
        onSessionCreatedAfterLeaving?.(session.id);
        return;
      }
      if (session.courseRefsAccepted === false) {
        toast.warning(t('workspace.courseMention.notAccepted'));
      }
      onSessionCreated(session.id);
    } catch (error) {
      if (requestGeneration.current !== generation || left.current) return;
      sending.current = false;
      toast.error(error instanceof Error ? error.message : t('workbench.launch.createFailed'));
      setSubmitting(false);
    }
  }

  return (
    <div
      data-testid="pro-launch-panel"
      className={cn(
        'flex w-full flex-col text-left',
        // The workspace face centres the composer and lets the feed under it
        // be wider; the classic face is a plain stack.
        variant === 'workspace' ? 'items-center gap-0' : 'gap-3',
      )}
    >
      {/* ── The composer. It is the card: one border on this whole surface. ──
          Chrome mirrors the classic face's card so the two sides read as one
          object; the violet seam is the only Pro tell. */}
      <div
        className={cn(
          'relative',
          variant === 'workspace'
            ? // `ws-composer` (components/workbench/workspace-shell.css, loaded
              // by WorkspaceShell) carries the whole treatment: the classic
              // face's chrome — rounded-2xl, hairline border, translucent
              // surface over a blur — with a layered shadow and a focused
              // state that draws a violet thread and lifts the card 1px.
              'ws-composer wsc-composer-wrap'
            : [
                'rounded-2xl border backdrop-blur-xl transition-colors',
                'bg-white/80 shadow-xl shadow-sky-500/[0.07] dark:bg-slate-900/80',
                'border-sky-300/60 focus-within:border-cyan-500/70 dark:border-cyan-400/25',
              ],
        )}
        data-attach-dragging={drop.dragging ? 'true' : undefined}
        data-attach-variant="home"
        {...drop.handlers}
      >
        {drop.dragging ? <ComposerDropLabel /> : null}
        {openMenu === 'skill' && slash !== null ? (
          <SkillSlashMenu
            key={slash}
            filter={slash}
            title={t('workspace.composer.skillMenuTitle')}
            onPick={loadSkill}
            onDismiss={closeSkillMenu}
          />
        ) : null}
        {mentionMenuOpen ? (
          // The same picker the conversation composer opens, on the same one
          // entry point (the `@` keystroke).
          <CourseMentionMenu
            id={mentionMenuId}
            search={mentionOpen ? { query: pickerQuery, onChange: setPickerQuery } : undefined}
            candidates={mentionCandidates}
            onClose={closeMention}
            onPick={(candidate) => {
              const ref = makeCourseRef(candidate.stageId, candidate.title);
              if (!ref) return finishMentionPick();
              setCourseRefs((current) => addCourseRef(current, ref));
              finishMentionPick({ kind: 'course', id: ref.stageId, name: ref.title });
            }}
            // A knowledge-base pick stages one more pill, attached when the
            // conversation starts -- the same rule as the conversation composer.
            materials={materialMentions}
            onPickMaterial={(candidate) => {
              const staged = stagedMaterialOf(candidate);
              const outcome = materials.addExisting(staged);
              pickedMaterials.current.set(staged.materialId, staged);
              finishMentionPick(
                outcome === 'staged' || outcome === 'already'
                  ? { kind: 'material', id: staged.materialId, name: staged.name }
                  : undefined,
              );
            }}
          />
        ) : null}
        <ComposerAttachments
          variant="home"
          materials={materials}
          hidden={mentionedMaterial}
          dropping={drop.fileCount}
          onFocusInput={() => inputRef.current?.focus()}
        />
        <ComposerInput
          inputRef={inputRef}
          testId={PROMPT_TEST_ID}
          value={prompt}
          readOnly={submitting}
          onCaretChange={reportCaret}
          mentions={inlineMentions.mentions}
          onMentionRestored={inlineMentions.revive}
          onValueChange={(text) => {
            setPrompt(text);
            inlineMentions.afterEdit(text);
          }}
          onPaste={(event) => {
            if (submitting || !materials.enabled || !event.clipboardData) return;
            const files = composerFilesFromClipboard(event.clipboardData);
            if (files.length === 0) return;
            event.preventDefault();
            materials.addFiles(files);
          }}
          onKeyDown={(e) => {
            if (submitting) return;
            if (openMenu === 'skill') return; // a slash query is menu navigation, not a submit
            if (mentionMenuOpen) return; // …and so does the `@` course menu
            if (!shouldSendComposerKey(composerKeyEventOf(e))) return;
            e.preventDefault();
            submit();
          }}
          rows={2}
          ariaKeyShortcuts={COMPOSER_SEND_ARIA_KEYSHORTCUTS}
          placeholder={
            teacherHome
              ? (task?.hint ?? '今天想让我帮你做什么？')
              : t('workspace.composer.launchPlaceholder')
          }
          className={cn(
            'max-h-[260px] w-full text-[14px] leading-relaxed',
            // The workspace composer is the page's centrepiece, so it gets the
            // room to look like one; the classic face stays as it was.
            variant === 'workspace'
              ? cn('px-5 pb-2', hasComposerExtras ? 'pt-2' : 'pt-[18px]')
              : cn('px-4 pb-4', hasComposerExtras ? 'pt-2' : 'pt-4'),
          )}
        />

        <div
          className={cn(
            'flex flex-wrap items-center gap-1',
            variant === 'workspace' ? 'px-4 pb-3.5' : 'px-3 pb-3',
          )}
        >
          {/* Three glyphs: a file, a classroom, a skill (ZCode-shaped — the
              skill pick lands in the box as `/handle` text). */}
          <AttachButton
            testId="pro-launch-attach"
            disabled={submitting}
            label={t('workspace.composer.attach')}
            onFiles={materials.addFiles}
          />
          {/* Shown exactly when the menu can open: classrooms to name, or the
              knowledge base to pick from. */}
          {courseOptions.length > 0 || materials.enabled ? (
            <AtSignButton
              testId="pro-launch-mention-button"
              disabled={submitting}
              label={t(
                materials.enabled
                  ? 'workspace.composer.mentionCourseOrMaterial'
                  : 'workspace.composer.mentionCourse',
              )}
              onClick={openMention}
            />
          ) : null}
          <SkillButton
            testId="pro-launch-skill"
            disabled={submitting}
            label={t('workspace.composer.loadSkill')}
            onClick={openSkillMenu}
          />
          {teacherHome && task && (
            <button
              type="button"
              className="launch-chip"
              aria-label={'取消' + task.label}
              disabled={submitting}
              onClick={() => {
                chooseTask();
                inputRef.current?.focus();
              }}
            >
              <task.icon size={15} />
              {task.label}
              <X size={14} />
            </button>
          )}
          <div className="flex-1" />
          <VoiceButton
            key={focusSignal}
            testId="pro-launch-voice-button"
            disabled={submitting}
            onActiveChange={setSpeechActive}
            onTranscription={handleTranscription}
          />
          <ProLaunchSend
            canSend={canSend}
            heldReason={readyButAttachments ? attachmentBlockReason : undefined}
            onSubmit={() => void submit()}
          />
        </div>
      </div>
      {teacherHome && (
        <div className="wsc-feed">
          <div className="wsc-chips-row">
            <div className="wsc-chips" ref={chipsRef} role="group" aria-label="常用功能">
              <button
                type="button"
                className="wsc-chip"
                aria-pressed={!task}
                disabled={submitting}
                onClick={() => {
                  chooseTask();
                  inputRef.current?.focus();
                }}
              >
                <Sparkles size={14} aria-hidden="true" />
                推荐
              </button>
              {primaryTasks.map((item) => (
                <button
                  type="button"
                  key={item.label}
                  className="wsc-chip"
                  title={item.description}
                  aria-pressed={task === item}
                  data-suggested={
                    (hint === 'lesson' && item.skill === 'lesson-coach') ||
                    (hint === 'study' && item.skill === 'exam-authoring') ||
                    undefined
                  }
                  disabled={submitting}
                  onClick={() => {
                    chooseTask(item);
                    inputRef.current?.focus();
                  }}
                >
                  <item.icon size={14} aria-hidden="true" />
                  {item.label}
                </button>
              ))}
              {task && !primaryTasks.includes(task) ? (
                <button
                  type="button"
                  className="wsc-chip"
                  aria-pressed
                  aria-label={`取消${task.label}`}
                  onClick={() => chooseTask()}
                >
                  <task.icon size={14} aria-hidden="true" />
                  {task.label}
                  <X size={13} aria-hidden="true" />
                </button>
              ) : null}
              <button
                type="button"
                className="wsc-chip"
                aria-expanded={more}
                onClick={() => setMore(!more)}
              >
                <Ellipsis size={14} aria-hidden="true" />
                {more ? '收起' : '更多'}
              </button>
            </div>
            {chipsScroll.left ? (
              <button
                type="button"
                className="wsc-chips-arrow"
                aria-label="向左滚动"
                onClick={() => scrollChips(-1)}
              >
                <ChevronLeft />
              </button>
            ) : null}
            {chipsScroll.right ? (
              <button
                type="button"
                className="wsc-chips-arrow"
                aria-label="向右滚动"
                onClick={() => scrollChips(1)}
              >
                <ChevronRight />
              </button>
            ) : null}
          </div>

          {more ? (
            <div
              className="wsc-more-panel"
              data-testid="pro-launch-more"
              role="group"
              aria-label="更多场景"
            >
              {moreGroups.map((group) => (
                <div key={group.title}>
                  <div className="wsc-more-group-title">{group.title}</div>
                  {group.items.map((item) => (
                    <button
                      type="button"
                      key={item.label}
                      className="wsc-more-item"
                      disabled={submitting}
                      onClick={() => {
                        chooseTask(item);
                        inputRef.current?.focus();
                      }}
                    >
                      <item.icon size={15} aria-hidden="true" />
                      <span>
                        <strong>{item.label}</strong>
                        <small>{item.description}</small>
                      </span>
                    </button>
                  ))}
                </div>
              ))}
            </div>
          ) : null}

          <div className="wsc-gallery" data-testid="pro-launch-examples">
            {feedCards.map((card) => (
              <LaunchCardView
                key={card.kind === 'sample' ? card.sample.id : card.prompt}
                card={card}
                disabled={submitting}
                onPick={(prompt) => {
                  replacePrompt(prompt);
                  inputRef.current?.focus();
                }}
              />
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

function ProLaunchSend({
  canSend,
  heldReason,
  onSubmit,
}: {
  canSend: boolean;
  heldReason?: string;
  onSubmit: () => void;
}) {
  const { t } = useI18n();

  return (
    <button
      type="button"
      data-testid="pro-launch-start"
      aria-label={
        heldReason
          ? `${t('workspace.composer.launchSend')}. ${heldReason}`
          : t('workspace.composer.launchSend')
      }
      title={heldReason}
      onClick={onSubmit}
      // No outside-press exemption here, unlike the chat composer's send:
      // `canSend` includes `openMenu === null`, so this button is DISABLED
      // while a menu is open (and disabled controls take no pointer events)
      // — the refusal is structural, and an unreachable exemption attribute
      // would only suggest a mechanism that is not the one working.
      disabled={!canSend && !heldReason}
      aria-disabled={heldReason ? true : undefined}
      className={cn(
        'inline-flex size-8 items-center justify-center rounded-lg transition-all duration-200',
        canSend
          ? 'bg-sky-700 text-white shadow-sm shadow-sky-700/25 hover:opacity-90'
          : 'bg-muted text-muted-foreground/40',
      )}
    >
      <ArrowUp className="size-[17px]" />
    </button>
  );
}
