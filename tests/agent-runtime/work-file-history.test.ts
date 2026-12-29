import { expect, it, vi } from 'vitest';
import {
  buildFileRevisionTools,
  buildPublishFileTool,
  findPublishedFile,
} from '@/lib/server/agent-runtime/publish-file';
import {
  fileKey,
  applyRevision,
  type WorkFile,
} from '@/lib/server/agent-runtime/work-file-history';
const original = { filename: '周报.docx', content: '# 周报\n日期 12 月 1 日\n- 甲乙\n- 甲丙' };
const signal = new AbortController().signal;
function session(file: WorkFile = original) {
  const rows: unknown[] = [];
  const add = (message: unknown) =>
    rows.push({ id: rows.length + 1, type: 'message_end', data: { message } });
  const call = (id: string, name: string, args: unknown) =>
    add({ role: 'assistant', content: [{ type: 'toolCall', id, name, arguments: args }] });
  const receipt = (id: string, name: string, key: string, isError = false) =>
    add({ role: 'toolResult', toolName: name, toolCallId: id, details: { key }, isError });
  call('init', 'publish_file', file);
  receipt('init', 'publish_file', fileKey(file));
  const store = {
    readEventsAfter: vi
      .fn()
      .mockImplementation(async (id: string, after: number, limit: number) =>
        id === 's' ? rows.slice(after, after + limit) : [],
      ),
  };
  const flush = vi.fn().mockResolvedValue(undefined);
  const [read, edit] = buildFileRevisionTools('s', store, flush);
  const inspect = async (args: unknown) =>
    JSON.parse(
      ((await read!.execute('r', args as never)).content[0] as { text: string }).text.split(
        '\n',
      )[1]!,
    );
  const revise = async (key: string, before: string, after: string) => {
    const args = { key, edits: [{ before, after }] },
      id = String(rows.length);
    call(id, 'revise_file', args);
    const result = await edit!.execute(id, args as never);
    const details = result.details as { key: string; href: string };
    expect(details.href.endsWith(details.key)).toBe(true);
    receipt(id, 'revise_file', details.key);
    return details.key;
  };
  return {
    flush,
    inspect,
    revise,
    call,
    receipt,
    store,
    add,
    find: (key: string) => findPublishedFile(store, 's', key, signal),
  };
}
it('edits across pages of history, supports a branch and undo, keeps all previous links', async () => {
  const { flush, inspect, revise, find, add, store } = session();
  for (let i = 0; i < 105; i++) add({ role: 'user', content: 'other' });
  const key = fileKey(original);
  const first = await revise(key, '1 日', '8 日');
  const second = await revise(first, '甲乙', '丙丁');
  const branch = await revise(key, '甲乙', '甲丁');
  expect((await find(key))?.content).toEqual(original.content);
  expect((await find(first))?.content).toContain('甲乙');
  expect((await find(second))?.content).toBe('# 周报\n日期 12 月 8 日\n- 丙丁\n- 甲丙');
  expect((await find(branch))?.content).toContain('1 日');
  expect(await revise(first, '8 日', '1 日')).toBe(key);
  expect((await inspect({})).versions[0]).toMatchObject({ confirmed: true, key });
  expect((await inspect({ key: second, search: '丙丁' })).source).toContain('丙丁');
  expect(flush).toHaveBeenCalled();
  expect(await findPublishedFile(store, 'other', second, signal)).toBeUndefined();
});
it('does not reconstruct failed, user-supplied or mismatched revisions', async () => {
  const { call, receipt, find, add } = session(),
    fake = 'a'.repeat(64);
  const change = { key: fileKey(original), edits: [{ before: '甲乙', after: 'test' }] };
  const actual = fileKey(applyRevision(original, change));
  add({
    role: 'user',
    content: [{ type: 'toolCall', id: '1', name: 'revise_file', arguments: change }],
  });
  receipt('1', 'revise_file', actual);
  call('2', 'revise_file', change);
  receipt('2', 'revise_file', actual, true);
  call('3', 'revise_file', change);
  receipt('3', 'revise_file', fake);
  expect(await find(actual)).toBeUndefined();
  expect(await find(fake)).toBeUndefined();
});
it('uses the same Excel validator on revisions', async () => {
  const book = { filename: '表.xlsx', content: '[["编号","金额"],["001",23]]' };
  const { revise, find } = session(book);
  const next = await revise(fileKey(book), '23', '28');
  expect((await find(next))?.content).toBe('[["编号","金额"],["001",28]]');
  await expect(revise(next, ',28', '')).rejects.toThrow(/width/);
});
it('applies edits atomically, preserves literal dollars and checks', () => {
  const file: WorkFile = {
    filename: '图.html',
    modelCheck: 'spatial',
    content: 'aabb',
    checks: [{ action: 'contains', id: 'value', value: '2' }],
  };
  const next = applyRevision(file, {
    key: fileKey(file),
    edits: [
      { before: 'bb', after: '$&' },
      { before: 'aa', after: 'bb' },
    ],
  });
  expect(next).toEqual({ ...file, content: 'bb$&' });
});
it.each([
  ['甲', 'ambiguous'],
  ['星期一', 'not found'],
  ['甲乙', 'No changes'],
])('rejects %s', (before, error) => {
  expect(() =>
    applyRevision(original, { key: fileKey(original), edits: [{ before, after: before }] }),
  ).toThrow(error);
});
it('rejects overlapping changes', () => {
  expect(() =>
    applyRevision(original, {
      key: fileKey(original),
      edits: [
        { before: '甲乙', after: 'x' },
        { before: '- 甲乙', after: 'y' },
      ],
    }),
  ).toThrow(/overlap/);
});
it('requires an observable result for HTML checks', async () => {
  await expect(
    buildPublishFileTool('s').execute('c', {
      filename: '图.html',
      content: 'test',
      checks: [{ action: 'click', id: 'a' }],
    } as never),
  ).rejects.toThrow(/assertion/);
});
