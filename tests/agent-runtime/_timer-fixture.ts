import { vi } from 'vitest';
import { buildWorkspaceTool, restoreWorkspace } from '@/lib/server/agent-runtime/workspace-file';
import { buildPublishFileTool, findPublishedFile } from '@/lib/server/agent-runtime/publish-file';
const signal = new AbortController().signal;
export function fixture() {
  const events: unknown[] = [];
  const store = {
    readEventsAfter: vi.fn(async (id: string, after: number, count: number) =>
      id === 's' ? events.slice(after, after + count) : [],
    ),
  } as unknown as Parameters<typeof restoreWorkspace>[0];
  const flush = vi.fn(async () => {});
  const write = buildWorkspaceTool('s', store, flush);
  const publish = buildPublishFileTool('s', store, flush);
  const add = (message: unknown) =>
    events.push({ id: events.length + 1, type: 'message_end', data: { message } });
  async function run(tool: typeof write, args: unknown, status = 'ok') {
    const id = String(events.length);
    add({
      role: 'assistant',
      content: [{ type: 'toolCall', id, name: tool.name, arguments: args }],
    });
    const receipt = await tool.execute(id, args as never);
    const { key } = receipt.details as { key: string };
    if (status !== 'interrupted')
      add({
        role: 'toolResult',
        toolName: tool.name,
        toolCallId: id,
        isError: status === 'failed',
        details: status === 'wrong' ? { key: 'a'.repeat(64) } : receipt.details,
      });
    return key;
  }
  return {
    store,
    flush,
    write,
    publish,
    run,
    add,
    save: (name: string, content: string, status?: string) =>
      run(write, { action: 'save', name, content }, status),
    get: (key: string) => findPublishedFile(store, 's', key, signal),
  };
}
export const note = { action: 'checkpoint', goal: '完成打点计时器', next: '调节频率，测试间隔' };
export const timerChecks = [
  { action: 'equals', id: 'period', value: '20 ms' },
  { action: 'set', id: 'frequency', value: '25' },
  { action: 'click', id: 'calculate' },
  { action: 'equals', id: 'period', value: '40 ms' },
  { action: 'equals', id: 'distance', value: '8 mm' },
];
export async function timer() {
  const f = fixture();
  const html = await f.save(
    'index.html',
    '<!doctype html><html lang="zh"><head><meta charset="utf-8"></head><body>' +
      '<h1>打点计时器</h1><p>纸带速度 0.2 m/s</p><label>频率 (Hz) <input type="number" id="frequency" value="50"></label>' +
      '<button id="calculate">计算</button><p>打点周期 <output id="period"></output></p>' +
      '<p>相邻点间距 <output id="distance"></output></p></body></html>',
  );
  const css = await f.save(
    'style.css',
    'body{max-width:34rem;margin:2rem auto;padding:1rem}output{color:#126556}input{width:5em}',
  );
  const physics = await f.save('physics.js', 'const periodMs = hz => 500 / hz;');
  const ui = await f.save(
    'ui.js',
    'const el = id => document.getElementById(id);' +
      'function update(){const t=periodMs(+el("frequency").value);' +
      'el("period").textContent=t+" ms";el("distance").textContent=0.2*t+" mm"}' +
      'el("calculate").onclick=update; update();',
  );
  const keys = [html, css, physics, ui];
  const project = await f.run(f.write, { ...note, keys, checks: timerChecks });
  const repair = {
    action: 'edit',
    project,
    key: physics,
    edits: [{ before: '500 / hz', after: '1000 / hz' }],
  };
  return { ...f, keys, project, repair };
}
