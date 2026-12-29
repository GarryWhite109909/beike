'use client';

import { ChevronRight, ListChecks } from 'lucide-react';
import type { PlanStep, TaskProgress } from '@/lib/agent-runtime/task-progress';
import type { WorkbenchTranslator } from '@/lib/i18n/workbench';

export function TaskProgressPanel({
  steps,
  tasks,
  disabled,
  onRequest,
  t,
}: {
  steps: PlanStep[];
  tasks: TaskProgress[];
  disabled: boolean;
  onRequest: (text: string) => void;
  t: WorkbenchTranslator;
}) {
  if (!steps.length && !tasks.length) return null;
  const active = steps.find((step) => step.status === 'in_progress');
  const completed = steps.filter((step) => step.status === 'completed').length;
  const total = steps.filter((step) => step.status !== 'cancelled').length;
  const running = tasks.filter((task) => task.status === 'running').length;
  const blocked = tasks.find((task) => ['orphaned', 'failed', 'exhausted'].includes(task.status));
  const action = 'rounded-md border px-2 py-1 hover:bg-muted disabled:opacity-50';
  return (
    <details className="group/progress my-3 rounded-xl border bg-background text-sm">
      <summary className="flex cursor-pointer list-none items-center gap-2 px-3 py-2">
        <ListChecks className="size-4 shrink-0" aria-hidden />
        <span className="shrink-0">{t('workbench.tasks.progress')}</span>
        {total > 0 && <span className="tabular-nums">{completed}/{total}</span>}
        <span className="min-w-0 flex-1 truncate text-muted-foreground">{active?.content}</span>
        {blocked && <span className="text-amber-700 dark:text-amber-400">{t(`workbench.tasks.${blocked.status}`)}</span>}
        {tasks.length > 0 && <span className="shrink-0 text-xs">{t('workbench.tasks.background')} {running}/{tasks.length}</span>}
        <ChevronRight className="size-4 shrink-0 group-open/progress:rotate-90" aria-hidden />
      </summary>
      <div className="max-h-72 space-y-2 overflow-y-auto border-t p-3 text-xs [overflow-wrap:anywhere]">
        {steps.map((step, index) => (
          <div key={index} className="flex items-baseline gap-3">
            <span className="shrink-0 text-muted-foreground">{t(`workbench.tasks.${step.status}`)}</span>
            <span className={step.status === 'cancelled' ? 'line-through' : ''}>{step.content}</span>
          </div>
        ))}
        {tasks.map((task) => (
          <div key={task.taskId} className="space-y-2 rounded-lg bg-muted/50 p-3">
            <div className="flex justify-between gap-2 font-medium">
              <span>{task.description}</span>
              <span className="shrink-0">{t(`workbench.tasks.${task.status}`)}</span>
            </div>
            {task.summary && <p className="whitespace-pre-wrap">{task.summary}</p>}
            {task.files.length > 0 && <p>{t('workbench.tasks.files')} · {task.files.join(', ')}</p>}
            {task.checks.length > 0 && <p>{t('workbench.tasks.checks')} · {task.checks.join(' · ')}</p>}
            <div className="flex flex-wrap gap-2">
              <button type="button" className={action} disabled={disabled}
                onClick={() => onRequest(t('workbench.tasks.inspectRequest', { id: task.taskId }))}>
                {t('workbench.tasks.inspect')}
              </button>
              {task.status === 'running' && (
                <button type="button" className={action} disabled={disabled}
                  onClick={() => onRequest(t('workbench.tasks.stopRequest', { id: task.taskId }))}>
                  {t('workbench.tasks.stop')}
                </button>
              )}
            </div>
          </div>
        ))}
      </div>
    </details>
  );
}
