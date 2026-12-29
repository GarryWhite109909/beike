/**
 * Headless coding-agent evaluation runner.
 *
 * Usage:
 *   EVAL_MODEL=<provider:model> pnpm eval:agent-headless --suite eval/agent-headless/example-suite.json --runs 3
 *   pnpm eval:agent-headless --suite <suite.json> --model <provider:model> --only <task-id> --out <dir>
 *
 * Each attempt gets a fresh workspace copied from the task's seedDir, runs the
 * production agent kernel with the production workspace tools, executes the
 * task's verification commands, and writes result.json / summary.json / report.md.
 */
import { cp, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { createCallLlmStreamFn } from '@/lib/agent/runtime/stream-fn';
import { resolveEvalModel } from '../shared/resolve-model';
import { createRunDir } from '../shared/run-dir';
import {
  executeHeadlessAttempt,
  type HeadlessAttemptResult,
  type HeadlessTask,
  type HeadlessVerifyCommand,
} from './harness';

interface Suite {
  name: string;
  tasks: HeadlessTask[];
}

interface CliOptions {
  suitePath: string;
  outDir?: string;
  runs: number;
  model?: string;
  only?: string;
}

interface TaskSummary {
  taskId: string;
  runs: number;
  passed: number;
  passRate: number;
  anyPass: boolean;
  avgDurationMs: number;
  avgTotalTokens: number;
  avgCacheReadTokens: number;
  avgCacheWriteTokens: number;
  avgCost: number;
  avgAssistantTurns: number;
  toolErrors: number;
  failures: string[];
}

const USAGE = [
  'Usage: pnpm eval:agent-headless --suite <suite.json> [options]',
  '',
  'Options:',
  '  --suite <path>    Task suite JSON (required)',
  '  --model <id>      Model string, e.g. provider:model (overrides EVAL_MODEL)',
  '  --runs <n>        Attempts per task (default 1)',
  '  --out <dir>       Output directory (default eval/agent-headless/results/<model>/<timestamp>)',
  '  --only <taskId>   Run only one task from the suite',
  '  --help            Show this help',
].join('\n');

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
}

function parsePositiveInt(value: string, label: string): number {
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 1) {
    throw new Error(`${label} must be a positive integer, got ${JSON.stringify(value)}`);
  }
  return parsed;
}

function parseCli(argv: string[]): CliOptions | 'help' {
  const options: CliOptions = { suitePath: '', runs: 1 };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]!;
    if (arg === '--help' || arg === '-h') return 'help';
    const eq = arg.indexOf('=');
    const flag = eq === -1 ? arg : arg.slice(0, eq);
    const inline = eq === -1 ? undefined : arg.slice(eq + 1);
    const next = () => {
      if (inline !== undefined) return inline;
      index += 1;
      const value = argv[index];
      if (value === undefined) throw new Error(`Missing value for ${flag}`);
      return value;
    };
    switch (flag) {
      case '--suite':
        options.suitePath = next();
        break;
      case '--out':
        options.outDir = next();
        break;
      case '--model':
        options.model = next();
        break;
      case '--only':
        options.only = next();
        break;
      case '--runs':
        options.runs = parsePositiveInt(next(), '--runs');
        break;
      default:
        throw new Error(`Unknown option: ${flag}`);
    }
  }
  if (!options.suitePath) throw new Error('--suite is required');
  return options;
}

function parseVerify(raw: unknown, taskId: string): HeadlessVerifyCommand[] {
  if (raw === undefined) return [];
  if (!Array.isArray(raw)) throw new Error(`Task ${taskId}: verify must be an array`);
  return raw.map((entry, index) => {
    const record = asRecord(entry);
    if (typeof record.command !== 'string' || !record.command.trim()) {
      throw new Error(`Task ${taskId}: verify[${index}].command must be a nonempty string`);
    }
    const timeoutMs =
      record.timeoutMs === undefined
        ? undefined
        : parsePositiveInt(String(record.timeoutMs), `Task ${taskId} verify[${index}].timeoutMs`);
    return {
      command: record.command,
      ...(timeoutMs !== undefined ? { timeoutMs } : {}),
    };
  });
}

async function loadSuite(suitePath: string): Promise<Suite> {
  const absolute = path.resolve(suitePath);
  const suiteDir = path.dirname(absolute);
  let raw: unknown;
  try {
    raw = JSON.parse(await readFile(absolute, 'utf8'));
  } catch (error) {
    throw new Error(
      `Cannot read suite ${absolute}: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  const record = asRecord(raw);
  if (!Array.isArray(record.tasks) || record.tasks.length === 0) {
    throw new Error('Suite must contain a non-empty tasks array');
  }
  const seen = new Set<string>();
  const tasks: HeadlessTask[] = [];
  for (const [index, entry] of record.tasks.entries()) {
    const item = asRecord(entry);
    const id = typeof item.id === 'string' ? item.id.trim() : '';
    const prompt = typeof item.prompt === 'string' ? item.prompt.trim() : '';
    if (!id) throw new Error(`tasks[${index}].id must be a nonempty string`);
    if (!prompt) throw new Error(`Task ${id}: prompt must be a nonempty string`);
    if (seen.has(id)) throw new Error(`Duplicate task id: ${id}`);
    seen.add(id);
    let seedDir: string | undefined;
    if (item.seedDir !== undefined) {
      if (typeof item.seedDir !== 'string' || !item.seedDir.trim()) {
        throw new Error(`Task ${id}: seedDir must be a nonempty string`);
      }
      seedDir = path.resolve(suiteDir, item.seedDir);
      const info = await stat(seedDir).catch(() => undefined);
      if (!info?.isDirectory())
        throw new Error(`Task ${id}: seedDir is not a directory: ${seedDir}`);
    }
    const timeoutMs =
      item.timeoutMs === undefined
        ? undefined
        : parsePositiveInt(String(item.timeoutMs), `Task ${id} timeoutMs`);
    const maxProviderTransports =
      item.maxProviderTransports === undefined
        ? undefined
        : parsePositiveInt(String(item.maxProviderTransports), `Task ${id} maxProviderTransports`);
    tasks.push({
      id,
      prompt,
      ...(seedDir ? { seedDir } : {}),
      verify: parseVerify(item.verify, id),
      ...(timeoutMs !== undefined ? { timeoutMs } : {}),
      ...(maxProviderTransports !== undefined ? { maxProviderTransports } : {}),
    });
  }
  return {
    name:
      typeof record.name === 'string' && record.name.trim()
        ? record.name.trim()
        : path.basename(absolute),
    tasks,
  };
}

function safeName(value: string): string {
  return value.replace(/[^a-zA-Z0-9._-]+/g, '_');
}

function average(values: number[]): number {
  if (values.length === 0) return 0;
  return Math.round(values.reduce((sum, value) => sum + value, 0) / values.length);
}

function summarizeTask(task: HeadlessTask, attempts: HeadlessAttemptResult[]): TaskSummary {
  const passed = attempts.filter((attempt) => attempt.passed).length;
  const failures: string[] = [];
  attempts.forEach((attempt, index) => {
    if (attempt.passed) return;
    const failedChecks = attempt.verification
      .filter((check) => !check.passed)
      .map((check) => check.command);
    failures.push(
      `#${index + 1}: ${attempt.status}/${attempt.stopReason}` +
        (failedChecks.length ? `; failed checks: ${failedChecks.join(', ')}` : ''),
    );
  });
  return {
    taskId: task.id,
    runs: attempts.length,
    passed,
    passRate: attempts.length === 0 ? 0 : passed / attempts.length,
    anyPass: passed > 0,
    avgDurationMs: average(attempts.map((attempt) => attempt.durationMs)),
    avgTotalTokens: average(attempts.map((attempt) => attempt.usage.totalTokens)),
    avgCacheReadTokens: average(attempts.map((attempt) => attempt.usage.cacheRead)),
    avgCacheWriteTokens: average(attempts.map((attempt) => attempt.usage.cacheWrite)),
    avgCost:
      attempts.length === 0
        ? 0
        : attempts.reduce((sum, attempt) => sum + (attempt.usage.cost?.total ?? 0), 0) /
          attempts.length,
    avgAssistantTurns: average(attempts.map((attempt) => attempt.assistantTurns)),
    toolErrors: attempts.reduce((sum, attempt) => sum + attempt.toolErrorCount, 0),
    failures,
  };
}

function renderReport(input: {
  suiteName: string;
  model: string;
  runs: number;
  startedAt: string;
  finishedAt: string;
  summaries: TaskSummary[];
  totalPassed: number;
  totalAttempts: number;
}): string {
  const lines = [
    `# Agent headless evaluation: ${input.suiteName}`,
    '',
    `- Model: \`${input.model}\``,
    `- Runs per task: ${input.runs}`,
    `- Window: ${input.startedAt} → ${input.finishedAt}`,
    `- Overall: ${input.totalPassed}/${input.totalAttempts} attempts passed`,
    '',
    '| Task | Runs | Passed | Pass rate | Any pass | Avg duration (ms) | Avg tokens | Cache read | Cache write | Avg cost | Tool errors | Avg turns |',
    '| --- | ---: | ---: | ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |',
    ...input.summaries.map(
      (summary) =>
        `| ${summary.taskId} | ${summary.runs} | ${summary.passed} | ${(summary.passRate * 100).toFixed(0)}% | ${summary.anyPass ? 'yes' : 'no'} | ${summary.avgDurationMs} | ${summary.avgTotalTokens} | ${summary.avgCacheReadTokens} | ${summary.avgCacheWriteTokens} | ${summary.avgCost.toFixed(6)} | ${summary.toolErrors} | ${summary.avgAssistantTurns} |`,
    ),
    '',
    'A run passes when the agent finishes with status `completed` and every verify command exits 0.',
    'Cache and cost values come from the provider usage payload. A provider that omits them reports zero and should be called out in comparisons.',
    'Tasks without verify commands count as passed on completion alone, so prefer suites with explicit checks.',
    '',
  ];
  const failed = input.summaries.filter((summary) => summary.failures.length > 0);
  if (failed.length > 0) {
    lines.push('## Failures', '');
    for (const summary of failed) {
      lines.push(`- **${summary.taskId}**: ${summary.failures.join('; ')}`);
    }
    lines.push('');
  }
  return lines.join('\n');
}

async function main(): Promise<void> {
  let options: CliOptions | 'help';
  try {
    options = parseCli(process.argv.slice(2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    console.error(USAGE);
    process.exitCode = 1;
    return;
  }
  if (options === 'help') {
    console.log(USAGE);
    return;
  }

  const suite = await loadSuite(options.suitePath);
  const selected = options.only
    ? suite.tasks.filter((task) => task.id === options.only)
    : suite.tasks;
  if (selected.length === 0) {
    throw new Error(`No task matches --only ${options.only ?? ''}`.trim());
  }

  const modelString = options.model ?? process.env.EVAL_MODEL ?? process.env.DEFAULT_MODEL;
  if (!modelString) {
    throw new Error(
      'No model configured: pass --model <provider:model> or set EVAL_MODEL (or DEFAULT_MODEL).',
    );
  }
  if (options.model) process.env.EVAL_MODEL = options.model;
  const resolved = await resolveEvalModel('EVAL_MODEL', modelString);
  const streamFn = createCallLlmStreamFn({
    languageModel: resolved.model,
    supportsToolImages: resolved.modelInfo?.capabilities?.vision === true,
    ...(resolved.thinkingConfig ? { thinkingConfig: resolved.thinkingConfig } : {}),
    source: 'eval-agent-headless',
  });

  const outRoot = options.outDir
    ? path.resolve(options.outDir)
    : createRunDir(path.resolve('eval/agent-headless/results'), modelString);
  await mkdir(outRoot, { recursive: true });
  const startedAt = new Date().toISOString();
  const outcomes: Array<{ taskId: string; attempt: number; result: HeadlessAttemptResult }> = [];

  for (const task of selected) {
    for (let attempt = 1; attempt <= options.runs; attempt += 1) {
      const runDir = path.join(outRoot, 'runs', safeName(task.id), `run-${attempt}`);
      const workspace = path.join(runDir, 'workspace');
      await rm(runDir, { recursive: true, force: true });
      await mkdir(workspace, { recursive: true });
      if (task.seedDir) {
        await cp(task.seedDir, workspace, { recursive: true });
      }
      const result = await executeHeadlessAttempt({
        task,
        workspaceRoot: workspace,
        streamFn,
        modelLabel: modelString,
      });
      await writeFile(
        path.join(runDir, 'result.json'),
        JSON.stringify(result, null, 2) + '\n',
        'utf8',
      );
      outcomes.push({ taskId: task.id, attempt, result });
      console.log(
        `[${task.id} #${attempt}] ${result.status}${result.passed ? ' passed' : ' failed'} ` +
          `(${result.durationMs}ms, ${result.usage.totalTokens} tokens, ${result.toolCalls.length} tool calls)`,
      );
    }
  }

  const finishedAt = new Date().toISOString();
  const summaries = selected.map((task) =>
    summarizeTask(
      task,
      outcomes.filter((outcome) => outcome.taskId === task.id).map((outcome) => outcome.result),
    ),
  );
  const totalAttempts = outcomes.length;
  const totalPassed = outcomes.filter((outcome) => outcome.result.passed).length;
  const summary = {
    evaluationVersion: 2,
    suite: suite.name,
    model: modelString,
    runsPerTask: options.runs,
    startedAt,
    finishedAt,
    outputDir: outRoot,
    totals: { attempts: totalAttempts, passed: totalPassed },
    tasks: summaries,
  };
  await writeFile(
    path.join(outRoot, 'summary.json'),
    JSON.stringify(summary, null, 2) + '\n',
    'utf8',
  );
  await writeFile(
    path.join(outRoot, 'report.md'),
    renderReport({
      suiteName: suite.name,
      model: modelString,
      runs: options.runs,
      startedAt,
      finishedAt,
      summaries,
      totalPassed,
      totalAttempts,
    }),
    'utf8',
  );
  console.log(`Overall: ${totalPassed}/${totalAttempts} attempts passed`);
  console.log(`Report: ${path.join(outRoot, 'report.md')}`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
