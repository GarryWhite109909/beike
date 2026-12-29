'use client';

import { useEffect, useRef, useState } from 'react';
import { CopyPlus, Sparkles } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  checkSchema,
  choices,
  type AdaptPreview,
  type TeachingCheck,
} from '@/lib/educator/adaptation';

const field =
  'w-full min-w-0 rounded-lg border bg-background px-3 py-2 text-sm font-normal focus-visible:outline-ring';
const blank: Omit<TeachingCheck, 'answer'> & { answer: TeachingCheck['answer'] | '' } = {
  question: '',
  options: ['', '', ''],
  answer: '',
  analysis: '',
};

async function request<T>(url: string, signal: AbortSignal, body?: object): Promise<T> {
  const response = await fetch(url, {
    signal,
    ...(body && {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),
  });
  if (response.status === 404) throw new Error('课程不存在，或你没有改课权限。');
  if (response.status === 401) throw new Error('请重新登录后再试。');
  if (!response.ok) {
    const data = await response.json().catch(() => null);
    throw new Error(typeof data?.error === 'string' ? data.error : '请求未完成，请稍后重试。');
  }
  return response.json();
}

export function CourseAdaptDialog({
  courseId,
  onClose,
  onCreated,
}: {
  courseId: string;
  onClose: () => void;
  onCreated: (id: string) => void;
}) {
  const url = '/api/stages/' + encodeURIComponent(courseId) + '/adapt';
  const [preview, setPreview] = useState<AdaptPreview>();
  const [pageIndex, setPageIndex] = useState(0);
  const [name, setName] = useState('');
  const [note, setNote] = useState('');
  const [draft, setDraft] = useState(blank);
  // Keep unsaved edits local to this dialog, including the observation for each page.
  const pageDrafts = useRef(new Map<number, { note: string; draft: typeof blank }>());
  const [busy, setBusy] = useState<'suggest' | 'create' | null>(null);
  const [error, setError] = useState('');
  const lifetime = useRef<AbortController | null>(null);
  const page = preview?.pages[pageIndex];
  const valid = checkSchema.safeParse(draft).success;
  const duplicate =
    new Set(draft.options.map((s) => s.trim()).filter(Boolean)).size <
    draft.options.filter((s) => s.trim()).length;

  useEffect(() => {
    const controller = new AbortController();
    lifetime.current = controller;
    request<AdaptPreview>(url, controller.signal)
      .then((data) => {
        if (controller.signal.aborted) return;
        setPreview(data);
        setName(('平行班 · ' + data.name).slice(0, 120).replace(/[\uD800-\uDBFF]$/, ''));
      })
      .catch((reason: unknown) => {
        if (!controller.signal.aborted)
          setError(reason instanceof Error ? reason.message : '读取课程失败，请重新打开。');
      });
    return () => controller.abort();
  }, [url]);

  async function run(action: 'suggest' | 'create') {
    const signal = lifetime.current?.signal;
    if (!preview || !page || !signal || busy) return;
    const target = { revision: preview.revision, sceneId: page.id, action };
    setBusy(action);
    setError('');
    try {
      if (action === 'suggest') {
        const result = await request<{ check: TeachingCheck }>(url, signal, { ...target, note });
        if (!signal.aborted) setDraft(result.check);
      } else {
        const result = await request<{ id: string }>(url, signal, {
          ...target,
          name,
          check: draft,
        });
        if (!signal.aborted) onCreated(result.id);
      }
    } catch (reason) {
      if (!signal.aborted)
        setError(
          reason instanceof TypeError && action === 'create'
            ? '网络中断，保存结果未知。请先到「我的课程」查看，避免重复创建。'
            : reason instanceof Error
              ? reason.message
              : '请求未完成。',
        );
    } finally {
      if (!signal.aborted) setBusy(null);
    }
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && busy !== 'create') onClose();
      }}
    >
      <DialogContent
        showCloseButton={busy !== 'create'}
        className="max-h-[92dvh] max-w-[min(95vw,850px)] grid-rows-[auto_minmax(0,1fr)_auto] gap-4 overflow-hidden p-4 sm:p-6"
      >
        <DialogHeader className="min-w-0 pr-7">
          <DialogTitle>平行班改课</DialogTitle>
          <DialogDescription className="break-words">
            保留《{preview?.name ?? '原课'}》的全部页面，在新课里加一道随堂检测。
          </DialogDescription>
        </DialogHeader>
        {preview && page ? (
          <fieldset
            disabled={!!busy}
            className="grid min-h-0 min-w-0 gap-5 overflow-y-auto px-1 py-1 md:grid-cols-2"
          >
            <div className="flex min-w-0 flex-col gap-3">
              <label className="grid min-w-0 gap-1.5 font-medium">
                选一页原课
                <select
                  className={field}
                  value={pageIndex}
                  onChange={(e) => {
                    pageDrafts.current.set(pageIndex, { note, draft });
                    const nextIndex = Number(e.target.value);
                    const previous = pageDrafts.current.get(nextIndex);
                    setPageIndex(nextIndex);
                    setDraft(previous?.draft ?? blank);
                    setNote(previous?.note ?? '');
                    setError('');
                  }}
                >
                  {preview.pages.map((p, i) => (
                    <option key={p.id} value={i}>
                      第 {i + 1} 页 · {p.title}
                    </option>
                  ))}
                </select>
              </label>
              <div className="bg-muted/60 max-h-32 overflow-auto rounded-lg p-3 text-sm leading-relaxed break-words">
                {page.excerpt || '本页没有可提取的文字，可在速记中补充图像或实验背景。'}
              </div>
              <label className="grid gap-1.5 font-medium">
                课后速记
                <textarea
                  className={field}
                  rows={3}
                  maxLength={1000}
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="例如，学生把点距大理解成加速度大。"
                />
              </label>
              <p className="text-muted-foreground text-xs leading-relaxed">
                AI 只会收到本页标题、文字摘要和速记。请隐去学生姓名等个人信息。也可以直接手写题目。
              </p>
              <Button
                type="button"
                variant="outline"
                onClick={() => run('suggest')}
                disabled={!note.trim()}
              >
                <Sparkles />
                {busy === 'suggest'
                  ? '正在拟题…'
                  : draft.question
                    ? '用 AI 重新拟题并替换'
                    : '用 AI 拟题'}
              </Button>
              <label className="grid gap-1.5 font-medium">
                新课名称
                <input
                  className={field}
                  maxLength={120}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                />
              </label>
            </div>
            <div className="flex min-w-0 flex-col gap-3">
              <strong className="text-cyan-800 dark:text-cyan-300">
                新增第 {pageIndex + 2} 页 · 随堂检测
              </strong>
              <label className="grid gap-1.5 font-medium">
                单选题
                <textarea
                  rows={3}
                  className={field}
                  maxLength={600}
                  value={draft.question}
                  placeholder="输入题干或使用 AI 拟题"
                  onChange={(e) => setDraft({ ...draft, question: e.target.value })}
                />
              </label>
              <div className="text-muted-foreground text-xs">
                勾选正确答案，保存前请核对题目与解析。
              </div>
              {choices.map((key, i) => (
                <div key={key} className="flex items-center gap-2">
                  <label className="flex items-center gap-2 py-2">
                    <input
                      type="radio"
                      name="check-answer"
                      aria-label={'正确答案 ' + key}
                      checked={draft.answer === key}
                      onChange={() => setDraft({ ...draft, answer: key })}
                    />
                    {key}
                  </label>
                  <input
                    aria-label={'选项 ' + key}
                    className={field}
                    maxLength={250}
                    placeholder={'选项 ' + key}
                    value={draft.options[i]}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        options: draft.options.map((v, j) => (i === j ? e.target.value : v)),
                      })
                    }
                  />
                </div>
              ))}
              {duplicate && <span className="text-destructive text-xs">三个选项不能重复。</span>}
              <label className="grid gap-1.5 font-medium">
                答后解析与追问
                <textarea
                  className={field}
                  rows={3}
                  maxLength={800}
                  value={draft.analysis}
                  placeholder="讲清理由，再追问一句。"
                  onChange={(e) => setDraft({ ...draft, analysis: e.target.value })}
                />
              </label>
            </div>
          </fieldset>
        ) : (
          !error && <p role="status">读取课程中…</p>
        )}
        <div className="flex flex-wrap items-center justify-end gap-2 border-t pt-3">
          {error && (
            <p role="alert" className="text-destructive w-full break-words">
              {error}
            </p>
          )}
          {preview && (
            <span className="text-muted-foreground mr-auto text-xs">
              原课 {preview.pages.length} 页 → 新课 {preview.pages.length + 1} 页
            </span>
          )}
          <Button type="button" variant="ghost" disabled={busy === 'create'} onClick={onClose}>
            取消
          </Button>
          {preview && (
            <Button
              type="button"
              disabled={!valid || !name.trim() || !!busy}
              onClick={() => run('create')}
            >
              <CopyPlus />
              {busy === 'create' ? '保存中…' : '另存并打开新课'}
            </Button>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
