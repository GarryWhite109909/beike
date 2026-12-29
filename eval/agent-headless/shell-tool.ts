/** Eval-only shell tool. Not imported by the product runtime. */
import { spawn, type ChildProcess } from 'node:child_process';
import path from 'node:path';
import { Type, type Static } from 'typebox';
import type { AgentTool } from '@earendil-works/pi-agent-core';
import { defineToolContract } from '@/lib/agent/runtime/tool-contract';

const DEFAULT_TIMEOUT_MS = 120_000;
const MAX_TIMEOUT_MS = 600_000;
const MAX_OUTPUT_CHARS = 24_000;
const MAX_CAPTURE_CHARS = 1_000_000;

const ShellParams = Type.Object({
  command: Type.String({
    minLength: 1,
    maxLength: 20_000,
    description: 'Shell command to run in the workspace.',
  }),
  cwd: Type.Optional(
    Type.String({
      maxLength: 400,
      description: 'Workspace-relative working directory. Defaults to the workspace root.',
    }),
  ),
  timeoutMs: Type.Optional(
    Type.Integer({
      minimum: 1_000,
      maximum: MAX_TIMEOUT_MS,
      description: 'Kill the command after this many milliseconds. Default 120000.',
    }),
  ),
});

export interface HeadlessCommandOptions {
  cwd: string;
  timeoutMs?: number;
  signal?: AbortSignal;
  env?: NodeJS.ProcessEnv;
}

export interface HeadlessCommandResult {
  exitCode: number | null;
  signal: NodeJS.Signals | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
  aborted: boolean;
  truncated: boolean;
  durationMs: number;
  error?: string;
}

function shellInvocation(command: string): { file: string; args: string[] } {
  if (process.platform === 'win32') {
    const systemRoot = process.env.SystemRoot ?? 'C:\\Windows';
    const powershell = path.join(
      systemRoot,
      'System32',
      'WindowsPowerShell',
      'v1.0',
      'powershell.exe',
    );
    return {
      file: powershell,
      args: [
        '-NoLogo',
        '-NoProfile',
        '-NonInteractive',
        '-ExecutionPolicy',
        'Bypass',
        '-Command',
        command,
      ],
    };
  }
  return { file: '/bin/sh', args: ['-c', command] };
}

/** Keep only runtime basics; provider keys and app configuration never reach eval commands. */
function sanitizedEnv(extra?: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const keep = [
    'PATH',
    'PATHEXT',
    'SystemRoot',
    'WINDIR',
    'ComSpec',
    'SystemDrive',
    'ProgramData',
    'ProgramFiles',
    'ProgramFiles(x86)',
    'TEMP',
    'TMP',
    'USERPROFILE',
    'HOME',
    'LOCALAPPDATA',
    'APPDATA',
    'LANG',
    'LC_ALL',
    'TERM',
    'SHELL',
  ];
  const env: NodeJS.ProcessEnv = { NODE_ENV: 'production', CI: '1', NO_COLOR: '1' };
  for (const name of keep) {
    const value = process.env[name];
    if (value !== undefined) env[name] = value;
  }
  if (!env.PATH) {
    env.PATH = process.platform === 'win32' ? process.env.Path : '/usr/local/bin:/usr/bin:/bin';
  }
  if (extra) Object.assign(env, extra);
  return env;
}

function killTree(child: ChildProcess): void {
  const pid = child.pid;
  if (!pid) return;
  if (process.platform === 'win32') {
    const taskkill = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'taskkill.exe');
    const killer = spawn(taskkill, ['/PID', String(pid), '/T', '/F'], {
      windowsHide: true,
      stdio: 'ignore',
    });
    killer.on('error', () => child.kill());
    killer.on('close', () => {
      if (child.exitCode === null) child.kill();
    });
    return;
  }
  try {
    process.kill(-pid, 'SIGKILL');
  } catch {
    child.kill('SIGKILL');
  }
}

function appendCapped(current: string, chunk: string): { value: string; truncated: boolean } {
  if (current.length >= MAX_CAPTURE_CHARS) return { value: current, truncated: true };
  const next = current + chunk;
  if (next.length <= MAX_CAPTURE_CHARS) return { value: next, truncated: false };
  return { value: next.slice(0, MAX_CAPTURE_CHARS), truncated: true };
}

function clipOutput(value: string): string {
  return value.length > MAX_OUTPUT_CHARS
    ? value.slice(0, MAX_OUTPUT_CHARS) + '\n[output truncated]'
    : value;
}

export function runHeadlessCommand(
  command: string,
  options: HeadlessCommandOptions,
): Promise<HeadlessCommandResult> {
  const startedAt = Date.now();
  const timeoutMs = Math.min(
    MAX_TIMEOUT_MS,
    Math.max(1_000, Math.floor(options.timeoutMs ?? DEFAULT_TIMEOUT_MS)),
  );
  if (options.signal?.aborted) {
    return Promise.resolve({
      exitCode: null,
      signal: null,
      stdout: '',
      stderr: '',
      timedOut: false,
      aborted: true,
      truncated: false,
      durationMs: 0,
      error: 'aborted before start',
    });
  }
  const { file, args } = shellInvocation(command);
  return new Promise((resolve) => {
    let settled = false;
    let timedOut = false;
    let aborted = false;
    let truncated = false;
    let stdout = '';
    let stderr = '';
    let child: ChildProcess;
    try {
      child = spawn(file, args, {
        cwd: options.cwd,
        env: sanitizedEnv(options.env),
        windowsHide: true,
        detached: process.platform !== 'win32',
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch (error) {
      resolve({
        exitCode: null,
        signal: null,
        stdout: '',
        stderr: '',
        timedOut: false,
        aborted: false,
        truncated: false,
        durationMs: Date.now() - startedAt,
        error: error instanceof Error ? error.message : String(error),
      });
      return;
    }

    const finish = (exitCode: number | null, signal: NodeJS.Signals | null, error?: string) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      options.signal?.removeEventListener('abort', onAbort);
      resolve({
        exitCode,
        signal,
        stdout,
        stderr,
        timedOut,
        aborted,
        truncated,
        durationMs: Date.now() - startedAt,
        ...(error ? { error } : {}),
      });
    };
    const timer = setTimeout(() => {
      timedOut = true;
      killTree(child);
    }, timeoutMs);
    const onAbort = () => {
      aborted = true;
      killTree(child);
    };
    options.signal?.addEventListener('abort', onAbort, { once: true });

    child.stdout?.on('data', (chunk: Buffer) => {
      const next = appendCapped(stdout, chunk.toString('utf8'));
      stdout = next.value;
      truncated ||= next.truncated;
    });
    child.stderr?.on('data', (chunk: Buffer) => {
      const next = appendCapped(stderr, chunk.toString('utf8'));
      stderr = next.value;
      truncated ||= next.truncated;
    });
    child.on('error', (error) => finish(null, null, error.message));
    child.on('close', (code, signal) => finish(code, signal));
  });
}

export function buildHeadlessShellTool(deps: { workspaceRoot: string }): AgentTool {
  const root = path.resolve(deps.workspaceRoot);
  const tool: AgentTool<typeof ShellParams, unknown> = {
    name: 'shell',
    label: 'Run shell command',
    description:
      'Run a non-interactive shell command inside the workspace (PowerShell on Windows, /bin/sh on macOS/Linux). Use it to build, test, and inspect files. Returns the exit code, duration, stdout, and stderr.',
    parameters: ShellParams,
    executionMode: 'sequential',
    execute: async (_id, params: Static<typeof ShellParams>, signal) => {
      let cwd = root;
      if (params.cwd) {
        const resolved = path.resolve(root, params.cwd);
        if (resolved !== root && !resolved.startsWith(root + path.sep)) {
          throw new Error('cwd must stay inside the workspace.');
        }
        cwd = resolved;
      }
      const result = await runHeadlessCommand(params.command, {
        cwd,
        timeoutMs: params.timeoutMs ?? DEFAULT_TIMEOUT_MS,
        signal,
      });
      const header = [
        `exit_code: ${result.exitCode === null ? 'null' : String(result.exitCode)}`,
        `duration_ms: ${result.durationMs}`,
        ...(result.timedOut ? ['timed_out: true'] : []),
        ...(result.aborted ? ['aborted: true'] : []),
        ...(result.error ? [`error: ${result.error}`] : []),
        ...(result.truncated ? ['output_truncated: true'] : []),
      ].join('\n');
      const body = [
        header,
        `stdout:\n${result.stdout.trim() ? clipOutput(result.stdout) : '(empty)'}`,
        `stderr:\n${result.stderr.trim() ? clipOutput(result.stderr) : '(empty)'}`,
      ].join('\n\n');
      return {
        content: [{ type: 'text' as const, text: body }],
        details: { ...result, cwd },
      };
    },
  };
  return defineToolContract(tool as unknown as AgentTool, {
    readOnly: false,
    destructive: true,
    sideEffectScope: 'system',
    permission: {
      reason: 'Run a shell command for a headless evaluation task',
      riskLevel: 'high',
      needsApproval: false,
    },
    timeoutMs: MAX_TIMEOUT_MS + 20_000,
    cancellation: 'supported',
  }) as unknown as AgentTool;
}
