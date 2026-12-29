import { readFileSync, writeFileSync } from 'node:fs';
import { it, expect } from 'vitest';
import { buildAgent } from '@/lib/agent/runtime/build-agent';
import { createCallLlmStreamFn } from '@/lib/agent/runtime/stream-fn';
import { getModel } from '@/lib/ai/providers';
import { buildWorkPrompt } from '@/lib/server/agent-runtime/runner-contract';
import { buildFileRevisionTools, prepareWorkFile } from '@/lib/server/agent-runtime/publish-file';
import { restoreWorkspace, workspaceHint } from '@/lib/server/agent-runtime/workspace-file';
import { desktopVerifierAvailable } from '@/lib/server/agent-runtime/desktop-verify';
import { verifyHtml } from '@/lib/server/agent-runtime/work-file-checks';
import { timer, timerChecks } from './_timer-fixture';

// Explicit opt-in only. Use an isolated in-memory event log and the four file tools.
// Keep provider credentials, generated text, and the full transcript out of the report.
it.runIf(process.env.ZHIXU_LIVE_FLASH === '1')(
  'live Flash repairs a timer from a saved checkpoint',
  async () => {
    expect(desktopVerifierAvailable()).toBe(true);
    const f = await timer();
    const deadline = AbortSignal.timeout(150000);
    const modelId = 'deepseek-flash';
    const requests: number[] = [];
    const tools = [f.write, f.publish, ...buildFileRevisionTools('s', f.store, f.flush)];
    const start = Date.now();
    const { model } = getModel({
      providerId: 'deepseek',
      modelId,
      apiKey: readFileSync('key.txt', 'utf8').trim(),
      baseUrl: 'https://api.deepseek.com/v1',
      fetchImpl: async (input, init) => {
        const url = new URL(input instanceof Request ? input.url : String(input));
        if (url.origin !== 'https://api.deepseek.com' || requests.length >= 16 || deadline.aborted)
          throw Error('Outside evaluation budget or endpoint');
        const body = JSON.parse(String(init?.body));
        if (body.model !== modelId) throw Error('Unexpected model');
        requests.push(0);
        const response = await fetch(input, { ...init, redirect: 'error' });
        requests[requests.length - 1] = response.status;
        return response;
      },
    });
    const steps: string[] = [];
    let hint = '',
      key = '',
      href = '',
      linked = false,
      tokens = 0,
      turns = 0;
    const basePrompt = buildWorkPrompt({}, false);
    const invoke = createCallLlmStreamFn({
      languageModel: model,
      source: 'agent-runtime',
      maxOutputTokens: 3000,
      abortSignal: deadline,
    });
    const agent = buildAgent({
      systemPrompt: basePrompt,
      tools,
      allowedToolNames: new Set(tools.map((t) => t.name)),
      streamFn: (driver, context, options) =>
        invoke(driver, { ...context, systemPrompt: basePrompt + hint }, options),
      toolTimeoutMs: 60000,
    });
    deadline.addEventListener('abort', () => agent.abort(), { once: true });
    const calls = new Map<string, string>();
    agent.subscribe((event) => {
      if (event.type !== 'message_end') return;
      const m = event.message;
      f.add(structuredClone(m));
      hint = workspaceHint(hint, m);
      if (m.role === 'assistant') {
        turns++;
        tokens += m.usage.totalTokens;
        for (const c of m.content) {
          if (c.type === 'toolCall') {
            const action = c.arguments?.action;
            calls.set(
              c.id,
              c.name === 'workspace_file' &&
                typeof action === 'string' &&
                /^(resume|list|read|edit|verify|checkpoint|save)$/.test(action)
                ? action
                : c.name,
            );
          }
          if (c.type === 'text' && href && c.text.includes(href)) linked = true;
        }
        if (m.stopReason === 'error' || m.stopReason === 'aborted') steps.push(m.stopReason);
        if (turns >= 16) agent.abort();
      }
      if (m.role === 'toolResult') {
        const details = m.details as { report?: { status: string }; key?: string; href?: string };
        const action = calls.get(m.toolCallId);
        const errorText = m.content
          .flatMap((part) => (part.type === 'text' ? [part.text] : []))
          .join(' ');
        const category =
          [
            'Unknown project',
            'pattern',
            'Missing workspace',
            'Pin checks',
            'Supply the project',
            'Use project',
            'filename',
            'not pinned',
            'validation',
            'Invalid',
            'checks',
            'reference',
            'version',
          ].find((reason) => errorText.includes(reason)) ?? 'other';
        steps.push(
          (action ?? 'unknown') +
            (m.isError
              ? ' tool error ' + category
              : details?.report
                ? ' ' + details.report.status
                : ''),
        );
        if (!m.isError && m.toolName === 'publish_file') {
          key = details.key ?? '';
          href = details.href ?? '';
        }
      }
    });
    const prompt =
      '请接着本会话已保存的打点计时器工程做完。先复现计算问题，查明原因，只修改出错的文件，不改变原有验收条件。修复后复测并交付离线 HTML，给我下载链接。';
    await agent.prompt(prompt);
    const summary = {
      modelId,
      requests,
      turns,
      tokens,
      steps,
      linked,
      elapsedMs: Date.now() - start,
    };
    console.log(JSON.stringify(summary));
    expect(requests.length).toBeGreaterThan(0);
    expect(requests.every((code) => code === 200)).toBe(true);
    const file = await f.get(key);
    if (!file) throw Error('No retrievable artifact');
    expect(file.checks).toEqual(timerChecks);
    const state = await restoreWorkspace(f.store, 's', deadline);
    const target = [...state.projects.entries()].find(
      ([id, p]) =>
        state.reports.get(id)?.status === 'passed' &&
        p.keys.every((k, i) => i === 2 || k === f.keys[i]) &&
        p.keys.length === 4 &&
        state.assemble({ project: id, filename: file.filename }).content === file.content,
    );
    console.log(
      'original',
      state.reports.get(f.project)?.status,
      'projects',
      state.projects.size,
      'target',
      Boolean(target),
    );
    expect(state.reports.get(f.project)?.status).toBe('failed');
    expect(Boolean(target)).toBe(true);
    expect(linked).toBe(true);
    expect(hint).toBe('');
    const html = await prepareWorkFile(file, deadline);
    if (typeof html !== 'string') throw Error('Expected HTML');
    const unseen = [10, 40, 80, 125];
    const checks = unseen.flatMap((hz) => [
      { action: 'set' as const, id: 'frequency', value: String(hz) },
      { action: 'click' as const, id: 'calculate' },
      { action: 'equals' as const, id: 'period', value: 1000 / hz + ' ms' },
      { action: 'equals' as const, id: 'distance', value: 200 / hz + ' mm' },
    ]);
    const extra = await verifyHtml({ ...file, checks }, html, deadline);
    expect(extra.status).toBe('passed');
    if (extra.status !== 'passed') throw Error('Independent check failed');
    writeFileSync('output/flash-timer.html', html);
    writeFileSync(
      'output/flash-timer-eval.json',
      JSON.stringify({ ...summary, prompt, changedFile: 'physics.js', unseen, extra }, null, 2),
    );
  },
  165000,
);
