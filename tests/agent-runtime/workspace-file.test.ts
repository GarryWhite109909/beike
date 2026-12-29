import { expect, it, vi } from 'vitest';
import JSZip from 'jszip';
import { toModelMessages } from '@/lib/agent/runtime/stream-fn';
import * as desktop from '@/lib/server/agent-runtime/desktop-verify';
import {
  buildWorkspaceTool,
  restoreWorkspace,
  workspaceHint,
} from '@/lib/server/agent-runtime/workspace-file';
import {
  buildFileRevisionTools,
  buildPublishFileTool,
  findPublishedFile,
} from '@/lib/server/agent-runtime/publish-file';
import { makeWorkbook } from '@/lib/server/agent-runtime/office-files';
import {
  coursePromptSections,
  COURSE_SYSTEM_PROMPT,
} from '@/lib/server/agent-runtime/course-tools';
import { composePromptParts } from '@/lib/server/agent-runtime/prompt-sections';

import { fixture, timer, timerChecks, note } from './_timer-fixture';
const signal = new AbortController().signal;
it('restarts with paginated workspace sources, preserves literal joins and revises a published version', async () => {
  const f = fixture();
  const a = await f.save('开头.md', '## 标题\n');
  for (let i = 0; i < 97; i++) f.add({ role: 'user' });
  const b = await f.save('数据.txt', ' 甲$&');
  const c = await f.save('数据.txt', ' 乙');
  expect((await restoreWorkspace(f.store, 's', signal)).files.size).toBe(3);
  const resume = buildWorkspaceTool('s', f.store, f.flush);
  const page = await resume.execute('list', { action: 'list' } as never);
  expect(JSON.stringify(page.content)).toContain(c);
  const read = await resume.execute('read', { action: 'read', key: b, search: '甲' } as never);
  expect(JSON.stringify(read.content)).toContain('甲$&');
  const key = await f.run(f.publish, { filename: '测试.md', parts: [a, b] });
  expect((await f.get(key))?.content).toBe('## 标题\n 甲$&');
  const [, edit] = buildFileRevisionTools('s', f.store, f.flush);
  const changed = await f.run(edit!, { key, edits: [{ before: '甲', after: '丙' }] });
  expect((await f.get(changed))?.content).toBe('## 标题\n 丙$&');
  expect((await f.get(key))?.content).toBe('## 标题\n 甲$&');
  expect(await f.get(a)).toBeUndefined();
  expect(await findPublishedFile(f.store, 'other', key, signal)).toBeUndefined();
  await expect(
    buildPublishFileTool('other', f.store, f.flush).execute('x', {
      filename: '测试.md',
      parts: [a],
    } as never),
  ).rejects.toThrow(/Missing part/);
});
it.each(['interrupted', 'failed', 'wrong'])(
  'ignores %s draft and publication receipts',
  async (status) => {
    const f = fixture();
    await f.save('x', 'pending', status);
    expect((await restoreWorkspace(f.store, 's', signal)).files.size).toBe(0);
    const key = await f.save('x', 'good');
    const output = await f.run(f.publish, { filename: 'x.txt', parts: [key] }, status);
    expect(await f.get(output)).toBeUndefined();
  },
);
it('rejects paths, missing references, mixed input and excessive output', async () => {
  const f = fixture();
  await expect(f.save('../a', 'x')).rejects.toThrow();
  const key = await f.save('a', 'x'.repeat(100000));
  for (const args of [
    { parts: [] },
    { parts: [key], content: 'other' },
    { parts: Array(6).fill(key) },
    { parts: ['d'.repeat(64)] },
  ]) {
    await expect(f.run(f.publish, { filename: 'a.txt', ...args })).rejects.toThrow();
  }
});
it('reuses successful pieces after a failed publication', async () => {
  const f = fixture();
  const a = await f.save('a', '{"data":');
  const b = await f.save('b', '0');
  await expect(f.run(f.publish, { filename: '表.json', parts: [a, b] })).rejects.toThrow();
  const c = await f.save('b', '23}');
  const key = await f.run(f.publish, { filename: '表.json', parts: [a, c] });
  expect((await f.get(key))?.content).toBe('{"data":23}');
});
it('keeps section offsets accurate even for missing and adjacent layers', () => {
  const prompt = coursePromptSections({ materials: '资料', availableSkills: '技能' });
  expect(
    prompt.sections.map(({ startOffset, endOffset }) => prompt.text.slice(startOffset, endOffset)),
  ).toEqual([COURSE_SYSTEM_PROMPT, '技能', '资料']);
  expect(
    composePromptParts([
      { section: 'a', text: 'a' },
      { section: 'b' },
      { section: 'a', text: 'b' },
    ]),
  ).toEqual({ text: 'a\n\nb', sections: [{ kind: 'a', startOffset: 0, endOffset: 4 }] });
});
it('builds internal formulas, cached results, quoted sheet names and literal strings', async () => {
  const sheets = [
    { name: "甲'&乙", rows: [['金额'], [10], [20], [null], ['=1+1']] },
    {
      name: '汇总',
      rows: [
        ['指标', '数值'],
        ...['SUM', 'AVERAGE', 'COUNT', 'MIN', 'MAX'].map((op) => [
          op,
          { op, sheet: "甲'&乙", range: 'A2:A5' },
        ]),
      ],
    },
  ];
  const zip = await JSZip.loadAsync(await makeWorkbook(JSON.stringify({ sheets })));
  expect(await zip.file('xl/workbook.xml')!.async('string')).toContain("甲'&amp;乙");
  expect(await zip.file('xl/worksheets/sheet1.xml')!.async('string')).not.toContain('<f>');
  const xml = await zip.file('xl/worksheets/sheet2.xml')!.async('string');
  expect(xml).toContain("SUM('甲''&amp;乙'!A2:A5)");
  expect([...xml.matchAll(/<v>(\d+)<\/v>/g)].map((m) => Number(m[1]))).toEqual([30, 15, 2, 10, 20]);
});
it.each(['A/B', '[data]', '', "'bad", 'a'.repeat(32), 'DATA'])(
  'rejects duplicate or invalid sheet %s',
  async (name) => {
    await expect(
      makeWorkbook(
        JSON.stringify({
          sheets: [
            { name: 'data', rows: [[1]] },
            { name, rows: [[2]] },
          ],
        }),
      ),
    ).rejects.toThrow();
  },
);
it.each([
  { op: 'SUM', range: 'A1:A2' },
  { op: 'SUM', range: 'B1:B1' },
  { op: 'SUM', range: 'A1:A1', sheet: 'Other' },
  { op: 'AVERAGE', range: 'A1:A1' },
  { op: 'SUM', range: 'A1:A1+1' },
  { op: 'BAD', range: 'A1:A1' },
])('rejects invalid aggregate %j', async (value) => {
  await expect(makeWorkbook(JSON.stringify([['label'], [value]]))).rejects.toThrow();
});

async function view(tool: ReturnType<typeof buildWorkspaceTool>, params: unknown) {
  const response = await tool.execute('read', params as never);
  return JSON.parse((response.content[0] as { text: string }).text.split('\n')[1]!);
}
it('targets one repeated value on a single line, verifies the workbook and compares final versions', async () => {
  const f = fixture();
  const [inspect, edit] = buildFileRevisionTools('s', f.store, f.flush);
  const content = '[["姓名","分数"],["张三",85],["李四",85]]';
  const key = await f.run(f.publish, { filename: '成绩.xlsx', content });
  const hits = await view(inspect!, { key, search: '85' });
  expect(hits.matches).toHaveLength(2);
  const anchor = hits.matches[1].anchor;
  const edits = [{ before: '85', after: '90', anchor }];
  const next = await f.run(edit!, { key, edits });
  expect((await f.get(key))?.content).toBe(content);
  const updated = (await f.get(next))!.content;
  expect(updated).toBe('[["姓名","分数"],["张三",85],["李四",90]]');
  const xml = await (await JSZip.loadAsync(await makeWorkbook(updated)))
    .file('xl/worksheets/sheet1.xml')!
    .async('string');
  expect(xml).toMatch(/B2[^>]*><v>85<\/v>/);
  expect(xml).toMatch(/B3[^>]*><v>90<\/v>/);
  await expect(f.run(edit!, { key: next, edits })).rejects.toThrow(/stale/);
  const last = await f.run(edit!, { key: next, edits: [{ before: '90', after: '98' }] });
  const diff = await view(inspect!, { key: last, compareTo: key });
  expect(diff).toMatchObject({ added: 1, removed: 1, truncated: false });
  expect(diff.changes[0].text).toBe(content);
  expect(diff.changes[1].text).toContain('98');
  expect((await view(inspect!, { key, compareTo: key })).identical).toBe(true);
});
it('recovers workspace patches, preserves CRLF and rejects anchors reused with new versions or literals', async () => {
  const f = fixture();
  const key = await f.save('实验.js', '// 🌍\r\nx=1\r\nx=1\r\n');
  const hits = await view(f.write, { action: 'read', key, search: 'x=1' });
  expect(hits.matches[1]).toMatchObject({ line: 3, column: 1 });
  const edits = [{ before: 'x=1', after: 'x=2', anchor: hits.matches[1].anchor }];
  const newKey = await f.run(f.write, { action: 'edit', key, edits });
  const more = await f.run(f.write, {
    action: 'edit',
    key: newKey,
    edits: [{ before: 'x=2', after: 'x=3' }],
  });
  const out = await f.run(f.publish, { filename: '示例.txt', parts: [more] });
  expect((await f.get(out))?.content).toBe('// 🌍\r\nx=1\r\nx=3\r\n');
  await expect(f.run(f.write, { action: 'edit', key: newKey, edits })).rejects.toThrow(/stale/);
  await expect(
    f.run(f.write, { action: 'edit', key, edits: [{ ...edits[0], before: 'x' }] }),
  ).rejects.toThrow(/anchor/);
  const resumed = await restoreWorkspace(f.store, 's', signal);
  expect(resumed.files.get(key)?.content).toContain('x=1\r\nx=1');
  expect(resumed.files.get(more)?.content).toContain('x=3');
});
it.each(['wrong', 'failed', 'interrupted'])(
  'ignores %s patch receipts after restart',
  async (status) => {
    const f = fixture();
    const key = await f.save('正文', '句子');
    await f.run(
      f.write,
      { action: 'edit', key, edits: [{ before: '句子', after: '新句' }] },
      status,
    );
    expect((await restoreWorkspace(f.store, 's', signal)).files.size).toBe(1);
  },
);
it('paginates dense results and rejects overlapping edits atomically', async () => {
  const f = fixture();
  const key = await f.save('文本', 'a'.repeat(16));
  const page = await view(f.write, { action: 'read', key, search: 'aa' });
  expect(page.matches).toHaveLength(12);
  const rest = await view(f.write, { action: 'read', key, search: 'aa', offset: page.nextOffset });
  expect(rest.matches).toHaveLength(3);
  expect(rest.nextOffset).toBeUndefined();
  const edits = page.matches
    .slice(0, 2)
    .map(({ anchor }: { anchor: string }) => ({ anchor, before: 'aa', after: 'b' }));
  await expect(f.run(f.write, { action: 'edit', key, edits })).rejects.toThrow(/overlap/);
  expect((await restoreWorkspace(f.store, 's', signal)).files.size).toBe(1);
});
it('bounds the diff and enforces filename and session scope', async () => {
  const f = fixture();
  const [inspect, edit] = buildFileRevisionTools('s', f.store, f.flush);
  const key = await f.run(f.publish, { filename: '甲.txt', content: 'x'.repeat(5000) });
  const other = await f.run(f.publish, { filename: '乙.txt', content: 'different' });
  const next = await f.run(edit!, { key, edits: [{ before: 'x'.repeat(5000), after: 'y' }] });
  const result = await view(inspect!, { key: next, compareTo: key });
  expect(result.truncated).toBe(true);
  expect(result.changes[0].text).toHaveLength(320);
  await expect(view(inspect!, { key, compareTo: other })).rejects.toThrow(/same filename/);
  await expect(view(inspect!, { key, compareTo: 'b'.repeat(64) })).rejects.toThrow(/conversation/);
  await expect(view(inspect!, { key, compareTo: next, search: 'x' })).rejects.toThrow(/only/);
});

it('restores pinned sources after interruption and rebuilds a downloadable project', async () => {
  const f = fixture();
  const html = await f.save(
    'index.html',
    '<!doctype html><html><head><title>实验</title></head><body><p id="n">0</p></body></html>',
  );
  const css = await f.save('app.css', 'p{color:red}');
  const a = await f.save('calculate.js', 'const period=1/50;');
  const b = await f.save('ui.js', 'document.getElementById("n").innerText=period;');
  const keys = [html, css, a, b];
  const project = await f.run(f.write, { ...note, keys });
  for (let i = 0; i < 102; i++) f.add({ role: 'user' });
  const other = await f.save('calculate.js', 'const period=0;');
  const reopened = buildWorkspaceTool('s', f.store, f.flush);
  const snapshot = await view(reopened, { action: 'resume' });
  expect(snapshot.project).toBe(project);
  expect(snapshot.files.map((x: { key: string }) => x.key)).toEqual(keys);
  expect((await view(reopened, { action: 'list' })).checkpoints[0].project).toBe(project);
  const key = await f.run(f.publish, { filename: '实验.html', project });
  const source = (await f.get(key))!.content;
  expect(source).toContain('p{color:red}');
  expect(source).toContain('1/50');
  expect(source.indexOf('1/50')).toBeLessThan(source.indexOf('getElementById'));
  expect(source.indexOf('getElementById')).toBeLessThan(source.indexOf('</body>'));
  const second = await f.run(f.write, { ...note, keys: [html, css, other, b] });
  expect(second).not.toBe(project);
  expect((await view(reopened, { action: 'resume', key: project })).files[2].key).toBe(a);
  expect((await f.get(key))?.content).toBe(source);
  await expect(
    view(buildWorkspaceTool('other', f.store, f.flush), { action: 'resume', key: project }),
  ).rejects.toThrow(/checkpoint/);
  await expect(
    buildPublishFileTool('other', f.store, f.flush).execute('x', {
      filename: '实验.html',
      project,
    } as never),
  ).rejects.toThrow(/Unknown project/);
});
it.each(['failed', 'interrupted', 'wrong'])('never promotes %s checkpoints', async (status) => {
  const f = fixture(),
    key = await f.save('memo', 'one');
  const first = await f.run(f.write, { ...note, keys: [key] });
  await f.run(f.write, { ...note, next: 'another', keys: [key] }, status);
  expect((await view(f.write, { action: 'resume' })).project).toBe(first);
});
it('requires explicit source versions, one entry, consistent input and a valid check', async () => {
  const f = fixture(),
    a = await f.save('a.html', '<html><head></head><body>ok</body></html>'),
    b = await f.save('A.HTML', 'old');
  await expect(f.run(f.write, { ...note, keys: [a, b] })).rejects.toThrow(/version per filename/);
  await expect(f.run(f.write, { ...note, keys: ['f'.repeat(64)] })).rejects.toThrow(/Missing/);
  const project = await f.run(f.write, { ...note, keys: [a] });
  for (const extra of [
    { content: 'hello' },
    { parts: [a] },
    { checks: [{ action: 'equals', id: 'n' }] },
  ])
    await expect(f.run(f.publish, { filename: 'a.html', project, ...extra })).rejects.toThrow();
  const script = await f.save('script.js', '</script>');
  const invalid = await f.run(f.write, { ...note, keys: [a, script] });
  await expect(f.run(f.publish, { filename: 'a.html', project: invalid })).rejects.toThrow(
    /script/,
  );
});

it.runIf(process.env.BEIKE_BROWSER && process.env.BEIKE_VERIFY_WORKER)(
  'runs a real offline timer across failure, restart, targeted repair, recheck and publication',
  async () => {
    const f = await timer();
    await f.run(f.write, { action: 'verify', project: f.project });
    for (let i = 0; i < 110; i++) f.add({ role: 'assistant' });
    const reopened = buildWorkspaceTool('s', f.store, f.flush);
    const previous = await view(reopened, { action: 'resume' });
    expect(previous.lastVerification.status).toBe('failed');
    for (const width of [390, 1280])
      expect(previous.lastVerification.errors).toContainEqual(
        expect.stringContaining(
          width + ' equals #period expected visible text 20 ms observed "10 ms"',
        ),
      );
    expect(
      (await view(buildFileRevisionTools('s', f.store, f.flush)[0]!, {})).versions,
    ).toHaveLength(0);
    await f.run(reopened, f.repair);
    const repaired = await view(reopened, { action: 'resume' });
    expect(repaired.lastVerification.status).toBe('untested');
    expect(repaired.checks).toEqual(timerChecks);
    expect(repaired.verifyCall).toEqual({ action: 'verify', project: repaired.project });
    await f.run(reopened, { action: 'verify', project: repaired.project });
    const result = await view(reopened, { action: 'resume' });
    expect(result.lastVerification).toMatchObject({ status: 'passed', checkedSteps: 10 });
    const key = await f.run(f.publish, { filename: '打点计时器.html', project: repaired.project });
    const file = await f.get(key);
    expect(file?.content).toContain('1000 / hz');
    expect(file?.checks).toEqual(timerChecks);
    expect(
      (await view(reopened, { action: 'resume', key: f.project })).lastVerification.status,
    ).toBe('failed');
  },
  90000,
);

it('keeps only a current-turn project pointer through context compaction', () => {
  const project = 'f'.repeat(64);
  const msg = {
    role: 'toolResult',
    toolName: 'workspace_file',
    details: { project, report: { errors: ['untrusted text'] } },
  };
  const hint = [{ role: 'user' }, msg, { role: 'compactionSummary' }].reduce<string>(
    workspaceHint,
    '',
  );
  expect(hint).toContain(project);
  expect(hint).not.toContain('untrusted text');
  expect(workspaceHint('', { ...msg, isError: true })).toBe('');
  expect(workspaceHint('', { ...msg, details: { project: 'untrusted text' } })).toBe('');
  expect(workspaceHint(hint, { role: 'user' })).toBe('');
  expect(workspaceHint(hint, { role: 'toolResult', toolName: 'publish_file' })).toBe('');
});

it('pins a normalized test plan and never silently substitutes assertions on delivery', async () => {
  const f = await timer();
  const checks = timerChecks.map(({ action, id, value }) => ({ value, id, action }));
  expect(await f.run(f.write, { ...note, keys: f.keys, checks })).toBe(f.project);
  const changed = [{ action: 'equals', id: 'period', value: '10 ms' }];
  expect(await f.run(f.write, { ...note, keys: f.keys, checks: changed })).not.toBe(f.project);
  await expect(
    f.run(f.publish, { filename: 'test.html', project: f.project, checks: changed }),
  ).rejects.toThrow(/pinned/);
  for (const checks of [
    [],
    [{ action: 'click', id: 'calculate' }],
    Array(17).fill(timerChecks[0]),
    [{ action: 'equals', id: 'oops.x', value: 'hello' }],
  ])
    await expect(f.run(f.write, { ...note, keys: f.keys, checks })).rejects.toThrow(/assertion/);
  const legacy = await f.run(f.write, { ...note, keys: f.keys });
  await expect(f.run(f.write, { action: 'verify', project: legacy })).rejects.toThrow(/checks/);
  await expect(
    view(buildWorkspaceTool('other', f.store, f.flush), { action: 'verify', project: f.project }),
  ).rejects.toThrow(/Unknown project/);
});

it('replays a targeted edit with its exact sources and discards unmatched receipts', async () => {
  const f = await timer();
  const newer = await f.save('physics.js', 'const periodMs = hz => 500 / hz + 1;');
  await expect(f.run(f.write, { ...f.repair, key: newer })).rejects.toThrow(/not pinned/);
  for (const status of ['interrupted', 'wrong', 'failed']) {
    const key = await f.run(f.write, f.repair, status);
    const state = await restoreWorkspace(f.store, 's', signal);
    expect(state.projects.size).toBe(1);
    expect(state.files.has(key)).toBe(false);
  }
  const key = await f.run(f.write, f.repair);
  const reopened = await view(f.write, { action: 'resume' });
  expect(reopened.project).not.toBe(f.project);
  expect(reopened.files.map((file: { key: string }) => file.key)).toEqual([
    f.keys[0],
    f.keys[1],
    key,
    f.keys[3],
  ]);
  expect(reopened.checks).toEqual(timerChecks);
  expect(reopened.lastVerification.status).toBe('untested');
});

it('distinguishes unavailable, partial, failed and successful runs, and rechecks at delivery', async () => {
  const f = await timer();
  const verify = { action: 'verify', project: f.project };
  const resume = async () => (await view(f.write, { action: 'resume' })).lastVerification;
  const available = vi.spyOn(desktop, 'desktopVerifierAvailable').mockReturnValue(false);
  const browser = vi.spyOn(desktop, 'desktopVerify');
  const views = [1280, 390].map((width) => ({
    width,
    visible: true,
    overflow: false,
    controls: 2,
  }));
  try {
    await f.run(f.write, verify);
    expect((await resume()).status).toBe('unavailable');
    expect(browser).not.toHaveBeenCalled();
    available.mockReturnValue(true);
    for (const data of [
      { views: views.slice(0, 1), checkedSteps: 10 },
      { views, checkedSteps: 5 },
    ]) {
      browser.mockResolvedValueOnce(Response.json({ ok: true, ...data }));
      await f.run(f.write, verify);
      expect((await resume()).status).toBe('incomplete');
    }
    browser.mockResolvedValueOnce(Response.json({ ok: false, views, errors: ['wrong period'] }));
    await f.run(f.write, verify);
    expect(await resume()).toMatchObject({ status: 'failed', errors: ['wrong period'] });
    const pass = () => Response.json({ ok: true, views, checkedSteps: 10 });
    browser.mockResolvedValueOnce(pass());
    await f.run(f.write, verify, 'interrupted');
    expect((await resume()).status).toBe('failed');
    await f.run(f.write, f.repair);
    const project = (await view(f.write, { action: 'resume' })).project;
    expect((await resume()).status).toBe('untested');
    browser.mockResolvedValueOnce(pass());
    await f.run(f.write, { action: 'verify', project });
    expect((await resume()).status).toBe('passed');
    browser.mockRejectedValueOnce(new Error('worker stopped'));
    await f.run(f.write, { action: 'verify', project });
    expect((await resume()).status).toBe('incomplete');
    browser.mockResolvedValueOnce(Response.json({ ok: false, views, errors: ['regression'] }));
    await expect(f.run(f.publish, { filename: 'timer.html', project })).rejects.toThrow(
      /regression/,
    );
    const run = JSON.parse(browser.mock.calls.at(-1)![0]);
    expect(run.checks).toEqual(timerChecks);
    expect(run.html).toContain('sandbox="allow-scripts"');
    expect(run.html).toContain('1000 / hz');
    expect((await view(buildFileRevisionTools('s', f.store, f.flush)[0]!, {})).total).toBe(0);
  } finally {
    available.mockRestore();
    browser.mockRestore();
  }
});

it('verifies ordered parts directly without a checkpoint and reports the page portrait', async () => {
  const f = fixture();
  const html = await f.save(
    'index.html',
    '<!doctype html><html><head><title>双星</title></head><body><p id="note">双星系统</p><canvas id="stage" width="800" height="420"></canvas></body></html>',
  );
  const ui = await f.save('ui.js', 'document.getElementById("note").dataset.ready="1";');
  const checks = [{ action: 'contains', id: 'note', value: '双星系统' }];
  const available = vi.spyOn(desktop, 'desktopVerifierAvailable').mockReturnValue(true);
  const browser = vi.spyOn(desktop, 'desktopVerify');
  const views = [1280, 390].map((width) => ({
    width,
    visible: true,
    overflow: false,
    controls: 2,
    title: '双星',
    text: '双星系统',
    docHeight: 640,
    smallControls: width === 390 ? 1 : 0,
    graphics: [{ tag: 'canvas', id: 'stage', width: 800, height: 420 }],
  }));
  try {
    browser.mockResolvedValueOnce(
      Response.json({
        ok: true,
        views,
        actions: ['1280 contains #note'],
        checkedSteps: 2,
        warnings: ['390px: 1 interactive controls are smaller than 32px; enlarge touch targets'],
      }),
    );
    const receipt = await f.write.execute('direct-verify', {
      action: 'verify',
      parts: [html, ui],
      checks,
      modelCheck: 'simulation',
    } as never);
    const data = JSON.parse(
      (receipt.content[0] as { text: string }).text.replace(/^[^\n]*\n/, ''),
    );
    expect(data.project).toBeUndefined();
    expect(data.report.status).toBe('passed');
    expect(data.report.views[0]).toMatchObject({ width: 1280, title: '双星', text: '双星系统' });
    expect(data.report.views[1].graphics[0]).toMatchObject({ tag: 'canvas', id: 'stage' });
    expect(data.report.warnings[0]).toContain('smaller than 32px');
    const call = JSON.parse(browser.mock.calls.at(-1)![0]);
    expect(call.modelCheck).toBe('simulation');
    expect(call.checks).toEqual(checks);
    expect(call.html).toContain('dataset.ready');
    expect((await view(f.write, { action: 'list' })).checkpointCount).toBe(0);
    await expect(f.write.execute('x', { action: 'verify', parts: [html] } as never)).rejects.toThrow(
      /checks/,
    );
    await expect(
      f.write.execute('x', { action: 'save', name: 'a.html', content: 'x', parts: [html] } as never),
    ).rejects.toThrow(/verify only/);
  } finally {
    available.mockRestore();
    browser.mockRestore();
  }
});

it('remembers draft packaging failures without running code or ignoring cancellation', async () => {
  const f = fixture();
  const html = await f.save(
    'index.html',
    '<html><head></head><body><img src="https://example.org/test.jpg"></body></html>',
  );
  const project = await f.run(f.write, { ...note, keys: [html], checks: timerChecks });
  const verify = { action: 'verify', project };
  const browser = vi.spyOn(desktop, 'desktopVerify');
  try {
    await f.run(f.write, verify);
    const state = await view(f.write, { action: 'resume' });
    expect(state.lastVerification.status).toBe('failed');
    expect(state.lastVerification.errors[0]).toBeTruthy();
    const abort = new AbortController();
    abort.abort(new Error('user stopped'));
    await expect(f.write.execute('x', verify as never, abort.signal)).rejects.toThrow(
      /user stopped/,
    );
    expect(browser).not.toHaveBeenCalled();
  } finally {
    browser.mockRestore();
  }
});

it.each([true, false])('keeps pinned 3D checks and gates draft images on vision=%s', async (vision) => {
  const f = fixture();
  const html = await f.save('index.html', '<html><head></head><body><p id="tip">ready</p></body></html>');
  const checks = [{ action: 'equals', id: 'tip', value: 'ready' }];
  const project = await f.run(f.write, { ...note, keys: [html], checks });
  const tool = buildWorkspaceTool('s', f.store, f.flush, vision);
  const available = vi.spyOn(desktop, 'desktopVerifierAvailable').mockReturnValue(true);
  const image = '/9j/AA==';
  const worker = vi.spyOn(desktop, 'desktopVerify').mockResolvedValueOnce(Response.json({
    ok: false, errors: ['model clipped'], views: [], actions: [],
    screenshots: [
      { label: 'initial', data: image },
      { label: 'oversize', data: '/9j/' + 'a'.repeat(450000) },
      { label: 'bad', data: 'no' },
    ],
  }));
  try {
    const receipt = await tool.execute('verify', { action: 'verify', project, modelCheck: 'spatial' } as never);
    const request = JSON.parse(worker.mock.calls[0]![0]);
    expect(request).toMatchObject({ modelCheck: 'spatial', checks });
    expect(Boolean(request.capture)).toBe(vision);
    expect(receipt.content.filter((item) => item.type === 'image')).toEqual(
      vision ? [{type: 'image', mimeType: 'image/jpeg', data: image}] : [],
    );
    expect(receipt.details).toMatchObject({ project, report: { status: 'failed', errors: ['model clipped'] } });
    const messages = toModelMessages(
      [{
        role: 'toolResult', toolCallId: 'verify', toolName: tool.name,
        content: receipt.content, isError: false, timestamp: 0,
      }],
      { includeToolImages: vision },
    );
    if (vision) {
      expect(messages[1]).toMatchObject({
        role: 'user',
        content: [
          { type: 'text', text: expect.stringContaining('workspace_file') },
          { type: 'image', image, mediaType: 'image/jpeg' },
        ],
      });
    } else {
      expect(messages).toHaveLength(1);
    }
    expect(JSON.stringify(receipt.details)).not.toContain(image);
    expect(JSON.stringify(receipt.content[0])).not.toContain(image);
  } finally {
    worker.mockRestore();
    available.mockRestore();
  }
});
