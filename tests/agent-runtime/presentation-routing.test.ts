import { describe, expect, it, vi } from 'vitest';
import type { AgentMessage } from '@earendil-works/pi-agent-core';
import {
  listSkills,
  availableSkillsPromptBlock,
  createNativeSkillReadTool,
  skillReadFromTranscript,
} from '@/lib/server/agent-runtime/skills';
import { preloadConstraintTarget } from '@/lib/server/agent-runtime/skill-preload';
import { MARKET_PLUGINS } from '@/lib/market/catalog';

const names = [
  'slide-typography',
  'slide-art-direction',
  'slide-evidence',
  'slide-diagram',
  'slide-sequence',
];
describe('presentation skill composition', () => {
  it('exposes independently readable specialists without eagerly injecting their rules', async () => {
    const all = await listSkills();
    const catalog = availableSkillsPromptBlock(all);
    const director = all.find((s) => s.name === 'presentation-design')!;
    const plugin = MARKET_PLUGINS.find((i) => i.name === 'zhixu-ppt')!;
    const activated = vi.fn();
    const reader = createNativeSkillReadTool(all, activated);
    for (const name of names) {
      const skill = all.find((s) => s.name === name)!;
      expect(skill.supplemental).toBe(true);
      expect(skill.slideGuidance?.length).toBeGreaterThan(30);
      expect(director.content).toContain(name);
      expect(plugin.provides.skills).toContain(name);
      expect(catalog).toContain('<name>' + name + '</name>');
      expect(catalog).not.toContain(skill.slideGuidance!);
    }
    const art = all.find((s) => s.name === 'slide-art-direction')!;
    const result = await reader.execute('read-one', { path: art.filePath });
    expect(result.details).toMatchObject({ skill: art.id });
    expect(activated).toHaveBeenCalledTimes(1);
    expect(activated).toHaveBeenCalledWith(art);
  });

  it('bundles and routes the end-to-end PPT workflow', async () => {
    const all = await listSkills();
    const workflow = all.find((skill) => skill.name === 'ppt-workflow');
    expect(workflow).toBeDefined();
    expect(workflow?.source).toBe('builtin');
    expect(workflow?.title).toContain('PPT');
    expect(workflow?.content).toContain('audit_slide_layout');
    expect(workflow?.content).toContain('render_scene_preview');
    expect(workflow?.content).toContain('references/review-rubric.md');
    const plugin = MARKET_PLUGINS.find((item) => item.name === 'zhixu-ppt')!;
    expect(plugin.provides.skills).toContain('ppt-workflow');
    expect(plugin.provides.promptBlock).toContain('ppt-workflow');
  });

  it('preserves the teaching owner through selection, recovery and later helpers', async () => {
    const all = await listSkills();
    const get = (name: string) => all.find((s) => s.name === name)!;
    const teaching = get('lecture-style');
    const helpers = [
      'stage-design',
      'presentation-design',
      ...names,
      'slide-dsl',
      'slide-craft',
      'page-clone',
    ].map(get);
    expect(preloadConstraintTarget(helpers)).toBeUndefined();
    expect(preloadConstraintTarget([teaching, ...helpers])).toBe(teaching);
    const messages = [teaching, ...helpers].flatMap((skill, i) => [
      {
        role: 'assistant',
        content: [
          { type: 'toolCall', name: 'read', id: String(i), arguments: { path: skill.filePath } },
        ],
      },
      { role: 'toolResult', toolName: 'read', toolCallId: String(i), isError: false, content: [] },
    ]) as unknown as AgentMessage[];
    expect(skillReadFromTranscript(messages, all)).toBe(teaching);
    expect(skillReadFromTranscript(messages.slice(2), all)).toBeNull();
  });
});
