const statuses = ['running', 'completed', 'failed', 'cancelled', 'exhausted', 'orphaned'] as const;
export interface TaskProgress {
  taskId: string;
  description: string;
  status: (typeof statuses)[number];
  summary: string;
  checks: string[];
  files: string[];
}

export interface PlanStep {
  content: string;
  status: 'pending' | 'in_progress' | 'completed' | 'cancelled';
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' ? value as Record<string, unknown> : {};
}

function lines(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((line): line is string => typeof line === 'string').slice(0, 200)
    : [];
}

// Session event storage includes private runtime data used to recover a task.
// Send the workbench only the fields needed to present progress.
export function taskProgressFrame(value: unknown, sessionId?: string) {
  const data = record(value);
  const { taskId } = data;
  if (data.schemaVersion !== 1 || typeof taskId !== 'string' || !/^task-[\w-]{1,100}$/.test(taskId))
    return null;
  if (data.deleted === true) return { schemaVersion: 1, taskId, deleted: true } as const;
  const task = record(data.task);
  const status = statuses.find((item) => item === task.status);
  if (!status || task.taskId !== taskId || typeof task.description !== 'string') return null;
  if (sessionId !== undefined && task.sessionId !== sessionId) return null;
  const report = sessionId === undefined ? task : record(task.structuredReport);
  const settled = status !== 'running' && status !== 'orphaned';
  const row: TaskProgress = {
    taskId,
    status,
    description: task.description,
    summary: settled && typeof report.summary === 'string' ? report.summary.slice(0, 4000) : '',
    checks: settled ? lines(report.checks) : [],
    files: settled ? lines(sessionId === undefined ? task.files : report.changedFiles) : [],
  };
  return { schemaVersion: 1, taskId, task: row } as const;
}

export function progressSteps(details: unknown): PlanStep[] | undefined {
  const { todos } = record(details);
  if (!Array.isArray(todos) || todos.length > 40) return;
  const steps: PlanStep[] = [];
  for (const todo of todos) {
    const { content, status } = record(todo);
    if (typeof content !== 'string' ||
      (status !== 'pending' && status !== 'in_progress' && status !== 'completed' && status !== 'cancelled'))
      return;
    steps.push({ content, status });
  }
  return steps;
}
