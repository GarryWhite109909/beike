'use client';

import Link from 'next/link';
import './educator-home.css';
import {
  ArrowUpRight,
  BookOpenCheck,
  BrainCircuit,
  ClipboardCheck,
  FileQuestion,
  LibraryBig,
  Moon,
  Search,
  Sparkles,
  Sun,
  UsersRound,
} from 'lucide-react';
import { useTheme } from '@/lib/hooks/use-theme';

const actions = [
  {
    title: '生成一份教案',
    description: '从教材、教学目标或一段想法开始，生成可直接修改的课堂方案。',
    icon: BookOpenCheck,
    href: '/workbench/new?prompt=为我设计一份高校课堂教案，包含学情分析、目标、重难点、教学流程和课后作业。&skill=university-lesson-plan',
    tone: 'blue',
  },
  {
    title: '拆解名师授课',
    description: '上传录课或公开课资料，提取开场、提问、案例和板书节奏。',
    icon: BrainCircuit,
    href: '/workbench/new?prompt=分析这份授课资料的讲解结构、提问方式、案例组织和课堂节奏，并给出可迁移做法。&skill=teacher-style-distillation',
    tone: 'teal',
  },
  {
    title: '整理教学资料',
    description: '把教材、讲义、论文和课件变成可检索、可引用的课程知识库。',
    icon: LibraryBig,
    href: '/workspace',
    tone: 'gold',
  },
  {
    title: '辅导一道题',
    description: '提供分步讲解、易错点和适合不同基础学生的追问。',
    icon: FileQuestion,
    href: '/workbench/new?prompt=请用教师视角辅导我解决这道题，先判断学生卡在哪一步，再分层给提示和完整解法。&skill=learning-diagnosis',
    tone: 'slate',
  },
];

const pipeline = [
  ['01', '录入试卷', '上传校本卷或导入已有成绩'],
  ['02', '质量检查', '题目结构、答案与解析人工确认'],
  ['03', '学情诊断', '按知识点、错因和层级看班级差异'],
  ['04', '精准练习', '基于掌握度生成分层训练建议'],
];

export function EducatorHome({ workbenchEnabled }: { workbenchEnabled: boolean }) {
  const { resolvedTheme, setTheme } = useTheme();
  const dark = resolvedTheme === 'dark';

  return (
    <main className="educator-home">
      <header className="educator-header">
        <Link href="/" className="educator-brand" aria-label="知序教研首页">
          <img src="/zhixu-mark.svg" alt="" className="educator-mark" />
          <span>知序教研</span>
        </Link>
        <nav className="educator-nav" aria-label="主要导航">
          <a href="#capabilities">教师能力</a>
          <a href="#workflow">教学闭环</a>
          <Link href={workbenchEnabled ? '/workspace' : '/classic'}>进入工作台</Link>
        </nav>
        <div className="educator-actions">
          <button
            type="button"
            className="icon-button"
            onClick={() => setTheme(dark ? 'light' : 'dark')}
            aria-label={dark ? '切换浅色模式' : '切换深色模式'}
            title={dark ? '浅色模式' : '深色模式'}
          >
            {dark ? <Sun size={17} /> : <Moon size={17} />}
          </button>
          <Link className="header-cta" href={workbenchEnabled ? '/workspace' : '/classic'}>
            开始备课 <ArrowUpRight size={15} />
          </Link>
        </div>
      </header>

      <section className="educator-hero">
        <div className="hero-copy">
          <div className="eyebrow">
            <span className="eyebrow-dot" /> 高校教师 AI 工作台
          </div>
          <h1>
            把每一次备课，
            <br />
            <em>变成可复用的教学资产。</em>
          </h1>
          <p>
            知序教研把教材、课件、课堂互动与学情反馈串在一起，帮助教师讲得更清楚，也让学生更愿意参与。
          </p>
          <div className="hero-buttons">
            <Link className="primary-cta" href={workbenchEnabled ? '/workspace' : '/classic'}>
              <Sparkles size={17} /> 开始一次备课
            </Link>
            <a className="secondary-cta" href="#capabilities">
              查看能力地图 <ArrowUpRight size={15} />
            </a>
          </div>
          <div className="hero-meta">
            <span className="status-dot" /> 教学工作台 <span className="meta-divider" />{' '}
            可按学校要求私有化部署
          </div>
        </div>
        <div className="hero-panel" aria-label="教学驾驶舱预览">
          <div className="panel-topline">
            <span>教学数据预览</span>
            <span className="panel-date">示例数据</span>
          </div>
          <div className="metric-grid">
            <div className="metric">
              <span>课程资产</span>
              <strong>24</strong>
              <small>+6 本周新增</small>
            </div>
            <div className="metric">
              <span>待复盘课堂</span>
              <strong>03</strong>
              <small className="warning">需要教师确认</small>
            </div>
            <div className="metric">
              <span>班级参与度</span>
              <strong>
                82<span>%</span>
              </strong>
              <small className="positive">较上次 +8%</small>
            </div>
          </div>
          <div className="insight-card">
            <div className="insight-icon">
              <UsersRound size={17} />
            </div>
            <div>
              <b>高等数学 · 2 班</b>
              <p>函数极值与导数应用有 11 位学生需要补强</p>
            </div>
            <ArrowUpRight size={16} />
          </div>
          <div className="mini-chart">
            <div className="chart-label">
              <span>知识点掌握度</span>
              <span>示意图</span>
            </div>
            <div className="bars">
              <i style={{ height: '46%' }} />
              <i style={{ height: '62%' }} />
              <i style={{ height: '57%' }} />
              <i className="current" style={{ height: '78%' }} />
              <i style={{ height: '70%' }} />
              <i style={{ height: '88%' }} />
            </div>
          </div>
        </div>
      </section>

      <section id="capabilities" className="capability-section">
        <div className="section-heading">
          <div>
            <span className="section-kicker">为教师设计的工作流</span>
            <h2>从一个问题，走到一堂好课。</h2>
          </div>
          <span className="section-note">所有产出都可编辑、可追溯、可继续对话</span>
        </div>
        <div className="action-grid">
          {actions.map((action) => {
            const Icon = action.icon;
            return (
              <Link
                key={action.title}
                href={workbenchEnabled ? action.href : '/classic'}
                className={`action-card ${action.tone}`}
              >
                <div className="action-icon">
                  <Icon size={20} />
                </div>
                <div className="action-arrow">
                  <ArrowUpRight size={17} />
                </div>
                <h3>{action.title}</h3>
                <p>{action.description}</p>
                <span className="action-link">立即使用</span>
              </Link>
            );
          })}
        </div>
      </section>

      <section id="workflow" className="workflow-section">
        <div className="section-heading">
          <div>
            <span className="section-kicker">考试前后都能用</span>
            <h2>先把数据留在教师手里，再谈 AI。</h2>
          </div>
          <span className="section-note">题目生成只作为辅助，关键判断保留教师审核</span>
        </div>
        <div className="pipeline">
          {pipeline.map(([number, title, description], index) => (
            <div className="pipeline-step" key={number}>
              <span className="pipeline-number">{number}</span>
              <div>
                <b>{title}</b>
                <p>{description}</p>
              </div>
              {index < pipeline.length - 1 ? <span className="pipeline-line" /> : null}
            </div>
          ))}
        </div>
        <div className="workflow-footnote">
          <ClipboardCheck size={17} />
          <span>
            建议从教师上传的校本卷与授权题库开始。系统会保留来源、答案、解析和人工确认记录，再生成分层练习。
          </span>
        </div>
      </section>

      <footer className="educator-footer">
        <span>知序教研 · 教师的智能备课伙伴</span>
        <span>
          <Search size={14} /> 面向高校教学场景持续建设
        </span>
      </footer>
    </main>
  );
}
