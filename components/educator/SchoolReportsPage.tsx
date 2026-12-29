'use client';

import { useEffect, useMemo, useState } from 'react';
import { ArrowUpRight, BarChart3, ShieldCheck } from 'lucide-react';
import type { SchoolReport } from '@/lib/server/school-reports';

export function SchoolReportsPage({ onLeave }: { onLeave?: () => void }) {
  const [reports, setReports] = useState<SchoolReport[]>([]);
  const [active, setActive] = useState(0);
  const [grade, setGrade] = useState('');
  const [subject, setSubject] = useState('');
  const [room, setRoom] = useState('');
  const [error, setError] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    const params = new URLSearchParams();
    if (grade) params.set('grade', grade);
    if (subject) params.set('subject', subject);
    if (room) params.set('room', room);
    setError('');
    void fetch(`/api/school-reports${params.size ? `?${params}` : ''}`, {
      signal: controller.signal,
    })
      .then(async (r) => {
        const body = await r.json();
        if (!r.ok) throw new Error(body.error || '报表加载失败');
        return body;
      })
      .then((body) => setReports(body.reports ?? []))
      .catch((e) => {
        if (controller.signal.aborted) return;
        setError(e instanceof Error ? e.message : '报表加载失败');
      });
    return () => controller.abort();
  }, [grade, subject, room]);
  const report = reports[active];
  const filterOptions = useMemo(() => {
    const filters = report?.filters;
    return {
      grades: filters?.grades ?? [],
      subjects: filters?.subjects ?? [],
      rooms: filters?.rooms ?? [],
    };
  }, [report]);
  return (
    <main className="ws-canvas min-w-0 flex-1 overflow-y-auto" data-testid="school-reports">
      <div className="mx-auto w-full max-w-[1120px] px-5 pb-16 pt-8 sm:px-8">
        <header className="plaza-header">
          <div>
            <p className="plaza-eyebrow">
              <BarChart3 size={15} />
              校本数据 · 分层可见
            </p>
            <h1>让每个角色，都看到该负责的数据。</h1>
            <p>
              校长看趋势和资源，年级主任看班级差异，班主任看学生的知识点和下一步任务。成绩数据由学校账号和服务端权限控制。
            </p>
          </div>
          <span className="report-scope">
            <ShieldCheck size={16} />
            仅显示当前账号被授权的范围
          </span>
        </header>
        {error ? (
          <div className="plaza-empty">{error}</div>
        ) : report ? (
          <>
            <div className="report-tabs">
              {reports.map((item, index) => (
                <button
                  key={`${item.role}-${index}`}
                  type="button"
                  aria-pressed={active === index}
                  onClick={() => setActive(index)}
                >
                  {item.role === 'principal'
                    ? '校长视图'
                    : item.role === 'director'
                      ? '年级主任视图'
                      : '班主任视图'}
                  <small>{item.area}</small>
                </button>
              ))}
            </div>
            <div className="report-filters" aria-label="报表筛选">
              <label>年级<select value={grade} onChange={(event) => setGrade(event.target.value)}><option value="">全部年级</option>{filterOptions.grades.map(value => <option key={value} value={value}>{value}</option>)}</select></label>
              <label>学科<select value={subject} onChange={(event) => setSubject(event.target.value)}><option value="">全部学科</option>{filterOptions.subjects.map(value => <option key={value} value={value}>{value}</option>)}</select></label>
              <label>班级<select value={room} onChange={(event) => setRoom(event.target.value)}><option value="">全部班级</option>{filterOptions.rooms.map(value => <option key={value} value={value}>{value}</option>)}</select></label>
              <button type="button" onClick={() => { setGrade(''); setSubject(''); setRoom(''); }}>清空筛选</button>
            </div>
            <section className="report-grid">
              {report.exams.map((exam) => (
                <article className="report-card" key={`${exam.exam}-${exam.subject}`}>
                  <header>
                    <div>
                      <span>{exam.exam}</span>
                      <h2>{exam.subject}</h2>
                    </div>
                    <strong>
                      {exam.average === null ? '—' : `${exam.average.toFixed(1)}%`}
                      <small>参考平均</small>
                    </strong>
                  </header>
                  <div className="report-metrics">
                    <span>
                      <b>{exam.present}</b>有效作答
                    </span>
                    <span>
                      <b>{exam.absent}</b>缺考
                    </span>
                    <span>
                      <b>{exam.below}</b>低于 60%
                    </span>
                  </div>
                  <div className="report-bars">
                    {exam.groups.slice(0, 12).map((group) => (
                      <div key={group.name}>
                        <label>
                          <span>{group.name}</span>
                          <b>{group.average === null ? '—' : `${group.average.toFixed(0)}%`}</b>
                        </label>
                        <i
                          style={{ width: `${Math.max(2, Math.min(100, group.average ?? 0))}%` }}
                        />
                      </div>
                    ))}
                  </div>
                </article>
              ))}
            </section>
          </>
        ) : (
          <div className="plaza-empty">正在加载校本报表…</div>
        )}
        <p className="report-footnote">
          <ArrowUpRight size={14} /> 报表只用于发现需要支持的教学环节，不自动给学生贴标签。
        </p>
        {onLeave && (
          <button type="button" className="plaza-back" onClick={onLeave}>
            返回工作台
          </button>
        )}
      </div>
    </main>
  );
}
