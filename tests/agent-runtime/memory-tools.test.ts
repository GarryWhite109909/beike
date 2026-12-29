import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { AgentTool } from '@earendil-works/pi-agent-core';
import { buildMemoryTools, memoryPromptBlock } from '@/lib/server/agent-runtime/memory-tools';

let dir: string | undefined;
afterEach(() => {
  if (dir) rmSync(dir, { recursive: true, force: true });
  dir = undefined;
});

const toolsFor = (ownerId: string, memoryRoot: string) => {
  const map = new Map(buildMemoryTools({ ownerId, memoryRoot }).map((tool) => [tool.name, tool]));
  const run = async (name: string, params: unknown) => {
    const tool = map.get(name) as unknown as {
      execute: (
        id: string,
        p: unknown,
      ) => Promise<{ content: { text: string }[]; details: unknown }>;
    };
    return {
      text: (await tool.execute('c', params)).content[0]!.text,
      result: await tool.execute('c', params),
    };
  };
  return { map, run };
};

describe('long-term memory tools', () => {
  it('saves, reads, searches and deletes per-owner notes', async () => {
    dir = mkdtempSync(join(tmpdir(), 'zhixu-mem-'));
    const a = toolsFor('owner-a', dir);
    expect([...a.map.keys()].sort()).toEqual([
      'memory_delete',
      'memory_read',
      'memory_search',
      'memory_write',
    ]);
    await a.run('memory_write', {
      key: 'user-prefs',
      description: '课堂风格偏好',
      content: '喜欢先用生活例子再给定义。',
    });
    expect((await a.run('memory_read', { key: 'user-prefs' })).text).toContain('生活例子');
    const search = await a.run('memory_search', { query: '课堂' });
    expect(search.text).toContain('user-prefs');
    expect(search.text).toContain('课堂风格偏好');
    const b = toolsFor('owner-b', dir);
    expect((await b.run('memory_search', {})).text).toContain('No saved memories');
    expect((await b.run('memory_read', { key: 'user-prefs' })).text).toContain('not found');
    await a.run('memory_delete', { key: 'user-prefs' });
    expect((await a.run('memory_read', { key: 'user-prefs' })).text).toContain('not found');
    expect(memoryPromptBlock()).toContain('memory_search');
  });
});
