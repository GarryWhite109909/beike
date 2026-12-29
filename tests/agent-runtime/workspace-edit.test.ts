import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { applyExactEdit } from '@/lib/server/agent-runtime/workspace-edit';
import { buildWorkspaceFsTools } from '@/lib/server/agent-runtime/workspace-fs';

describe('applyExactEdit', () => {
  it('keeps a leading BOM and matches a CRLF file with LF oldText', () => {
    const outcome = applyExactEdit('\uFEFFa\r\nb\r\nc', 'a\nb', 'A\nB', false);
    expect(outcome).toEqual({ ok: true, text: '\uFEFFA\r\nB\r\nc', occurrences: 1 });
  });

  it('matches oldText that carries the BOM it saw at the start of line 1', () => {
    const outcome = applyExactEdit('\uFEFFabc\ndef', '\uFEFFabc', 'xyz', false);
    expect(outcome).toEqual({ ok: true, text: 'xyz\ndef', occurrences: 1 });
  });

  it('reports ambiguity and supports replaceAll with CRLF fallback', () => {
    expect(applyExactEdit('x x', 'x', 'y', false)).toEqual({
      ok: false,
      reason: 'ambiguous',
      occurrences: 2,
    });
    expect(applyExactEdit('x x', 'x', 'y', true)).toEqual({
      ok: true,
      text: 'y y',
      occurrences: 2,
    });
    expect(applyExactEdit('a\r\nb\r\na\r\nb', 'a\nb', 'z', true)).toEqual({
      ok: true,
      text: 'z\r\nz',
      occurrences: 2,
    });
  });

  it('leaves LF files untouched and reports misses', () => {
    expect(applyExactEdit('one\ntwo', 'one\ntwo', 'three', false)).toEqual({
      ok: true,
      text: 'three',
      occurrences: 1,
    });
    expect(applyExactEdit('one\ntwo', 'missing', 'x', false)).toEqual({
      ok: false,
      reason: 'not_found',
      occurrences: 0,
    });
  });
});

describe('workspace fs_edit with Windows-style files', () => {
  let root: string | undefined;
  afterEach(() => {
    if (root) rmSync(root, { recursive: true, force: true });
    root = undefined;
  });

  it('edits a BOM + CRLF file after fs_read and preserves its encoding', async () => {
    root = mkdtempSync(join(tmpdir(), 'zhixu-edit-'));
    writeFileSync(join(root, 'win.txt'), '\uFEFFline one\r\nline two\r\nline three\r\n', 'utf8');
    const tools = buildWorkspaceFsTools({ sessionId: 's1', workspaceRoot: root });
    const run = async (name: string, params: unknown) =>
      tools.find((tool) => tool.name === name)!.execute('call', params as never);
    await run('fs_read', { path: 'win.txt' });
    const edited = await run('fs_edit', {
      path: 'win.txt',
      oldText: 'line one\nline two',
      newText: 'line ONE\nline two',
    });
    expect((edited as { isError?: boolean }).isError).not.toBe(true);
    expect(readFileSync(join(root, 'win.txt'), 'utf8')).toBe(
      '\uFEFFline ONE\r\nline two\r\nline three\r\n',
    );
  });
});
