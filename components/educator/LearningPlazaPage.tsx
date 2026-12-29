'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  BookOpen,
  Clapperboard,
  ExternalLink,
  FileText,
  FlaskConical,
  GitBranch,
  Layers3,
  Search,
  Sparkles,
  Upload,
} from 'lucide-react';

type Resource = {
  id: string;
  kind: 'ppt' | 'lesson' | 'practice' | 'interactive' | 'lab' | 'video';
  title: string;
  summary: string;
  audience: string;
  source: string;
  href: string;
  tags: string[];
  image: string;
  stages: string[];
  subjects: string[];
  uses: string[];
  properties: string[];
};

type FacetName = 'stage' | 'subject' | 'kind' | 'use' | 'nature';
type SelectedFacets = Record<FacetName, string[]>;

const facetGroups: { id: FacetName; label: string; options: string[] }[] = [
  { id: 'stage', label: '学段', options: ['小学', '初中', '高中'] },
  {
    id: 'subject',
    label: '学科',
    options: ['语文', '数学', '英语', '物理', '化学', '生物', '地理', '跨学科'],
  },
  {
    id: 'kind',
    label: '资源类型',
    options: ['ppt', 'lesson', 'practice', 'interactive', 'lab', 'video'],
  },
  {
    id: 'use',
    label: '教学用途',
    options: [
      '备课',
      '资料检索',
      '课件制作',
      '讲题',
      '课堂互动',
      '实验演示',
      '科普视频',
      '学情分析',
      '分层练习',
      '课前测验',
      '课堂导入',
    ],
  },
  {
    id: 'nature',
    label: '资源性质',
    options: ['开源', '可编辑', '可互动', '可下载', '可离线部署', '可录制', '支持分层学习'],
  },
];
const kindLabels: Record<Resource['kind'], string> = {
  ppt: 'PPT 课件',
  lesson: '教案与教材',
  practice: '习题与练习',
  interactive: '互动教学',
  lab: '实验与建模',
  video: '科普短片',
};
export const learningPlazaResources: Resource[] = [
  {
    id: 'lazymind',
    kind: 'ppt',
    title: '可编辑课件工作流',
    summary: '从资料、提纲到逐页修改和可编辑 PPTX 导出。适合把课程内容继续交给 Agent 改写。',
    audience: '教师 · 初高中',
    source: 'LazyMind · Apache-2.0',
    href: 'https://github.com/LazyAGI/LazyMind',
    tags: ['PPTX', '逐页编辑', '开源'],
    image: '/learning-plaza/ppt.svg',
    stages: ['初中', '高中'],
    subjects: ['语文', '数学', '英语', '物理', '化学', '生物', '地理', '跨学科'],
    uses: ['备课', '课件制作'],
    properties: ['开源', '可编辑', '可下载'],
  },
  {
    id: 'h5p',
    kind: 'interactive',
    title: '互动题与课堂活动',
    summary: '把选择、拖拽、视频提问和即时反馈变成可复用的课堂活动。',
    audience: '教师 · 学生',
    source: 'H5P · 开源生态',
    href: 'https://h5p.org',
    tags: ['互动', '测验', '反馈'],
    image: '/learning-plaza/activities.svg',
    stages: ['小学', '初中', '高中'],
    subjects: ['语文', '数学', '英语', '物理', '化学', '生物', '地理', '跨学科'],
    uses: ['课堂互动', '课前测验', '实验演示'],
    properties: ['开源', '可互动'],
  },
  {
    id: 'kolibri',
    kind: 'lesson',
    title: '离线课程与校本资源',
    summary: '适合网络条件不稳定的学校，把公开课程、视频和练习带到校内服务器。',
    audience: '学校 · 教研组',
    source: 'Kolibri · MIT',
    href: 'https://github.com/learningequality/kolibri',
    tags: ['校内部署', '离线', '课程库'],
    image: '/learning-plaza/learning-library.svg',
    stages: ['小学', '初中', '高中'],
    subjects: ['语文', '数学', '英语', '物理', '化学', '生物', '地理', '跨学科'],
    uses: ['备课', '资料检索'],
    properties: ['开源', '可离线部署'],
  },
  {
    id: 'jsxgraph',
    kind: 'interactive',
    title: '数学图形与函数实验',
    summary: '用可拖动的图形和参数，把函数、几何和统计中的变化做成可探索的页面。',
    audience: '数学教师 · 初高中',
    source: 'JSXGraph · MIT',
    href: 'https://github.com/jsxgraph/jsxgraph',
    tags: ['数学', '图形', '探索'],
    image: '/learning-plaza/graph.svg',
    stages: ['初中', '高中'],
    subjects: ['数学'],
    uses: ['实验演示', '课堂互动', '备课'],
    properties: ['开源', '可互动', '可下载'],
  },
  {
    id: 'openstax',
    kind: 'lesson',
    title: '开放教材改编',
    summary: '从开放教材抽取概念、例题和练习，再按本校进度生成讲义和分层题单。',
    audience: '教研组 · 教师',
    source: 'OpenStax · CC BY',
    href: 'https://openstax.org',
    tags: ['教材', '引用', '改编'],
    image: '/learning-plaza/open-textbook.svg',
    stages: ['初中', '高中'],
    subjects: ['数学', '物理', '化学', '生物', '地理'],
    uses: ['资料检索', '备课', '讲题'],
    properties: ['开源', '可下载'],
  },
  {
    id: 'zhixu-diagnosis',
    kind: 'practice',
    title: '因材施教诊断模板',
    summary: '只有选填答案、手写过程或成绩表时，先补证据，再定位首个错误，最后生成复测题。',
    audience: '班主任 · 任课教师',
    source: '知序教研模板',
    href: '#use-template',
    tags: ['错因', '分层', '复测'],
    image: '/learning-plaza/diagnosis.svg',
    stages: ['初中', '高中'],
    subjects: ['语文', '数学', '英语', '物理', '化学', '生物', '地理'],
    uses: ['学情分析', '讲题', '分层练习'],
    properties: ['可编辑', '支持分层学习'],
  },
  {
    id: 'experiment-studio',
    kind: 'lab',
    title: '交互实验工厂',
    summary: '调节单摆、打点计时器和一次函数的参数，固定对照组，导出实验报告与离线课件。',
    audience: '初高中 · 数学与物理',
    source: '知序 · 交互实验工厂',
    href: '/learning-plaza/experiment-studio.html',
    tags: ['参数对照', '采样记录', '离线实验'],
    image: '/learning-plaza/graph.svg',
    stages: ['初中', '高中'],
    subjects: ['数学', '物理'],
    uses: ['课堂互动', '实验演示', '备课'],
    properties: ['可互动', '可下载', '可离线部署'],
  },
  {
    id: 'ticker-timer',
    kind: 'lab',
    title: '打点计时器 · 3D 拆解与原理',
    summary:
      '18 个零件可点击拆解、双击放大；通电、磁化、振动、打点四步原理联动；纸带打点记录与 1/40×–1/10× 慢放，单文件离线可用。',
    audience: '高一物理 · 实验课',
    source: '知序 · 三维课堂',
    href: '/learning-plaza/ticker-timer-3d.html',
    tags: ['Three.js', '可拆解', '离线单文件'],
    image: '/learning-plaza/ticker-timer.svg',
    stages: ['高中'],
    subjects: ['物理'],
    uses: ['实验演示', '科普视频', '课堂互动'],
    properties: ['可互动', '可离线部署'],
  },
  {
    id: 'science-video',
    kind: 'video',
    title: 'AI 科普短片工作流',
    summary: '从学习目标生成脚本和分镜，再用已配置的视频模型制作短片；也可先导出脚本供课堂录制。',
    audience: '初高中 · 理科与综合实践',
    source: '知序教研 · 视频模型可用时生成',
    href: '/workspace',
    tags: ['分镜', '旁白', '课堂短片'],
    image: '/learning-plaza/science-video.svg',
    stages: ['初中', '高中'],
    subjects: ['物理', '化学', '生物', '地理', '跨学科'],
    uses: ['科普视频', '实验演示', '课堂导入'],
    properties: ['可编辑'],
  },
];
const resources = learningPlazaResources;
const icons = {
  ppt: Layers3,
  lesson: BookOpen,
  practice: FileText,
  interactive: Sparkles,
  lab: FlaskConical,
  video: Clapperboard,
};

function ResourceCover({ item, Icon }: { item: Resource; Icon: typeof Layers3 }) {
  const [failed, setFailed] = useState(false);
  return (
    <div className={`plaza-cover ${item.kind}`} aria-label={item.title}>
      {failed ? (
        <div className="plaza-cover-fallback">
          <Icon size={34} strokeWidth={1.4} />
          <span>{item.tags.slice(0, 2).join(' · ')}</span>
        </div>
      ) : (
        <img src={item.image} alt="" loading="lazy" onError={() => setFailed(true)} />
      )}
      <span className="plaza-cover-mark">
        {item.kind === 'lab' ? '交互实验' : item.kind === 'video' ? '科普短片' : '教研资源'}
      </span>
    </div>
  );
}

export function LearningPlazaPage({
  onLeave,
  onStart,
}: {
  onLeave: () => void;
  onStart: (prompt: string) => void;
}) {
  const [lab, setLab] = useState<Resource | null>(null);
  const opener = useRef<HTMLButtonElement | null>(null);
  const back = useRef<HTMLButtonElement | null>(null);
  function openLab(item: Resource, button: HTMLButtonElement) {
    opener.current = button;
    setLab(item);
  }
  useEffect(() => {
    if (lab) back.current?.focus();
    else opener.current?.focus({ preventScroll: true });
  }, [lab]);
  const [query, setQuery] = useState('');
  const [facets, setFacets] = useState<SelectedFacets>({
    stage: [],
    subject: [],
    kind: [],
    use: [],
    nature: [],
  });
  const [courses, setCourses] = useState<
    { id: string; name: string; isOwner?: boolean; isPublic?: boolean }[]
  >([]);
  const [publishing, setPublishing] = useState<string | null>(null);
  const [message, setMessage] = useState('');
  useEffect(() => {
    void fetch('/api/stages')
      .then((r) => (r.ok ? r.json() : null))
      .then((body) => setCourses(Array.isArray(body?.stages) ? body.stages : []))
      .catch(() => {});
  }, []);
  const filtered = useMemo(
    () =>
      resources.filter(
        (item) =>
          (!facets.stage.length || item.stages.some((value) => facets.stage.includes(value))) &&
          (!facets.subject.length ||
            item.subjects.some((value) => facets.subject.includes(value))) &&
          (!facets.kind.length || facets.kind.includes(item.kind)) &&
          (!facets.use.length || item.uses.some((value) => facets.use.includes(value))) &&
          (!facets.nature.length ||
            item.properties.some((value) => facets.nature.includes(value))) &&
          `${item.title}${item.summary}${item.tags.join('')}${item.audience}${item.source}${item.stages.join('')}${item.subjects.join('')}${item.uses.join('')}${item.properties.join('')}`
            .toLowerCase()
            .includes(query.toLowerCase()),
      ),
    [facets, query],
  );
  function toggleFacet(group: FacetName, value: string) {
    setFacets((current) => ({
      ...current,
      [group]: current[group].includes(value)
        ? current[group].filter((item) => item !== value)
        : [...current[group], value],
    }));
  }
  async function publish(course: { id: string; name: string }) {
    setPublishing(course.id);
    setMessage('');
    try {
      const response = await fetch(`/api/stages/${encodeURIComponent(course.id)}/publish`, {
        method: 'POST',
      });
      if (!response.ok) throw new Error('publish failed');
      setCourses((current) =>
        current.map((item) => (item.id === course.id ? { ...item, isPublic: true } : item)),
      );
      setMessage(`《${course.name}》已提交到公开广场。`);
    } catch {
      setMessage('这节课暂时无法发布，请确认已登录学校账号。');
    } finally {
      setPublishing(null);
    }
  }
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col" data-testid="learning-plaza">
      <div className="plaza-navigation">
        <button ref={back} type="button" onClick={lab ? () => setLab(null) : onLeave}>
          <ArrowLeft size={16} aria-hidden />
          {lab ? '返回广场' : '返回工作台'}
        </button>
        {lab && <span>{lab.title}</span>}
        {lab && (
          <button type="button" onClick={onLeave}>
            返回工作台
          </button>
        )}
      </div>
      {lab && (
        <iframe
          className="min-h-0 w-full flex-1 border-0"
          title={lab.title}
          src={lab.href}
          sandbox="allow-scripts allow-downloads"
          allowFullScreen
        />
      )}
      <div hidden={!!lab} className="min-h-0 flex-1 overflow-y-auto" data-testid="plaza-list">
        <div className="mx-auto w-full max-w-[1160px] px-5 pb-16 pt-3 sm:px-8">
          <header className="plaza-header">
            <div>
              <p className="plaza-eyebrow">
                <Sparkles size={15} />
                教师共创 · 开源学习广场
              </p>
              <h1>把一堂好课，分享给更多老师。</h1>
              <p>
                发现可复用的课件、教案、互动活动和诊断模板。打开后可以直接提问、改编，或带回自己的班级。
              </p>
            </div>
            <button
              type="button"
              className="plaza-primary"
              onClick={() =>
                onStart(
                  '我想把这节课发布到开源学习广场。请先检查教学目标、资料出处、学生隐私和可复用性，再给我发布前清单。',
                )
              }
            >
              <Upload size={16} />
              发布我的作品
            </button>
          </header>
          <div className="plaza-toolbar">
            <label>
              <Search size={16} />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="搜索课件、题单、互动活动…"
                aria-label="搜索广场"
              />
            </label>
            <button
              type="button"
              className="plaza-reset"
              onClick={() => {
                setQuery('');
                setFacets({ stage: [], subject: [], kind: [], use: [], nature: [] });
              }}
            >
              清空筛选
            </button>
          </div>
          <div className="plaza-facets" aria-label="组合筛选">
            {facetGroups.map((group) => (
              <fieldset key={group.id}>
                <legend>{group.label}</legend>
                <button
                  type="button"
                  className="plaza-facet-clear"
                  aria-pressed={!facets[group.id].length}
                  onClick={() => setFacets((current) => ({ ...current, [group.id]: [] }))}
                >
                  不限
                </button>
                {group.options.map((option) => {
                  const selected = facets[group.id].includes(option);
                  const label =
                    group.id === 'kind' ? kindLabels[option as Resource['kind']] : option;
                  return (
                    <button
                      type="button"
                      key={option}
                      aria-pressed={selected}
                      onClick={() => toggleFacet(group.id, option)}
                    >
                      {label}
                    </button>
                  );
                })}
              </fieldset>
            ))}
            <p aria-live="polite">找到 {filtered.length} 项资源 · 可同时选择多个筛选条件</p>
          </div>
          {message && (
            <p className="plaza-message" role="status">
              {message}
            </p>
          )}
          <section className="plaza-grid" aria-label="开源资源">
            {filtered.length ? (
              filtered.map((item) => {
                const Icon = icons[item.kind];
                return (
                  <article className="plaza-card" key={item.id}>
                    <ResourceCover item={item} Icon={Icon} />
                    <div className="plaza-card-top">
                      <span>{item.audience}</span>
                      {item.kind === 'lab' ? (
                        <button
                          type="button"
                          aria-label={`打开 ${item.source}`}
                          onClick={(event) => openLab(item, event.currentTarget)}
                        >
                          <ExternalLink size={15} />
                        </button>
                      ) : (
                        <a
                          href={item.href}
                          target={item.href.startsWith('http') ? '_blank' : undefined}
                          rel={item.href.startsWith('http') ? 'noreferrer' : undefined}
                          aria-label={`打开 ${item.source}`}
                        >
                          <ExternalLink size={15} />
                        </a>
                      )}
                    </div>
                    <h2>{item.title}</h2>
                    <p>{item.summary}</p>
                    <div className="plaza-tags">
                      {item.tags.map((tag) => (
                        <span key={tag}>{tag}</span>
                      ))}
                    </div>
                    <footer>
                      <span>{item.source}</span>
                      {item.kind === 'lab' ? (
                        <button
                          type="button"
                          onClick={(event) => openLab(item, event.currentTarget)}
                          className="plaza-lab-link"
                        >
                          进入实验 <FlaskConical size={14} />
                        </button>
                      ) : item.id === 'science-video' ? (
                        <button
                          type="button"
                          onClick={() =>
                            onStart(
                              '制作一条面向初高中学生的科普短片。先说明学习目标、时长、旁白和分镜；若视频生成能力可用，再生成与科学原理一致的画面，并附来源与教师核对点。',
                            )
                          }
                        >
                          开始制作 <Clapperboard size={14} />
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() =>
                            item.id === 'zhixu-diagnosis'
                              ? onStart(
                                  '请用因材施教模板帮助我分析这份学生作答，并先告诉我需要补哪些证据。',
                                )
                              : onStart(
                                  `请参考开源资源《${item.title}》，为我的初高中课堂设计一份可编辑的教学方案，并标明哪些内容来自原资源，哪些内容是你新编的。`,
                                )
                          }
                        >
                          带入备课 <GitBranch size={14} />
                        </button>
                      )}
                    </footer>
                  </article>
                );
              })
            ) : (
              <p className="plaza-empty">没有找到匹配资源。试试减少筛选条件，或清空后重新搜索。</p>
            )}
          </section>
          <section className="plaza-publish">
            <div>
              <h2>我的公开课程</h2>
              <p>
                把已完成的课程交给同校或社区教师复用。发布前请移除学生姓名、照片和成绩等个人信息。
              </p>
            </div>
            {courses
              .filter((course) => course.isOwner !== false)
              .slice(0, 8)
              .map((course) => (
                <div className="plaza-course" key={course.id}>
                  <span>{course.name}</span>
                  {course.isPublic ? (
                    <b>已公开</b>
                  ) : (
                    <button
                      type="button"
                      disabled={publishing === course.id}
                      onClick={() => publish(course)}
                    >
                      {publishing === course.id ? '发布中…' : '发布到广场'}
                    </button>
                  )}
                </div>
              ))}
          </section>
        </div>
      </div>
    </div>
  );
}
