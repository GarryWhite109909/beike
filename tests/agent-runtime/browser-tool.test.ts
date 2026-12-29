import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { buildBrowserTool, browserPromptBlock } from '@/lib/server/agent-runtime/browser-tool';

const okResult = {
  ok: true,
  title: 'Demo',
  url: 'http://127.0.0.1:3000/',
  text: 'Hello page',
  interactive: [{ tag: 'button', id: 'go', text: 'Go' }],
  performed: ['click #go'],
  errors: [],
  warnings: [],
  screenshots: [{ label: 'page', data: '/9j/AAAA' }],
};

describe('browser tool', () => {
  it('supports inline HTML without a workspace root', async () => {
    const run = vi.fn(async () => ({
      ok: true,
      title: 'inline',
      text: 'ready',
      elements: [],
      screenshots: [],
      consoleErrors: [],
      logs: [],
    }));
    const tool = buildBrowserTool({ supportsVision: true, run }) as unknown as {
      execute: (id: string, params: unknown) => Promise<{ details?: unknown }>;
    };
    await tool.execute('inline', { html: '<!doctype html><html><body>ready</body></html>' });
    expect(run).toHaveBeenCalledWith(
      expect.objectContaining({ html: '<!doctype html><html><body>ready</body></html>' }),
      undefined,
    );
  });
  it('returns page summary and attaches screenshots only for vision models', async () => {
    const run = vi.fn(async () => okResult);
    const vision = buildBrowserTool({ supportsVision: true, run }) as unknown as {
      execute: (
        id: string,
        p: unknown,
        s?: AbortSignal,
      ) => Promise<{ content: { type: string; text?: string }[]; details: unknown }>;
    };
    const out = await vision.execute('c1', {
      url: 'http://127.0.0.1:3000/',
      steps: [{ action: 'click', selector: '#go' }],
    });
    expect(run).toHaveBeenCalledWith(
      expect.objectContaining({
        url: 'http://127.0.0.1:3000/',
        screenshot: true,
        steps: [{ action: 'click', selector: '#go' }],
      }),
      undefined,
    );
    expect(out.content).toHaveLength(2);
    expect(out.content[1]!.type).toBe('image');
    expect(out.details).toMatchObject({ ok: true, attachedScreenshots: 1, interactiveCount: 1 });

    const textOnly = buildBrowserTool({
      supportsVision: false,
      run: vi.fn(async () => okResult),
    }) as unknown as {
      execute: (
        id: string,
        p: unknown,
      ) => Promise<{ content: { type: string }[]; details: unknown }>;
    };
    const textOut = await textOnly.execute('c2', { url: 'http://127.0.0.1:3000/' });
    expect(textOut.content).toHaveLength(1);
    expect(textOut.details).toMatchObject({ attachedScreenshots: 0 });
  });

  it('validates arguments and reports browser failures as errors', async () => {
    const tool = buildBrowserTool({ run: vi.fn(async () => okResult) }) as unknown as {
      execute: (
        id: string,
        p: unknown,
      ) => Promise<{ content: { text: string }[]; isError?: boolean }>;
    };
    await expect(tool.execute('c1', {})).rejects.toThrow(/Provide url.*html/);
    await expect(tool.execute('c1', { url: 'http://x', html: '<p>x</p>' })).rejects.toThrow(
      /exactly one of/,
    );
    await expect(
      tool.execute('c1', { url: 'http://x', steps: [{ action: 'click' }] }),
    ).rejects.toThrow(/selector/);
    const failing = buildBrowserTool({
      run: vi.fn(async () => ({ ok: false, error: 'boom' })),
    }) as unknown as {
      execute: (
        id: string,
        p: unknown,
      ) => Promise<{ content: { text: string }[]; isError?: boolean }>;
    };
    const out = await failing.execute('c1', { url: 'http://x' });
    expect(out.isError).toBe(true);
    expect(out.content[0]!.text).toContain('Browser task failed: boom');
    expect(browserPromptBlock()).toContain('browser');
  });

  it('forwards a bounded browser program and exposes observations', async () => {
    const run = vi.fn(async () => ({
      ...okResult,
      observations: [
        { label: 'hero', selector: '#hero', text: 'Binary stars', rect: { width: 720, height: 480 } },
      ],
      screenshots: [
        { label: 'desktop', data: '/9j/AAAA' },
        { label: 'phone', data: '/9j/BBBB' },
      ],
    }));
    const tool = buildBrowserTool({ supportsVision: true, run }) as unknown as {
      execute: (id: string, p: unknown) => Promise<{ content: { type: string; text?: string }[] }>;
    };
    const program = [
      { action: 'viewport', width: 1280, height: 720 },
      { action: 'assert', selector: '#hero', condition: 'visible' },
      { action: 'inspect', selector: '#hero', label: 'hero', fields: ['text', 'rect'] },
      { action: 'state', path: '__demo.status', label: 'status' },
      { action: 'screenshot', label: 'desktop' },
    ];
    const out = await tool.execute('c1', { html: '<main id="hero">x</main>', program, timeoutMs: 120000 });
    expect(run).toHaveBeenCalledWith(
      expect.objectContaining({ html: '<main id="hero">x</main>', program, timeoutMs: 120000 }),
      undefined,
    );
    expect(out.content[0]!.text).toContain('hero');
    expect(out.content.filter((item) => item.type === 'image')).toHaveLength(2);
    expect(browserPromptBlock()).toContain('500 operations');
  });

  it('does not accept legacy steps together with a program', async () => {
    const tool = buildBrowserTool({ run: vi.fn(async () => okResult) }) as unknown as {
      execute: (id: string, p: unknown) => Promise<unknown>;
    };
    await expect(
      tool.execute('c1', {
        html: '<p>x</p>',
        steps: [{ action: 'wait' }],
        program: [{ action: 'wait' }],
      }),
    ).rejects.toThrow(/either steps or program/);
  });

  it('forwards a JavaScript script, returns its logs and result, and saves captures in the workspace', async () => {
    const workspaceRoot = mkdtempSync(path.join(tmpdir(), 'zhixu-browser-test-'));
    try {
      writeFileSync(path.join(workspaceRoot, 'artifact.html'), '<p>built</p>', 'utf8');
      const run = vi.fn(async () => ({
        ...okResult,
        performed: ['evaluate', 'screenshot desktop'],
        logs: ['counter 2'],
        scriptResult: '{"after":2}',
        screenshots: [{ label: 'desktop 1', data: Buffer.from('jpeg-bytes').toString('base64') }],
      }));
      const tool = buildBrowserTool({ supportsVision: true, workspaceRoot, run }) as unknown as {
        execute: (
          id: string,
          p: unknown,
        ) => Promise<{ content: { type: string; text?: string }[]; details: Record<string, unknown> }>;
      };
      const script = "const n = await page.evaluate(() => 1 + 1); console.log('counter', n); return { after: n };";
      const out = await tool.execute('c1', {
        file: 'artifact.html',
        script,
        timeoutMs: 420000,
        maxScreenshots: 6,
      });
      expect(run).toHaveBeenCalledWith(
        expect.objectContaining({
          filePath: path.join(workspaceRoot, 'artifact.html'),
          script,
          timeoutMs: 420000,
          maxScreenshots: 6,
        }),
        undefined,
      );
      const summary = JSON.parse(out.content[0]!.text!);
      expect(summary.trusted.logs).toEqual(['counter 2']);
      expect(summary.trusted.scriptResult).toBe('{"after":2}');
      expect(summary.trusted.savedScreenshots).toHaveLength(1);
      const saved = summary.trusted.savedScreenshots[0] as { path: string };
      expect(saved.path.startsWith('.zhixu/qa/')).toBe(true);
      expect(readFileSync(path.join(workspaceRoot, saved.path), 'utf8')).toBe('jpeg-bytes');
      expect(out.content.filter((item) => item.type === 'image')).toHaveLength(1);
      expect(out.details.savedScreenshots).toHaveLength(1);
    } finally {
      rmSync(workspaceRoot, { recursive: true, force: true });
    }
  });

  it('rejects mixing script with steps or program and reports script logs on failure', async () => {
    const tool = buildBrowserTool({ run: vi.fn(async () => okResult) }) as unknown as {
      execute: (
        id: string,
        p: unknown,
      ) => Promise<{ content: { text: string }[]; isError?: boolean }>;
    };
    await expect(
      tool.execute('c1', { html: '<p>x</p>', script: 'return 1', program: [{ action: 'wait' }] }),
    ).rejects.toThrow(/either script or steps\/program/);
    await expect(
      tool.execute('c1', { file: 'artifact.html', script: 'return 1' }),
    ).rejects.toThrow(/desktop workspace/);
    const failing = buildBrowserTool({
      run: vi.fn(async () => ({ ok: false, error: 'Browser script failed: boom', logs: ['line one'] })),
    }) as unknown as {
      execute: (id: string, p: unknown) => Promise<{ content: { text: string }[]; isError?: boolean }>;
    };
    const out = await failing.execute('c1', { html: '<p>x</p>', script: 'throw Error("boom")' });
    expect(out.isError).toBe(true);
    expect(out.content[0]!.text).toContain('line one');
  });

  it('allows a script without an initial page so it can navigate itself', async () => {
    const run = vi.fn(async () => okResult);
    const tool = buildBrowserTool({ run }) as unknown as {
      execute: (id: string, p: unknown) => Promise<unknown>;
    };
    await tool.execute('c1', { script: 'await page.goto("http://127.0.0.1:3000/"); return 1;' });
    expect(run).toHaveBeenCalledWith(
      expect.objectContaining({ script: expect.stringContaining('page.goto') }),
      undefined,
    );
  });
});
