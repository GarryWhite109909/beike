import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AgentSessionEventLog } from '@openmaic/storage';
import type { AgentTool } from '@earendil-works/pi-agent-core';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const runNativeChild = vi.hoisted(() => vi.fn());
vi.mock('@/lib/agent/runtime/run-native-child', () => ({ runNativeChild }));

import {
  buildTodoTool,
  buildSubagentTools,
  cancelSubagentTasks,
  createSubagentTaskRegistry,
  hasRunningSubagentTasks,
  subagentPromptBlock,
  todoPromptBlock,
} from '@/lib/server/agent-runtime/task-tools';

const fakeFs = (name: string) =>
  ({ name, label: name, description: name, execute: vi.fn() }) as unknown as AgentTool;

const fsTools = ['fs_list', 'fs_read', 'fs_write', 'fs_edit', 'fs_grep', 'fs_glob'].map(fakeFs);
const extraTools = [fakeFs('web_search')];

type TaskResult = {
  content: Array<{ text: string }>;
  details: {
    taskId?: string;
    status?: string;
    output?: string;
    deliveredLive?: boolean;
  };
};
type TaskTool = {
  execute: (id: string, params: unknown, signal?: AbortSignal) => Promise<TaskResult>;
};

describe('todo_write', () => {
  it('stores the list, counts statuses and rejects more than one in_progress item', async () => {
    const tool = buildTodoTool('s1') as unknown as {
      execute: (
        id: string,
        p: unknown,
      ) => Promise<{ content: { text: string }[]; details: unknown }>;
    };
    const out = await tool.execute('c1', {
      todos: [
        { content: 'inspect files', status: 'completed', priority: 'high' },
        { content: 'edit page', status: 'in_progress' },
        { content: 'verify', status: 'pending' },
      ],
    });
    expect(out.content[0]!.text).toContain('1/3 completed, 1 in progress, 1 pending');
    await expect(
      tool.execute('c2', {
        todos: [
          { content: 'a', status: 'in_progress' },
          { content: 'b', status: 'in_progress' },
        ],
      }),
    ).rejects.toThrow(/at most one/);
    expect(todoPromptBlock()).toContain('todo_write');
  });
});

describe('task subagent tool', () => {
  let workspaceRoot: string | undefined;
  beforeEach(() => {
    runNativeChild.mockReset();
    workspaceRoot = mkdtempSync(join(tmpdir(), 'zhixu-tasks-'));
  });
  afterEach(() => {
    if (workspaceRoot) rmSync(workspaceRoot, { recursive: true, force: true });
    workspaceRoot = undefined;
  });

  it('filters tools by role and returns child output', async () => {
    runNativeChild.mockResolvedValue({
      status: 'completed',
      stopReason: 'stop',
      visibleOutput: 'Found the issue in src/app.js line 3.',
      attemptCount: 2,
      executionCount: 2,
      dispatchedActionCount: 0,
      providerTransportCount: 2,
    });
    const workerTools = [fakeFs('local_terminal')];
    const tool = buildSubagentTools({
      sessionId: 's1',
      workspaceRoot: 'C:/ws',
      streamFn: vi.fn() as never,
      createFsTools: () => fsTools,
      extraTools,
      workerTools,
    })[0]! as unknown as {
      execute: (
        id: string,
        p: unknown,
        s?: AbortSignal,
      ) => Promise<{ content: { text: string }[]; details: unknown; isError?: boolean }>;
    };

    const explore = await tool.execute('c1', {
      agent_name: 'explore',
      description: 'find bug',
      prompt: 'Inspect src.',
    });
    expect(explore.content[0]!.text).toContain('Found the issue in src/app.js line 3.');
    expect(explore.isError).toBeUndefined();
    const exploreCall = runNativeChild.mock.calls[0]![0] as {
      allowedToolNames: Set<string>;
      prompt: string;
    };
    expect([...exploreCall.allowedToolNames].sort()).toEqual(
      ['fs_glob', 'fs_grep', 'fs_list', 'fs_read', 'web_search'].sort(),
    );

    await tool.execute('c2', { agent_name: 'worker', description: 'fix', prompt: 'Edit src.' });
    const workerCall = runNativeChild.mock.calls[1]![0] as { allowedToolNames: Set<string> };
    expect(workerCall.allowedToolNames.has('fs_write')).toBe(true);
    expect(workerCall.allowedToolNames.has('fs_edit')).toBe(true);
    // Execution tools reach the worker only; read-only roles keep their surface.
    expect(exploreCall.allowedToolNames.has('local_terminal')).toBe(false);
    expect(workerCall.allowedToolNames.has('local_terminal')).toBe(true);

    await tool.execute('c3', {
      agent_name: 'verifier',
      description: 'check',
      prompt: 'Verify src.',
    });
    const verifierCall = runNativeChild.mock.calls[2]![0] as { allowedToolNames: Set<string> };
    expect(verifierCall.allowedToolNames.has('fs_write')).toBe(false);
    expect(verifierCall.allowedToolNames.has('local_terminal')).toBe(false);

    expect(subagentPromptBlock()).toContain('task');
    expect(subagentPromptBlock()).toContain('task_list');
    expect(subagentPromptBlock()).toContain('\`agent_name\`');
    expect(subagentPromptBlock()).toContain('\`verifier\`');
  });

  it('marks failed child runs as errors', async () => {
    runNativeChild.mockResolvedValue({
      status: 'failed',
      stopReason: 'boom',
      visibleOutput: '',
      attemptCount: 0,
      executionCount: 0,
      dispatchedActionCount: 0,
      providerTransportCount: 1,
    });
    const tool = buildSubagentTools({
      sessionId: 's1',
      workspaceRoot: 'C:/ws',
      streamFn: vi.fn() as never,
      createFsTools: () => fsTools,
      extraTools,
    })[0]! as unknown as {
      execute: (
        id: string,
        p: unknown,
      ) => Promise<{ content: { text: string }[]; isError?: boolean }>;
    };
    const out = await tool.execute('c1', { agent_name: 'explore', description: 'x', prompt: 'y' });
    expect(out.isError).toBe(true);
    expect(out.content[0]!.text).toContain('failed (boom)');
  });

  it('supports background output, follow-up instructions and session-scoped lookup', async () => {
    runNativeChild
      .mockResolvedValueOnce({
        status: 'completed',
        stopReason: 'stop',
        visibleOutput: 'Initial report.',
        attemptCount: 1,
        executionCount: 1,
        dispatchedActionCount: 0,
        providerTransportCount: 1,
      })
      .mockResolvedValueOnce({
        status: 'completed',
        stopReason: 'stop',
        visibleOutput: 'Follow-up report.',
        attemptCount: 1,
        executionCount: 2,
        dispatchedActionCount: 0,
        providerTransportCount: 1,
      });
    const deps = {
      sessionId: 's-background',
      workspaceRoot: 'C:/ws',
      streamFn: vi.fn() as never,
      createFsTools: () => fsTools,
      extraTools,
    };
    const lifecycle = buildSubagentTools(deps);
    const task = lifecycle[0]! as unknown as TaskTool;
    const output = lifecycle.find((tool) => tool.name === 'task_output')! as unknown as TaskTool;
    const append = lifecycle.find((tool) => tool.name === 'task_append')! as unknown as TaskTool;
    const start = await task.execute('c1', {
      agent_name: 'explore',
      description: 'inspect',
      prompt: 'Inspect the files.',
      background: true,
    });
    const taskId = start.details.taskId as string;
    await vi.waitFor(async () => {
      const current = await output.execute('c2', { taskId });
      expect(current.details.status).toBe('completed');
    });
    expect((await output.execute('c3', { taskId })).content[0].text).toContain('Initial report.');

    await append.execute('c4', { taskId, prompt: 'Check the main finding again.' });
    await vi.waitFor(async () => {
      const current = await output.execute('c5', { taskId });
      expect(current.details.status).toBe('completed');
      expect(current.details.output).toContain('Follow-up report.');
    });
    expect(runNativeChild).toHaveBeenCalledTimes(2);
    const followUpPrompt = runNativeChild.mock.calls[1]![0].prompt as string;
    expect(followUpPrompt).toContain('Initial report.');
    expect(followUpPrompt).toContain('Check the main finding again.');

    const foreignOutput = buildSubagentTools({ ...deps, sessionId: 'other-session' }).find(
      (tool) => tool.name === 'task_output',
    )! as unknown as TaskTool;
    await expect(foreignOutput.execute('c6', { taskId })).rejects.toThrow(/not found/);
  });

  it('stops a running background task and keeps its cancelled status', async () => {
    runNativeChild.mockImplementation(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
      return {
        status: 'completed',
        stopReason: 'stop',
        visibleOutput: 'Late report.',
        attemptCount: 1,
        executionCount: 1,
        dispatchedActionCount: 0,
        providerTransportCount: 1,
      };
    });
    const deps = {
      sessionId: 's-stop',
      workspaceRoot: 'C:/ws',
      streamFn: vi.fn() as never,
      createFsTools: () => fsTools,
      extraTools,
    };
    const lifecycle = buildSubagentTools(deps);
    const task = lifecycle[0]! as unknown as TaskTool;
    const stop = lifecycle.find((tool) => tool.name === 'task_stop')! as unknown as TaskTool;
    const output = lifecycle.find((tool) => tool.name === 'task_output')! as unknown as TaskTool;
    const start = await task.execute('c1', {
      agent_name: 'verifier',
      description: 'wait',
      prompt: 'Wait for the stop signal.',
      background: true,
    });
    await stop.execute('c2', { taskId: start.details.taskId });
    expect(runNativeChild.mock.calls[0]![0].abortSignal.aborted).toBe(true);
    await vi.waitFor(async () => {
      const current = await output.execute('c3', { taskId: start.details.taskId });
      expect(current.details.status).toBe('cancelled');
    });
    await new Promise((resolve) => setTimeout(resolve, 30));
    const final = await output.execute('c4', { taskId: start.details.taskId });
    expect(final.details).toMatchObject({
      status: 'cancelled',
      stopReason: 'stopped_by_parent',
      output: '',
    });
  });

  it('replays background task state from the session event log after a registry restart', async () => {
    runNativeChild.mockResolvedValue({
      status: 'completed',
      stopReason: 'stop',
      visibleOutput: 'Durably completed.',
      attemptCount: 1,
      executionCount: 1,
      dispatchedActionCount: 0,
      providerTransportCount: 1,
    });
    const events: Awaited<ReturnType<AgentSessionEventLog['readEventsAfter']>> = [];
    const taskEventLog = {
      appendControlEvent: vi.fn(async (_sessionId: string, event: Parameters<AgentSessionEventLog['appendControlEvent']>[1]) => {
        events.push({ id: events.length + 1, ...event, attempt: 0 });
        return events.length;
      }),
      readEventsAfter: vi.fn(async (_sessionId: string, afterSeq: number) =>
        events.filter((event) => Number(event.id) > afterSeq),
      ),
    };
    const deps = {
      sessionId: 'durable-task-session',
      streamFn: vi.fn() as never,
      createFsTools: () => fsTools,
      extraTools,
      taskEventLog,
    };
    const first = buildSubagentTools(deps);
    const start = (first.find((tool) => tool.name === 'task')! as unknown as TaskTool);
    const output = first.find((tool) => tool.name === 'task_output')! as unknown as TaskTool;
    const started = await start.execute('start', {
      agent_name: 'explore',
      description: 'durable task',
      prompt: 'Inspect and report.',
      background: true,
    });
    await vi.waitFor(async () => {
      expect((await output.execute('read', { taskId: started.details.taskId })).details.status).toBe(
        'completed',
      );
      expect(events.length).toBeGreaterThan(0);
    });

    const restarted = buildSubagentTools({ ...deps, runSignal: undefined });
    const replayed = restarted.find((tool) => tool.name === 'task_output')! as unknown as TaskTool;
    await expect(
      replayed.execute('replay', { taskId: started.details.taskId }),
    ).resolves.toMatchObject({ details: { status: 'completed', output: expect.stringContaining('Durably completed.') } });
    expect(taskEventLog.readEventsAfter).toHaveBeenCalledWith('durable-task-session', 0, 500);
  });

  function registry(signal?: AbortSignal) {
    const tools = buildSubagentTools({
      sessionId: 'same-session',
      workspaceRoot: workspaceRoot!,
      runSignal: signal,
      streamFn: vi.fn(),
      createFsTools: () => fsTools,
      extraTools,
    });
    return Object.fromEntries(tools.map((tool) => [tool.name, tool])) as unknown as Record<
      string,
      TaskTool
    >;
  }
  const brief = {
    agent_name: 'explore',
    description: 'check',
    prompt: 'Inspect.',
    background: true,
  };
  const completed = {
    status: 'completed',
    stopReason: 'stop',
    visibleOutput: 'report',
    executionCount: 1,
  };

  it('shares one provider budget across passes, including after a registry restart', async () => {
    vi.stubEnv('OPENMAIC_AGENT_SUBAGENT_MAX_TRANSPORTS', '3');
    try {
      runNativeChild
        .mockResolvedValueOnce({ ...completed, providerTransportCount: 2 })
        .mockResolvedValueOnce({ ...completed, providerTransportCount: 1 });
      const first = registry();
      const { taskId } = (await first.task.execute('1', brief)).details;
      await first.task_output.execute('2', { taskId, waitMs: 1000 });
      const restarted = registry();
      await restarted.task_append.execute('3', { taskId, prompt: 'Check output.' });
      const result = await restarted.task_output.execute('4', { taskId, waitMs: 1000 });
      expect(runNativeChild.mock.calls[1]![0].maxProviderTransports).toBe(1);
      expect(result.details).toMatchObject({ status: 'completed', providerTransportCount: 3 });
      const blocked = await restarted.task_append.execute('5', { taskId, prompt: 'Again.' });
      expect(blocked).toMatchObject({
        isError: true,
        details: { status: 'exhausted', stopReason: 'native_provider_transport_budget' },
      });
      expect(runNativeChild).toHaveBeenCalledTimes(2);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('checkpoints a transport before the child has returned a report', async () => {
    let finish!: (value: unknown) => void;
    runNativeChild.mockImplementationOnce(async ({ streamFn }) => {
      await streamFn();
      return new Promise((resolve) => { finish = resolve; });
    });
    const first = registry();
    const { taskId } = (await first.task.execute('start', brief)).details;
    await vi.waitFor(() => expect(finish).toBeDefined());
    const restored = await registry().task_output.execute('read', { taskId });
    expect(restored.details).toMatchObject({ status: 'orphaned', providerTransportCount: 1 });
    finish({ ...completed, providerTransportCount: 1 });
    const settled = await first.task_output.execute('end', { taskId, waitMs: 1000 });
    expect(settled.details).toMatchObject({ status: 'completed', providerTransportCount: 1 });
  });

  it.each(['pending', 'returned'])('pauses takeover after a %s command until reviewed', async (state) => {
    const owner = new AbortController();
    const terminal = fakeFs('local_terminal');
    const execute = vi.fn(async () => ({
      content: [{ type: 'text' as const, text: 'private stdout' }],
      details: { taskId: 'process-123' },
    }));
    terminal.execute = execute;
    let release!: () => void;
    const hold = new Promise<void>((resolve) => { release = resolve; });
    if (state === 'pending') execute.mockImplementationOnce(async () => {
      await hold;
      return { content: [], details: { taskId: 'process-123' } };
    });
    runNativeChild.mockImplementationOnce(async ({ tools }) => {
      await tools.find((t: AgentTool) => t.name === 'local_terminal')
        .execute('cmd', { code: 'private command' });
      await hold;
      return completed;
    }).mockResolvedValueOnce(completed);
    const deps = {
      sessionId: 'operation-recovery',
      workspaceRoot,
      streamFn: vi.fn() as never,
      createFsTools: () => fsTools,
      workerTools: [terminal],
    };
    const first = buildSubagentTools({ ...deps, runSignal: owner.signal });
    const started = await (first[0] as unknown as TaskTool).execute('start', {
      ...brief, agent_name: 'worker',
    });
    const taskId = started.details.taskId;
    await vi.waitFor(() => expect(execute).toHaveBeenCalledTimes(1));
    const tools = Object.fromEntries(
      buildSubagentTools({ ...deps, autoResumeOrphaned: true }).map((t) => [t.name, t]),
    ) as unknown as Record<string, TaskTool>;
    const out = await tools.task_output.execute('read', { taskId });
    expect(out.details).toMatchObject({
      status: 'orphaned', stopReason: 'operation_review_required',
      operations: [{ tool: 'local_terminal', state,
        ...(state === 'returned' ? { commandId: 'process-123' } : {}) }],
    });
    expect(JSON.stringify(out)).not.toContain('private');
    await expect(tools.task_resume.execute('resume', { taskId })).rejects.toThrow(/Inspect/);
    expect(runNativeChild).toHaveBeenCalledTimes(1);
    const { reviewOperationId } = out.details as { reviewOperationId: string };
    await tools.task_resume.execute('checked', { taskId, reviewedOperationId: reviewOperationId });
    const done = await tools.task_output.execute('done', { taskId, waitMs: 1000 });
    expect(done.details.status).toBe('completed');
    expect(runNativeChild.mock.calls[1]![0].prompt).toContain(reviewOperationId);
    expect(execute).toHaveBeenCalledTimes(1);
    owner.abort();
    release();
  });

  it('keeps read-only calls available but blocks dispatch if the event store refuses a checkpoint', async () => {
    const terminal = fakeFs('local_terminal');
    const read = fakeFs('fs_read');
    read.execute = vi.fn(async () => ({ content: [], details: {} }));
    const deps = {
      sessionId: 'unavailable-store',
      workspaceRoot,
      streamFn: vi.fn() as never,
      createFsTools: () => [read],
      workerTools: [terminal],
      taskEventLog: {
        readEventsAfter: vi.fn(async () => []),
        appendControlEvent: vi.fn(async () => null),
      },
    };
    runNativeChild.mockImplementationOnce(async ({ tools }) => {
      await tools.find((t: AgentTool) => t.name === 'fs_read').execute('read', {});
      await tools.find((t: AgentTool) => t.name === 'local_terminal').execute('cmd', {});
      return completed;
    });
    const tools = buildSubagentTools(deps);
    const { taskId } = (await (tools[0] as unknown as TaskTool)
      .execute('start', { ...brief, agent_name: 'worker' })).details;
    const out = await (tools.find((t) => t.name === 'task_output') as unknown as TaskTool)
      .execute('read', { taskId, waitMs: 1000 });
    expect(out.details.status).toBe('failed');
    expect(read.execute).toHaveBeenCalledTimes(1);
    expect(terminal.execute).not.toHaveBeenCalled();
  });

  it('does not restart from an incomplete history even if the local snapshot predates dispatch', async () => {
    const owner = new AbortController();
    runNativeChild.mockImplementation(() => new Promise(() => {}));
    const first = registry(owner.signal);
    const { taskId } = (await first.task.execute('start', brief)).details;
    const restarted = buildSubagentTools({
      sessionId: 'same-session',
      workspaceRoot,
      autoResumeOrphaned: true,
      streamFn: vi.fn() as never,
      createFsTools: () => fsTools,
      taskEventLog: {
        readEventsAfter: vi.fn(async () => { throw new Error('unavailable'); }),
        appendControlEvent: vi.fn(async () => 1),
      },
    });
    const output = restarted.find((t) => t.name === 'task_output') as unknown as TaskTool;
    const out = await output.execute('read', { taskId });
    expect(out.details).toMatchObject({
      status: 'orphaned',
      stopReason: 'operation_review_required',
      operations: [{ tool: 'incomplete_history' }],
    });
    expect(runNativeChild).toHaveBeenCalledTimes(1);
    owner.abort();
  });

  it('finds a prior task after restart without returning instructions or another session’s work', async () => {
    runNativeChild.mockResolvedValueOnce(completed);
    const first = registry();
    const { taskId } = (await first.task.execute('start', brief)).details;
    await first.task_output.execute('read', { taskId, waitMs: 1000 });
    const list = await registry().task_list.execute('list', {});
    expect(list.details).toMatchObject({ tasks: [{ taskId, status: 'completed' }] });
    expect(list.content[0]!.text).not.toContain(brief.prompt);
    const other = buildSubagentTools({
      sessionId: 'other-session', workspaceRoot, streamFn: vi.fn(), createFsTools: () => fsTools,
    }).find((tool) => tool.name === 'task_list') as unknown as TaskTool;
    expect((await other.execute('list', {})).details).toEqual({ tasks: [] });
  });

  it('queues follow-ups without cancelling a running child or duplicating its work', async () => {
    let finish!: (result: unknown) => void;
    runNativeChild
      .mockReturnValueOnce(
        new Promise((resolve) => {
          finish = resolve;
        }),
      )
      .mockResolvedValueOnce(completed);
    const tools = registry();
    const { taskId } = (await tools.task.execute('1', brief)).details;
    await tools.task_append.execute('2', { taskId, prompt: 'Check units.' });
    expect(runNativeChild).toHaveBeenCalledTimes(1);
    expect(runNativeChild.mock.calls[0]![0].abortSignal.aborted).toBe(false);
    finish(completed);
    const result = await tools.task_output.execute('3', { taskId, waitMs: 1000 });
    expect(result.details).toMatchObject({ status: 'completed', executionCount: 2 });
    expect(runNativeChild).toHaveBeenCalledTimes(2);
    expect(runNativeChild.mock.calls[1]![0].prompt).toContain('Check units.');
  });

  it('delivers task_append live to a running child when steering is available', async () => {
    const steered: string[] = [];
    let finish!: (result: unknown) => void;
    runNativeChild.mockImplementationOnce(
      (opts: { onSteerReady?: (steer: (text: string) => void) => void }) => {
        opts.onSteerReady?.((text) => {
          steered.push(text);
        });
        return new Promise((resolve) => {
          finish = resolve;
        });
      },
    );
    const tools = registry();
    const { taskId } = (await tools.task.execute('1', brief)).details;
    await vi.waitFor(() => expect(runNativeChild).toHaveBeenCalledTimes(1));
    await new Promise((resolve) => setTimeout(resolve, 0));
    const appended = await tools.task_append.execute('2', {
      taskId,
      prompt: 'Keep the units consistent.',
    });
    expect(steered).toEqual(['Keep the units consistent.']);
    expect(appended.details.deliveredLive).toBe(true);
    expect(runNativeChild).toHaveBeenCalledTimes(1);
    finish(completed);
    const result = await tools.task_output.execute('3', { taskId, waitMs: 1000 });
    expect(result.details).toMatchObject({ status: 'completed' });
    expect(runNativeChild).toHaveBeenCalledTimes(1);
  });

  it('enforces capacity and cancels children when the run ends, even on a fresh lease of the same session', async () => {
    const owner = new AbortController();
    const tools = registry(owner.signal);
    runNativeChild.mockImplementation(
      ({ abortSignal }: { abortSignal: AbortSignal }) =>
        new Promise((resolve) => {
          abortSignal.addEventListener('abort', () => resolve(completed), { once: true });
        }),
    );
    const batch = await Promise.all(
      Array.from({ length: 4 }, () => tools.task.execute('1', brief)),
    );
    const { taskId } = batch[0]!.details;
    await expect(tools.task.execute('2', brief)).rejects.toThrow(/At most 4/);
    // A fresh lease hydrates the persisted record as orphaned instead of
    // replaying it, and never reports a confirmed completion.
    const fresh = await registry().task_output.execute('3', { taskId });
    expect(fresh).toMatchObject({
      isError: true,
      details: { status: 'orphaned', stopReason: 'runtime_restarted' },
    });
    await expect(
      registry().task_append.execute('3b', { taskId, prompt: 'continue' }),
    ).rejects.toThrow(/Only running/);
    const waited = tools.task_output.execute('4', { taskId, waitMs: 1000 });
    owner.abort();
    expect((await waited).details).toMatchObject({
      status: 'cancelled',
      stopReason: 'parent_ended',
    });
    expect(runNativeChild.mock.calls.every(([opts]) => opts.abortSignal.aborted)).toBe(true);
    await expect(tools.task.execute('5', brief)).rejects.toThrow();
  });

  it('keeps a background task alive after the turn ends and lets the next turn continue it', async () => {
    let finish!: (result: unknown) => void;
    runNativeChild
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finish = resolve;
          }),
      )
      .mockResolvedValueOnce({ ...completed, visibleOutput: 'Follow-up report.' });
    const registry = createSubagentTaskRegistry('s-cross-turn', workspaceRoot!);
    const turnOneSignal = new AbortController();
    const turnOne = buildSubagentTools(
      {
        sessionId: 's-cross-turn',
        workspaceRoot: workspaceRoot!,
        runSignal: turnOneSignal.signal,
        streamFn: vi.fn() as never,
        createFsTools: () => fsTools,
        extraTools,
      },
      { registry },
    );
    const task = turnOne[0]! as unknown as TaskTool;
    const started = await task.execute('1', brief);
    const taskId = started.details.taskId as string;
    expect(runNativeChild.mock.calls[0]![0].abortSignal.aborted).toBe(false);
    // A normal turn end does not abort the session-run signal; the next turn
    // reuses the session registry and can still inspect and steer the child.
    expect(turnOneSignal.signal.aborted).toBe(false);
    expect(hasRunningSubagentTasks(registry)).toBe(true);

    const nextTurn = buildSubagentTools(
      {
        sessionId: 's-cross-turn',
        workspaceRoot: workspaceRoot!,
        runSignal: new AbortController().signal,
        streamFn: vi.fn() as never,
        createFsTools: () => fsTools,
        extraTools,
      },
      { registry },
    );
    const output = nextTurn.find((tool) => tool.name === 'task_output')! as unknown as TaskTool;
    const append = nextTurn.find((tool) => tool.name === 'task_append')! as unknown as TaskTool;
    expect((await output.execute('2', { taskId })).details.status).toBe('running');
    await append.execute('3', { taskId, prompt: 'Also check the footer.' });
    finish(completed);
    await vi.waitFor(async () => {
      const current = await output.execute('4', { taskId, waitMs: 1000 });
      expect(current.details.status).toBe('completed');
      expect(current.details.output).toContain('Follow-up report.');
    });
    expect(runNativeChild).toHaveBeenCalledTimes(2);
    expect(runNativeChild.mock.calls[1]![0].prompt).toContain('Also check the footer.');
  });

  it('cancels earlier-turn tasks when the session run is aborted in a later turn', async () => {
    const registry = createSubagentTaskRegistry('s-cross-cancel', workspaceRoot!);
    runNativeChild.mockImplementation(
      ({ abortSignal }: { abortSignal: AbortSignal }) =>
        new Promise((resolve) => {
          abortSignal.addEventListener(
            'abort',
            () => resolve({ ...completed, status: 'cancelled', stopReason: 'cancelled' }),
            { once: true },
          );
        }),
    );
    const firstTurn = buildSubagentTools(
      {
        sessionId: 's-cross-cancel',
        workspaceRoot: workspaceRoot!,
        runSignal: new AbortController().signal,
        streamFn: vi.fn() as never,
        createFsTools: () => fsTools,
        extraTools,
      },
      { registry },
    );
    const started = await (firstTurn[0]! as unknown as TaskTool).execute('1', brief);
    const taskId = started.details.taskId as string;
    expect(hasRunningSubagentTasks(registry)).toBe(true);

    const turnSignal = new AbortController();
    const nextTurn = buildSubagentTools(
      {
        sessionId: 's-cross-cancel',
        workspaceRoot: workspaceRoot!,
        runSignal: turnSignal.signal,
        streamFn: vi.fn() as never,
        createFsTools: () => fsTools,
        extraTools,
      },
      { registry },
    );
    turnSignal.abort();
    const output = nextTurn.find((tool) => tool.name === 'task_output')! as unknown as TaskTool;
    expect(await output.execute('2', { taskId })).toMatchObject({
      details: { status: 'cancelled', stopReason: 'parent_ended' },
    });
    expect(runNativeChild.mock.calls[0]![0].abortSignal.aborted).toBe(true);
    expect(hasRunningSubagentTasks(registry)).toBe(false);
  });

  it('cancels and persists background tasks when the runner shuts down', async () => {
    const registry = createSubagentTaskRegistry('s-shutdown', workspaceRoot!);
    runNativeChild.mockImplementation(
      ({ abortSignal }: { abortSignal: AbortSignal }) =>
        new Promise((resolve) => {
          abortSignal.addEventListener(
            'abort',
            () => resolve({ ...completed, status: 'cancelled', stopReason: 'cancelled' }),
            { once: true },
          );
        }),
    );
    const tools = buildSubagentTools(
      {
        sessionId: 's-shutdown',
        workspaceRoot: workspaceRoot!,
        streamFn: vi.fn() as never,
        createFsTools: () => fsTools,
        extraTools,
      },
      { registry },
    );
    const started = await (tools[0]! as unknown as TaskTool).execute('1', brief);
    const taskId = started.details.taskId as string;
    cancelSubagentTasks(registry, 'runner_shutdown');
    expect(runNativeChild.mock.calls[0]![0].abortSignal.aborted).toBe(true);
    expect(hasRunningSubagentTasks(registry)).toBe(false);
    const output = tools.find((tool) => tool.name === 'task_output')! as unknown as TaskTool;
    expect(await output.execute('2', { taskId })).toMatchObject({
      details: { status: 'cancelled', stopReason: 'runner_shutdown' },
    });
    // The persisted terminal record is not downgraded to orphaned on restart.
    const rehydrated = buildSubagentTools({
      sessionId: 's-shutdown',
      workspaceRoot: workspaceRoot!,
      streamFn: vi.fn() as never,
      createFsTools: () => fsTools,
      extraTools,
    }).find((tool) => tool.name === 'task_output')! as unknown as TaskTool;
    expect(await rehydrated.execute('3', { taskId })).toMatchObject({
      details: { status: 'cancelled', stopReason: 'runner_shutdown' },
    });
  });

  it('reads background concurrency from the environment', async () => {
    const previous = process.env.OPENMAIC_AGENT_SUBAGENT_MAX_CONCURRENT;
    process.env.OPENMAIC_AGENT_SUBAGENT_MAX_CONCURRENT = '1';
    const owner = new AbortController();
    try {
      runNativeChild.mockImplementation(
        ({ abortSignal }: { abortSignal: AbortSignal }) =>
          new Promise((resolve) => {
            abortSignal.addEventListener('abort', () => resolve(completed), { once: true });
          }),
      );
      const tools = buildSubagentTools({
        sessionId: 's-env-limit',
        workspaceRoot: workspaceRoot!,
        runSignal: owner.signal,
        streamFn: vi.fn() as never,
        createFsTools: () => fsTools,
        extraTools,
      });
      const task = tools[0]! as unknown as TaskTool;
      await task.execute('1', brief);
      await expect(task.execute('2', brief)).rejects.toThrow(/At most 1 background tasks/);
    } finally {
      owner.abort();
      if (previous === undefined) delete process.env.OPENMAIC_AGENT_SUBAGENT_MAX_CONCURRENT;
      else process.env.OPENMAIC_AGENT_SUBAGENT_MAX_CONCURRENT = previous;
    }
  });

  it('does not replay a persisted running task after a runtime restart', async () => {
    const owner = new AbortController();
    const deps = {
      sessionId: 'restart-session',
      workspaceRoot: workspaceRoot!,
      runSignal: owner.signal,
      streamFn: vi.fn() as never,
      createFsTools: () => fsTools,
      extraTools,
    };
    runNativeChild.mockImplementation(() => new Promise(() => {}));
    const first = buildSubagentTools(deps)[0]! as unknown as TaskTool;
    const started = await first.execute('1', { ...brief, agent_name: 'worker' });
    expect(runNativeChild).toHaveBeenCalledTimes(1);
    const restarted = buildSubagentTools({ ...deps, runSignal: undefined });
    const output = restarted.find((tool) => tool.name === 'task_output')! as unknown as TaskTool;
    const report = await output.execute('2', {
      taskId: started.details.taskId as string,
    });
    expect(report).toMatchObject({
      isError: true,
      details: {
        status: 'orphaned',
        stopReason: 'runtime_restarted',
        report: { status: 'orphaned' },
      },
    });
    // The interrupted task is never re-executed on hydration.
    expect(runNativeChild).toHaveBeenCalledTimes(1);
    owner.abort();
  });

  it('atomically assigns an orphaned task to one resuming runner', async () => {
    const taskId = 'task-orphan-claim';
    mkdirSync(join(workspaceRoot!, '.agent'), { recursive: true });
    writeFileSync(
      join(workspaceRoot!, '.agent', 'tasks.json'),
      JSON.stringify({
        version: 1,
        updatedAt: Date.now(),
        tasks: [
          {
            schemaVersion: 1,
            taskId,
            sessionId: 'claim-session',
            createdAt: Date.now(),
            role: 'worker',
            description: 'resume safely',
            brief: 'Inspect the existing workspace before continuing.',
            status: 'running',
            report: '',
            structuredReport: {
              schemaVersion: 1,
              role: 'worker',
              status: 'running',
              summary: 'running',
              changedFiles: [],
              checks: [],
              risks: [],
              output: '',
            },
            executionCount: 0,
            followUps: [],
            applied: 0,
            workspaceRoot: workspaceRoot,
            budget: { timeoutMs: 60_000, maxProviderTransports: 2, maxFollowUps: 1 },
            providerTransportCount: 1,
            elapsedMs: 12_000,
            artifactPaths: [],
            verificationState: { status: 'pending', checks: [] },
          },
        ],
      }),
      'utf8',
    );
    runNativeChild.mockImplementation(() => new Promise(() => {}));
    const deps = {
      sessionId: 'claim-session',
      workspaceRoot: workspaceRoot!,
      streamFn: vi.fn() as never,
      createFsTools: () => fsTools,
      extraTools,
    };
    const firstTools = buildSubagentTools(deps);
    const secondTools = buildSubagentTools(deps);
    const firstResume = firstTools.find((tool) => tool.name === 'task_resume')! as unknown as TaskTool;
    const secondResume = secondTools.find((tool) => tool.name === 'task_resume')! as unknown as TaskTool;
    await firstResume.execute('1', { taskId });
    expect(runNativeChild.mock.calls[0]![0]).toMatchObject({
      maxProviderTransports: 1,
      timeoutMs: 48_000,
    });
    await expect(secondResume.execute('2', { taskId })).rejects.toThrow(/already being resumed/);
  });

  it('fails a worker before dispatch if isolation fails, without borrowing parent tools', async () => {
    const createFsTools = vi.fn(() => fsTools);
    const task = buildSubagentTools({
      sessionId: 'isolation',
      workspaceRoot,
      streamFn: vi.fn() as never,
      createFsTools,
      createIsolatedWorkspace: async () => {
        throw new Error('private git diagnostic');
      },
    })[0]! as unknown as TaskTool;
    const out = await task.execute('1', { ...brief, agent_name: 'worker', background: false });
    expect(out).toMatchObject({
      isError: true,
      details: { status: 'failed', stopReason: 'worktree_setup_failed' },
    });
    expect(JSON.stringify(out)).not.toContain('private git diagnostic');
    expect(createFsTools).not.toHaveBeenCalled();
    expect(runNativeChild).not.toHaveBeenCalled();
  });

  it('runs a worker in an isolated workspace and merges its result back', async () => {
    const merged = vi.fn(async () => ({
      applied: true,
      changedFiles: ['src/app.ts'],
      conflicts: [],
    }));
    const cleanup = vi.fn();
    const workspaceTool = fakeFs('fs_write');
    const createIsolatedWorkspace = vi.fn(async (taskId: string) => ({
      root: join(workspaceRoot!, '.zhixu', 'worktrees', taskId),
      label: 'isolated',
      tools: [workspaceTool],
      extraTools: [],
      workerTools: [fakeFs('local_terminal')],
      merge: merged,
      cleanup,
    }));
    runNativeChild.mockResolvedValue({
      status: 'completed',
      stopReason: 'stop',
      visibleOutput: JSON.stringify({
        schemaVersion: 1, role: 'worker', status: 'completed', summary: 'Edited app.',
        changedFiles: ['wrong.ts'], checks: ['build passed'], risks: [], output: 'Done.',
      }),
      attemptCount: 1,
      executionCount: 2,
      dispatchedActionCount: 0,
      providerTransportCount: 2,
    });
    const tool = buildSubagentTools({
      sessionId: 'iso-session',
      workspaceRoot: workspaceRoot!,
      streamFn: vi.fn() as never,
      createFsTools: () => fsTools,
      extraTools,
      createIsolatedWorkspace,
    })[0]! as unknown as {
      execute: (
        id: string,
        p: unknown,
      ) => Promise<{ content: { text: string }[]; isError?: boolean }>;
    };
    const result = await tool.execute('1', {
      agent_name: 'worker',
      description: 'fix app',
      prompt: 'Edit src/app.ts.',
    });
    expect(createIsolatedWorkspace).toHaveBeenCalledWith(expect.stringMatching(/^task-/));
    const call = runNativeChild.mock.calls[0]![0] as { allowedToolNames: Set<string> };
    expect(call.allowedToolNames.has('fs_write')).toBe(true);
    expect(call.allowedToolNames.has('local_terminal')).toBe(true);
    expect(merged).toHaveBeenCalledTimes(1);
    expect(cleanup).toHaveBeenCalledWith(true);
    expect(result.isError).toBeUndefined();
    expect(result.content[0]!.text).toContain('Isolated worktree changes merged');
    expect(result).toMatchObject({
      details: { report: { changedFiles: ['src/app.ts'], checks: ['build passed'] } },
    });
    expect(result.content[0]!.text).toContain('src/app.ts');
  });

  it('reports merge conflicts without claiming success and keeps the worktree', async () => {
    const cleanup = vi.fn();
    runNativeChild.mockResolvedValue({
      status: 'completed',
      stopReason: 'stop',
      visibleOutput: 'Edited app.ts.',
      attemptCount: 1,
      executionCount: 1,
      dispatchedActionCount: 0,
      providerTransportCount: 1,
    });
    const tool = buildSubagentTools({
      sessionId: 'conflict-session',
      workspaceRoot: workspaceRoot!,
      streamFn: vi.fn() as never,
      createFsTools: () => fsTools,
      createIsolatedWorkspace: async (taskId: string) => ({
        root: join(workspaceRoot!, '.zhixu', 'worktrees', taskId),
        label: 'isolated',
        tools: [fakeFs('fs_write')],
        merge: async () => ({
          applied: false,
          changedFiles: [],
          conflicts: ['src/app.ts'],
          error: 'patch failed',
        }),
        cleanup,
      }),
    })[0]! as unknown as {
      execute: (id: string, p: unknown) => Promise<{ content: { text: string }[] }>;
    };
    const result = await tool.execute('1', {
      agent_name: 'worker',
      description: 'fix app',
      prompt: 'Edit src/app.ts.',
    });
    expect(result).toMatchObject({ isError: true, details: { status: 'failed', stopReason: 'worktree_merge_conflict' } });
    expect(result.content[0]!.text).toContain('NOT merged');
    expect(result.content[0]!.text).toContain('src/app.ts');
    expect(cleanup).not.toHaveBeenCalled();
  });

  it('preserves a negative verification report after a normal model stop', async () => {
    runNativeChild.mockResolvedValue({
      status: 'completed', stopReason: 'stop', executionCount: 1, providerTransportCount: 1,
      attemptCount: 1, dispatchedActionCount: 0,
      visibleOutput: JSON.stringify({ schemaVersion: 1, role: 'verifier', status: 'failed',
        summary: 'Build failed', checks: ['build failed'], changedFiles: [], risks: [], output: 'Missing export' }),
    });
    const tools = buildSubagentTools({
      sessionId: 'negative-review', workspaceRoot: workspaceRoot!, streamFn: vi.fn() as never,
      createFsTools: () => [fakeFs('code_diagnostics'), fakeFs('code_apply_fix')],
    });
    const task = tools[0]! as unknown as TaskTool;
    const started = await task.execute('launch', { agent_name: 'verifier', description: 'review', prompt: 'Check build', background: true });
    const output = tools.find(t => t.name === 'task_output')! as unknown as TaskTool;
    const result = await output.execute('wait', { taskId: started.details.taskId, waitMs: 1000 });
    expect(result).toMatchObject({ isError: true, details: { status: 'failed', verificationState: { status: 'failed' } } });
    const opts = runNativeChild.mock.calls[0]![0] as { allowedToolNames: Set<string> };
    expect([...opts.allowedToolNames]).toEqual(['code_diagnostics']);
  });

  it('links a foreground child to both parent and tool cancellation', async () => {
    for (const cancel of ['parent', 'tool']) {
      const parent = new AbortController();
      const call = new AbortController();
      const tools = registry(parent.signal);
      runNativeChild.mockImplementationOnce(
        ({ abortSignal }: { abortSignal: AbortSignal }) =>
          new Promise((resolve) => {
            abortSignal.addEventListener(
              'abort',
              () =>
                resolve({
                  ...completed,
                  status: 'cancelled',
                  stopReason: 'cancelled',
                }),
              { once: true },
            );
          }),
      );
      const pending = tools.task.execute('1', { ...brief, background: false }, call.signal);
      (cancel === 'parent' ? parent : call).abort();
      expect(runNativeChild.mock.calls.at(-1)![0].abortSignal.aborted).toBe(true);
      expect(await pending).toMatchObject({ isError: true, details: { status: 'cancelled' } });
    }
  });

  it('never presents an earlier success as the result of a failed follow-up', async () => {
    runNativeChild.mockResolvedValueOnce(completed).mockRejectedValueOnce(new Error('failure'));
    const tools = registry();
    const { taskId } = (await tools.task.execute('1', brief)).details;
    await tools.task_output.execute('2', { taskId, waitMs: 1000 });
    await tools.task_append.execute('3', { taskId, prompt: 'Check the final file.' });
    const result = await tools.task_output.execute('4', { taskId, waitMs: 1000 });
    expect(result).toMatchObject({ isError: true, details: { status: 'failed', output: '' } });
  });

  it('settles child failures and blocks implicit retries', async () => {
    runNativeChild.mockRejectedValueOnce(new Error('provider detail'));
    const tools = registry();
    const { taskId } = (await tools.task.execute('1', brief)).details;
    const out = await tools.task_output.execute('2', { taskId, waitMs: 1000 });
    expect(out).toMatchObject({ isError: true, details: { status: 'failed' } });
    expect(JSON.stringify(out)).not.toContain('provider detail');
    await expect(tools.task_append.execute('3', { taskId, prompt: 'Again.' })).rejects.toThrow(
      /Only running/,
    );
  });
});
