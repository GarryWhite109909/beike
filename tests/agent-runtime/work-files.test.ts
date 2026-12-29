import JSZip from 'jszip';
import { it, expect, vi } from 'vitest';
import {
  buildPublishFileTool,
  prepareWorkFile,
  findPublishedFile,
} from '@/lib/server/agent-runtime/publish-file';
import { buildWorkPrompt } from '@/lib/server/agent-runtime/runner-contract';
import { teachingContext } from '@/components/educator/TeachingSuggestions';
import { normalizeToolContract } from '@/lib/agent/runtime/tool-contract';

it('scopes classroom guidance while preserving common capability limits', () => {
  const blocks = {
    roster: 'ROSTER DETAILS',
    curriculum: 'COURSE RULES',
    unavailableCapabilities: 'OFFLINE',
    materials: 'MATERIALS',
  };
  const general = buildWorkPrompt(blocks, false);
  expect(general).toContain('publish_file');
  expect(general).toContain('OFFLINE');
  expect(general).toContain('MATERIALS');
  expect(general).not.toMatch(/ROSTER DETAILS|COURSE RULES|course by default|page 1 before/);
  expect(general).not.toMatch(
    /interactive-lab|interactive-inquiry|ppt-workflow|stage-design|pro-editing/,
  );
  expect(general).toContain('inspect_file');
  expect(general).toContain('revise_file');
  const course = buildWorkPrompt(blocks, true);
  expect(course).toContain('COURSE RULES');
  expect(course).toContain('persisted deck or classroom read pro-editing');
});
it('keeps the composer unselected on a model request', () => {
  expect(teachingContext(undefined, '帮我做一个“双星系统”模型')).toBeUndefined();
  expect(teachingContext('ppt-workflow', '双星')).toBe('slides');
  expect(teachingContext('interactive-lab', '双星')).toBe('model');
  expect(teachingContext(undefined, '【交付要求】备课')).toBeUndefined();
});
it('classifies publishing as a workspace delivery for local coding profiles', () => {
  const contract = normalizeToolContract(buildPublishFileTool('s1')).contract;
  expect(contract.sideEffectScope).toBe('workspace');
  expect(contract.destructive).toBe(false);
  expect(contract.permission.needsApproval).toBe(false);
});
it('reconstructs only the requested assistant file from durable events', async () => {
  const params = { filename: '数据.csv', content: 'x,y\n1,3' };
  const result = await buildPublishFileTool('s1').execute('call', params as never);
  const key = (result.details as { href: string }).href.split('/').at(-1)!;
  const content = [{ type: 'toolCall', name: 'publish_file', arguments: params }];
  const row = (role: string) => ({
    type: 'message_end',
    id: 2,
    ts: 1,
    attempt: 1,
    data: { message: { role, content } },
  });
  const store = {
    readEventsAfter: vi
      .fn()
      .mockResolvedValueOnce([row('user')])
      .mockResolvedValue([row('assistant')]),
  };
  const signal = new AbortController().signal;
  expect(await findPublishedFile(store, 's1', key, signal)).toBeUndefined();
  expect(await findPublishedFile(store, 's1', key, signal)).toEqual(params);
  expect(await findPublishedFile(store, 's1', 'a'.repeat(64), signal)).toBeUndefined();
});
it('returns an app preview link and a download link for HTML deliverables', async () => {
  const result = await buildPublishFileTool('s1').execute('call', {
    filename: '双星.html',
    content: '<!doctype html><html><head><title>双星</title></head><body><p>hello</p></body></html>',
  } as never);
  const details = result.details as { href: string; previewHref: string; downloadHref: string };
  expect(details.previewHref).toBe(details.href + '?view=1');
  expect(details.downloadHref).toBe(details.href + '?download=1');
  const text = result.content[0].type === 'text' ? result.content[0].text : '';
  expect(text.indexOf('?view=1')).toBeGreaterThan(-1);
  expect(text.indexOf('?view=1')).toBeLessThan(text.indexOf('?download=1'));
});
it('embeds three.js into a standalone sandbox without a stage or external resources', async () => {
  const source =
    '<html><head></head><body><script type="module">import * as THREE from "three"; import {OrbitControls} from "three/addons/controls/OrbitControls.js"; document.body.innerText=THREE.REVISION+OrbitControls.name;</script></body></html>';
  const body = await prepareWorkFile({ filename: '双星.html', content: source });
  expect(body).toContain('sandbox="allow-scripts"');
  expect(body).toContain('data:');
  expect(body.length).toBeGreaterThan(500000);
});
it('refuses paths and remote assets', async () => {
  await expect(prepareWorkFile({ filename: '../other.txt', content: 'x' })).rejects.toThrow();
  await expect(
    prepareWorkFile({
      filename: 'demo.html',
      content: '<html><head></head><body><img src="https://example.org/a.jpg"></body></html>',
    }),
  ).rejects.toThrow();
});

it.each([
  '公开课',
  '教案',
  '课件',
  '应该怎么备课？',
  '帮我搜一下学情分析资料',
  '请解释“备课”',
  '不需要备课',
])('leaves the composer neutral for %s', (prompt) => {
  expect(teachingContext(undefined, prompt)).toBeUndefined();
});
it('recognizes both preparation entry points and an explicit opt-out', () => {
  expect(teachingContext('lesson-coach', '初二物理')).toBe('lesson');
  expect(teachingContext(undefined, '备一节数学课')).toBe('lesson');
  expect(teachingContext(undefined, '帮我备课')).toBe('lesson');
  expect(teachingContext('lesson-coach', '不要备课')).toBeUndefined();
});

it('builds editable Word paragraphs with escaped text and headings', async () => {
  const doc = await JSZip.loadAsync(
    await prepareWorkFile({
      filename: '会议纪要.docx',
      content: '# 讨论纪要\n## 决定\n- A & B < 3',
    }),
  );
  const xml = await doc.file('word/document.xml')!.async('string');
  expect(xml).toContain('讨论纪要');
  expect(xml).toContain('Heading1');
  expect(xml).toContain('A &amp; B &lt; 3');
});
it('preserves literal strings, numeric cells, blanks and columns beyond Z in Excel', async () => {
  const data = [
    Array.from({ length: 27 }, (_, i) => '列' + i),
    ['001', '=1+1', 0, null, true, ...Array(22).fill('甲&乙')],
  ];
  const book = await JSZip.loadAsync(
    await prepareWorkFile({ filename: '汇总.xlsx', content: JSON.stringify(data) }),
  );
  const xml = await book.file('xl/worksheets/sheet1.xml')!.async('string');
  expect(xml).toContain('A1:AA2');
  expect(xml).toContain('>001<');
  expect(xml).toContain('>=1+1<');
  expect(xml).not.toContain('<f>');
  expect(xml).toContain('r="C2"><v>0</v>');
  expect(xml).not.toContain('r="D2"');
  expect(xml).toContain('甲&amp;乙');
});
it.each(['[[],[]]', '[[1],[2,3]]', '[[{}]]', '[[1e500]]', 'not JSON'])(
  'rejects invalid Excel data %s',
  async (content) => {
    await expect(prepareWorkFile({ filename: '表.xlsx', content })).rejects.toThrow();
  },
);
