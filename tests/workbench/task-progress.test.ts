import { describe, expect, it } from 'vitest';
import { taskProgressFrame } from '@/lib/agent-runtime/task-progress';
import { createInitialSessionState, foldEvent, foldEvents } from '@/lib/workbench/session-store';
import { WORKBENCH_EVENT_TYPES } from '@/lib/workbench/use-workbench-session';

describe('background work in the workbench', () => {
  it('shows a late result once after replay without disclosing the run snapshot', () => {
    const taskId = 'task-abc';
    const type = 'subagent_task_state';
    expect(WORKBENCH_EVENT_TYPES).toContain(type);
    const frame = (id: number, status: string) => {
      const snapshot = {
        schemaVersion: 1, taskId,
        task: {
          taskId, status, sessionId: 'mine', description: 'Check demo',
          brief: 'private brief', workspaceRoot: 'private directory',
          structuredReport: { summary: 'Tested', checks: ['pass'], changedFiles: ['index.html'] },
        },
      };
      expect(taskProgressFrame(snapshot, 'other')).toBeNull();
      const data = taskProgressFrame(snapshot, 'mine');
      expect(JSON.stringify(data)).not.toContain('private');
      return { id, ts: id, attempt: 1, type, data };
    };
    const running = frame(1, 'running');
    const completed = frame(2, 'completed');
    const result = foldEvents(createInitialSessionState(), [running, completed, running]);
    expect(result.backgroundTasks).toMatchObject([
      { taskId, status: 'completed', summary: 'Tested', checks: ['pass'], files: ['index.html'] },
    ]);
    const removed = foldEvent(result, {
      ...completed, id: 3, data: { schemaVersion: 1, taskId, deleted: true },
    });
    expect(removed.backgroundTasks).toEqual([]);
  });

  it('keeps the last accepted plan after a rejected update', () => {
    const todos = [{ content: 'Test demo', status: 'in_progress' }];
    const event = {
      type: 'tool_execution_end', id: 1, ts: 0, attempt: 1,
      data: { toolName: 'todo_write', result: { details: { todos } } },
    };
    const result = foldEvents(createInitialSessionState(), [
      event,
      { ...event, id: 2, data: { ...event.data, isError: true, result: { details: { todos: [] } } } },
    ]);
    expect(result.workSteps).toEqual(todos);
  });

  it('folds a permission request and removes it after the decision', () => {
    const request = foldEvent(createInitialSessionState(), {
      id: 1, ts: 0, attempt: 0, type: 'permission_request',
      data: { requestId: 'req-1', toolName: 'local_terminal', contract: { permission: { reason: 'Run a local check', riskLevel: 'medium' } } },
    });
    expect(request.permissionRequests).toEqual([{ requestId: 'req-1', toolName: 'local_terminal', reason: 'Run a local check', riskLevel: 'medium' }]);
    const answered = foldEvent(request, { id: 2, ts: 0, attempt: 0, type: 'permission_response', data: { requestId: 'req-1', decision: 'allow' } });
    expect(answered.permissionRequests).toEqual([]);
  });
});
