import { dirname, join } from 'node:path';
import { createNativeSkillReadTool } from '@/lib/server/agent-runtime/skills';
import { expect, it } from 'vitest';
import {
  launchGroups,
  toggleOption,
  decodeLaunchOptions,
} from '@/lib/agent-runtime/launch-options';
import { launchGuidance } from '@/lib/server/agent-runtime/launch-guidance';
import { listSkills } from '@/lib/server/agent-runtime/skills';
it('switches one template, toggles it off and keeps independent multiple selections', () => {
  const [templates] = launchGroups('ppt-workflow');
  expect(toggleOption(['story'], templates, 'lecture')).toEqual(['lecture']);
  expect(toggleOption(['story'], templates, 'story')).toEqual([]);
  expect(toggleOption(['check'], launchGroups('lesson-coach')[1], 'model')).toEqual([
    'check',
    'model',
  ]);
  expect(decodeLaunchOptions(undefined, ['lecture'])).toBeNull();
});
it('uses only server-owned methods and installed companions', async () => {
  const skills = await listSkills();
  for (const skill of skills) {
    for (const group of launchGroups(skill.name)) {
      for (const [id, label] of Object.entries(group.choices)) {
        const { prompt } = launchGuidance(skill, [id], skills);
        expect(prompt).toContain(label);
        expect(prompt).not.toContain('undefined');
      }
    }
  }
  const lesson = skills.find((s) => s.name === 'lesson-coach')!;
  expect(
    launchGuidance(lesson, ['slides', 'model'], skills)
      .skills.map((s) => s.name)
      .sort(),
  ).toEqual(['interactive-lab', 'ppt-workflow']);
  expect(launchGuidance(lesson, ['slides'], [lesson]).skills).toEqual([]);
  expect(launchGuidance(lesson, ['story'], skills).prompt).toBe('');
  expect(launchGuidance(null, ['slides'], skills).prompt).toBe('');
});

it.each([
  'office-writing',
  'data-analysis',
  'deep-research',
  'lesson-coach',
  'interactive-lab',
  'ppt-workflow',
])('reads the requested %s reference with the installed skill reader', async (name) => {
  const skill = (await listSkills()).find((s) => s.name === name)!;
  expect(skill.content).toContain('references/review.md');
  const reader = createNativeSkillReadTool([skill], () => {
    throw Error('A reference is not a skill activation');
  });
  const result = await reader.execute('read-reference', {
    path: join(dirname(skill.filePath), 'references/review.md'),
  });
  expect(result.content[0]).toMatchObject({ type: 'text', text: expect.stringMatching(/^# /) });
});
