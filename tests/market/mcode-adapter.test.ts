import { describe, expect, it } from 'vitest';

import {
  MCODE_MANIFEST_PATH,
  mcodeItemFromReport,
  readMcodePluginPackage,
} from '@/lib/market/adapters/mcode';

const pack = (manifest: unknown, extra: [string, string][] = []) =>
  new Map<string, string>([
    [MCODE_MANIFEST_PATH, JSON.stringify(manifest)],
    ['skills/pptx/SKILL.md', '---\nname: pptx\ndescription: d\n---\n'],
    ...extra,
  ]);

describe('mcode plugin adapter', () => {
  it('reads a skill-only package', () => {
    const report = readMcodePluginPackage(
      pack({
        name: 'ppt',
        displayName: 'PPT',
        version: '1.2.3',
        author: 'MiniMax',
        description: 'read and write pptx',
        category: 'Office',
        skills: ['skills/pptx/SKILL.md'],
      }),
    );
    expect(report).toMatchObject({
      id: 'plugin:ppt',
      name: 'ppt',
      title: 'PPT',
      version: '1.2.3',
      author: 'MiniMax',
      category: 'Office',
      skills: ['pptx'],
      unsupported: [],
      importable: true,
    });
  });

  it('reports what this runtime cannot host', () => {
    const report = readMcodePluginPackage(
      pack({
        name: 'ppt',
        skills: ['skills/pptx/SKILL.md'],
        mcpServers: ['ppt.mcp.json'],
        hooks: ['hooks/hooks.json'],
        apps: [],
      }),
    );
    expect(report?.unsupported.map((entry) => entry.feature)).toEqual(['mcpServers', 'hooks']);
    expect(report?.importable).toBe(false);
  });

  it('ignores a skill reference the package does not carry', () => {
    const report = readMcodePluginPackage(
      pack({ name: 'ppt', skills: ['skills/pptx/SKILL.md', 'skills/ghost/SKILL.md'] }),
    );
    expect(report?.skills).toEqual(['pptx']);
  });

  it('returns null without a usable manifest', () => {
    expect(readMcodePluginPackage(new Map())).toBeNull();
    expect(readMcodePluginPackage(new Map([[MCODE_MANIFEST_PATH, '{oops']]))).toBeNull();
    expect(readMcodePluginPackage(pack({ displayName: 'no name' }))).toBeNull();
  });

  it('turns a report into a reserved market item', () => {
    const report = readMcodePluginPackage(
      pack({ name: 'ppt', skills: ['skills/pptx/SKILL.md'], mcpServers: ['ppt.mcp.json'] }),
    );
    const item = mcodeItemFromReport(report!);
    expect(item.availability).toBe('reserved');
    expect(item.adapter).toBe('mcode');
    expect(item.provides.skills).toEqual(['pptx']);
    expect(item.unavailableReason).toContain('mcpServers');
  });
});