import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { buildWorkspaceFsTools } from '@/lib/server/agent-runtime/workspace-fs';

const PNG_1X1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  'base64',
);

let root: string | undefined;
afterEach(() => {
  if (root) rmSync(root, { recursive: true, force: true });
  root = undefined;
});

function makeTools(supportsVision: boolean) {
  root = mkdtempSync(join(tmpdir(), 'zhixu-ws-media-'));
  const tools = buildWorkspaceFsTools({ sessionId: 's1', workspaceRoot: root, supportsVision });
  const run = async (name: string, params: unknown) =>
    (
      tools.find((tool) => tool.name === name) as unknown as {
        execute: (
          id: string,
          p: unknown,
        ) => Promise<{
          content: Array<{ type: string; text?: string; mimeType?: string; data?: string }>;
          details?: Record<string, unknown>;
          isError?: boolean;
        }>;
      }
    ).execute('call', params);
  return { root, run };
}

describe('workspace fs_read media support', () => {
  it('returns an image observation for vision models and records the read', async () => {
    const { root, run } = makeTools(true);
    writeFileSync(join(root, 'pic.png'), PNG_1X1);
    const result = await run('fs_read', { path: 'pic.png' });
    expect(result.isError).toBeUndefined();
    expect(result.content[0]).toMatchObject({ type: 'text' });
    expect(result.content[0]!.text).toContain('pic.png (image/png');
    expect(result.content[1]).toMatchObject({
      type: 'image',
      mimeType: 'image/png',
      data: PNG_1X1.toString('base64'),
    });
    expect(result.details).toMatchObject({
      path: 'pic.png',
      media: 'image/png',
      bytes: PNG_1X1.length,
    });
  });

  it('refuses image observations when the model has no image input', async () => {
    const { root, run } = makeTools(false);
    writeFileSync(join(root, 'pic.jpg'), Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]));
    await expect(run('fs_read', { path: 'pic.jpg' })).rejects.toThrow(
      /does not support image input/,
    );
  });

  it('extracts text from a PDF file with line paging', async () => {
    const { root, run } = makeTools(false);
    const doc = await PDFDocument.create();
    const page = doc.addPage([320, 200]);
    const font = await doc.embedFont(StandardFonts.Helvetica);
    page.drawText('Hello PDF Text 123', { x: 20, y: 100, size: 14, font });
    writeFileSync(join(root, 'doc.pdf'), Buffer.from(await doc.save()));
    const result = await run('fs_read', { path: 'doc.pdf' });
    const text = result.content[0]!.text ?? '';
    expect(text).toContain('Hello PDF Text 123');
    expect(text).toContain('extracted text');
    expect(result.details).toMatchObject({ path: 'doc.pdf', extracted: 'pdf-text' });
  });

  it('renders Jupyter notebook cells with outputs', async () => {
    const { root, run } = makeTools(false);
    const notebook = {
      nbformat: 4,
      cells: [
        { cell_type: 'markdown', source: ['# Demo', 'Some text'], outputs: [] },
        {
          cell_type: 'code',
          source: ["print('hi')"],
          outputs: [
            { output_type: 'stream', text: ['hi'] },
            { output_type: 'error', ename: 'ValueError', evalue: 'bad' },
          ],
        },
      ],
    };
    writeFileSync(join(root, 'demo.ipynb'), JSON.stringify(notebook));
    const result = await run('fs_read', { path: 'demo.ipynb' });
    const text = result.content[0]!.text ?? '';
    expect(text).toContain('# %% Cell 1 [markdown]');
    expect(text).toContain('# Demo');
    expect(text).toContain('# %% Cell 2 [code]');
    expect(text).toContain("print('hi')");
    expect(text).toContain('# --- output ---');
    expect(text).toContain('ValueError: bad');
    expect(text).toContain('rendered notebook');
    expect(result.details).toMatchObject({ rendered: 'notebook' });
  });

  it('reports an unreadable PDF without leaking parser internals', async () => {
    const { root, run } = makeTools(false);
    writeFileSync(join(root, 'broken.pdf'), '%PDF-1.7\nnot really a pdf');
    await expect(run('fs_read', { path: 'broken.pdf' })).rejects.toThrow(
      /Could not extract text from PDF broken\.pdf/,
    );
  });
});
