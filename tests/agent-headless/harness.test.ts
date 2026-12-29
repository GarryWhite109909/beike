import { createAssistantMessageEventStream, type AssistantMessage } from '@earendil-works/pi-ai';
import type { StreamFn } from '@earendil-works/pi-agent-core';
import { mkdtempSync, rmSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { executeHeadlessAttempt } from '@/eval/agent-headless/harness';
import { runHeadlessCommand } from '@/eval/agent-headless/shell-tool';

const usage = (input: number, output: number) => ({
  input,
  output,
  cacheRead: 0,
  cacheWrite: 0,
  totalTokens: input + output,
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
});

function assistant(
  content: AssistantMessage['content'],
  stopReason: AssistantMessage['stopReason'] = 'stop',
  tokenUsage = usage(0, 0),
): AssistantMessage {
  return {
    role: 'assistant',
    content,
    api: 'test',
    provider: 'test',
    model: 'test-model',
    usage: tokenUsage,
    stopReason,
    timestamp: Date.now(),
  };
}

function text(value: string, tokenUsage = usage(0, 0)) {
  return assistant([{ type: 'text', text: value }], 'stop', tokenUsage);
}

function toolCall(
  id: string,
  name: string,
  args: Record<string, unknown>,
  tokenUsage = usage(0, 0),
) {
  return assistant([{ type: 'toolCall', id, name, arguments: args }], 'toolUse', tokenUsage);
}

function scriptedStream(queue: AssistantMessage[]): StreamFn {
  const messages = [...queue];
  return ((_model, _context) => {
    const stream = createAssistantMessageEventStream();
    const message = messages.shift() ?? text('unexpected transport');
    queueMicrotask(() => {
      stream.push({
        type: 'done',
        reason: message.stopReason as 'stop' | 'length' | 'toolUse',
        message,
      });
    });
    return stream;
  }) as StreamFn;
}

async function writeVerify(workspace: string, file: string, expected: string) {
  await writeFile(
    join(workspace, 'verify.mjs'),
    [
      "import { readFileSync } from 'node:fs';",
      `const actual = readFileSync(${JSON.stringify(file)}, 'utf8').trim();`,
      `if (actual !== ${JSON.stringify(expected)}) {`,
      "  console.error('unexpected content: ' + JSON.stringify(actual));",
      '  process.exit(1);',
      '}',
      "console.log('ok');",
      '',
    ].join('\n'),
    'utf8',
  );
}

describe('headless agent evaluation harness', () => {
  let workspace: string;
  beforeEach(async () => {
    workspace = mkdtempSync(join(tmpdir(), 'zhixu-headless-'));
    await mkdir(workspace, { recursive: true });
  });
  afterEach(() => {
    rmSync(workspace, { recursive: true, force: true });
  });

  it('runs the production workspace tools, records metrics and verifies the result', async () => {
    await writeVerify(workspace, 'answer.txt', '42');
    const result = await executeHeadlessAttempt({
      task: {
        id: 'write-answer',
        prompt: 'Create answer.txt containing 42 and run node verify.mjs.',
        verify: [{ command: 'node verify.mjs' }],
      },
      workspaceRoot: workspace,
      modelLabel: 'test:model',
      streamFn: scriptedStream([
        toolCall('call-1', 'fs_write', { path: 'answer.txt', content: '42\n' }, usage(10, 5)),
        text('Created answer.txt with 42.', usage(20, 4)),
      ]),
    });

    expect(result).toMatchObject({
      taskId: 'write-answer',
      modelLabel: 'test:model',
      status: 'completed',
      stopReason: 'stop',
      passed: true,
      assistantTurns: 2,
      providerTransportCount: 2,
      executionCount: 1,
      usage: { input: 30, output: 9, totalTokens: 39 },
    });
    expect(result.toolCalls).toHaveLength(1);
    expect(result.toolCalls[0]).toMatchObject({ name: 'fs_write', isError: false });
    expect(result.changedFiles).toEqual(['answer.txt']);
    expect(result.changes).toEqual([{ path: 'answer.txt', change: 'added' }]);
    expect(result.verification).toHaveLength(1);
    expect(result.verification[0]).toMatchObject({
      command: 'node verify.mjs',
      passed: true,
      exitCode: 0,
    });
    expect(result.finalOutput).toContain('Created answer.txt with 42.');
    expect(result.transcript.some((entry) => entry.role === 'toolResult')).toBe(true);
    expect(
      result.transcript.some(
        (entry) => entry.role === 'assistant' && entry.toolCalls?.[0]?.name === 'fs_write',
      ),
    ).toBe(true);
    expect(await readFile(join(workspace, 'answer.txt'), 'utf8')).toBe('42\n');
  });

  it('executes the headless shell tool inside the workspace', async () => {
    await writeFile(
      join(workspace, 'write-shell.mjs'),
      "import { writeFileSync } from 'node:fs';\nwriteFileSync('shell.txt', 'from-shell');\n",
      'utf8',
    );
    await writeVerify(workspace, 'shell.txt', 'from-shell');
    const result = await executeHeadlessAttempt({
      task: {
        id: 'shell-write',
        prompt: 'Run the write script and verify the result.',
        verify: [{ command: 'node verify.mjs' }],
      },
      workspaceRoot: workspace,
      modelLabel: 'test:model',
      streamFn: scriptedStream([
        toolCall('call-1', 'shell', { command: 'node write-shell.mjs' }),
        text('Ran the shell command.'),
      ]),
    });

    expect(result).toMatchObject({ status: 'completed', passed: true });
    expect(result.toolCalls[0]).toMatchObject({ name: 'shell', isError: false });
    expect(result.changedFiles).toContain('shell.txt');
    expect(result.changes).toContainEqual({ path: 'shell.txt', change: 'added' });
  });

  it('stops at the provider transport budget and records a failed attempt', async () => {
    const looping = Array.from({ length: 6 }, (_, index) =>
      toolCall(`call-${index}`, 'fs_list', { path: '.' }),
    );
    const result = await executeHeadlessAttempt({
      task: {
        id: 'budget',
        prompt: 'Keep listing files.',
        maxProviderTransports: 2,
      },
      workspaceRoot: workspace,
      modelLabel: 'test:model',
      streamFn: scriptedStream(looping),
    });

    expect(result.status).toBe('exhausted');
    expect(result.stopReason).toBe('native_provider_transport_budget');
    expect(result.passed).toBe(false);
    expect(result.providerTransportCount).toBe(2);
    expect(result.toolCalls.length).toBeGreaterThan(0);
  });

  it('times out and kills a long-running command', async () => {
    await writeFile(join(workspace, 'slow.mjs'), 'setTimeout(() => {}, 5000);\n', 'utf8');
    const result = await runHeadlessCommand('node slow.mjs', {
      cwd: workspace,
      timeoutMs: 1_000,
    });
    expect(result.timedOut).toBe(true);
    expect(result.durationMs).toBeLessThan(4_000);
  });
});
