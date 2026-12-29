import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { loadMcpTools } from '@/lib/server/agent-runtime/mcp-tools';

let dir: string | undefined;
afterEach(() => {
  if (dir) rmSync(dir, { recursive: true, force: true });
  dir = undefined;
});

describe('MCP stdio tools', () => {
  it('discovers tools from a configured server and calls them', async () => {
    dir = mkdtempSync(join(tmpdir(), 'zhixu-mcp-'));
    const cfg = join(dir, 'mcp.json');
    writeFileSync(
      cfg,
      JSON.stringify({
        mcpServers: {
          echo: {
            command: process.execPath,
            args: [resolve('tests/agent-runtime/fixtures/mcp-echo-server.mjs')],
          },
          broken: { command: 'definitely-not-a-real-command-xyz' },
        },
      }),
    );
    const result = await loadMcpTools({ configPath: cfg });
    try {
      expect(result.servers).toEqual(['echo']);
      expect(result.tools.map((tool) => tool.name)).toEqual(['mcp__echo__echo_text']);
      expect(result.promptBlock).toContain('Connected MCP servers: echo');
      const tool = result.tools[0] as unknown as {
        execute: (
          id: string,
          args: unknown,
        ) => Promise<{ content: { text: string }[]; details: unknown; isError?: boolean }>;
      };
      const out = await tool.execute('c1', { text: 'hi' });
      expect(out.content[0]!.text).toBe('echo:hi');
      expect(out.details).toMatchObject({ server: 'echo', tool: 'echo_text', isError: false });
      expect(out.isError).toBeUndefined();
    } finally {
      await result.close();
    }
  });

  it('returns no tools when the config is missing or malformed', async () => {
    const missing = await loadMcpTools({
      configPath: join(tmpdir(), 'no-such-mcp-config-xyz.json'),
    });
    expect(missing.tools).toEqual([]);
    dir = mkdtempSync(join(tmpdir(), 'zhixu-mcp-'));
    const bad = join(dir, 'mcp.json');
    writeFileSync(bad, '{not json');
    const broken = await loadMcpTools({ configPath: bad });
    expect(broken.tools).toEqual([]);
    expect(broken.promptBlock).toBeUndefined();
  });
});
