import { dirname, join } from 'node:path';
import { expect, it } from 'vitest';
import {
  listSkills,
  createNativeSkillReadTool,
  readSkillFileText,
} from '@/lib/server/agent-runtime/skills';
import { intentSkillsForText } from '@/lib/server/agent-runtime/skill-intent';
import { buildSkillPreload } from '@/lib/server/agent-runtime/skill-preload';
import { usesDocumentWorkflow } from '@/lib/server/agent-runtime/runner-contract';

it.each([
  '帮我做一个“双星系统”模型',
  '打点计时器的 3D 模型',
  '3D模型',
  '帮我做一个花的立体模型',
  '做个能旋转的古建筑模型',
  '制作大学光学课的波场三维模型',
  '给我做一座可以从背面看的拱桥',
])(
  'loads the shipped standalone skill and isolates classroom guidance for %s',
  async (text) => {
    const skills = await listSkills();
    const result = await buildSkillPreload({
      text,
      skills,
      transcript: [],
      intent: intentSkillsForText(text, skills),
      model: { api: 'openai-completions', provider: 'test', id: 'driver' },
      readSkillFile: readSkillFileText,
    });
    expect(result.injected.map((s) => s.id)).toEqual(['interactive-lab']);
    const lab = result.injected[0]!;
    expect(result.text).toBe(text);
    expect(lab.title).toEqual('交互建模与科学仿真');
    expect(usesDocumentWorkflow(lab.name)).toBe(false);
    expect(JSON.stringify(result.messages)).not.toContain('SET_WIDGET_STATE');
    const reference = await createNativeSkillReadTool(skills, () => {}).execute('ref', {
      path: join(dirname(lab.filePath), 'references', 'classroom.md'),
    });
    expect(JSON.stringify(reference.content)).toContain('SET_WIDGET_STATE');
  },
);

it('discovers and reads the inquiry reference without preloading lesson planning', async () => {
  const skills = await listSkills();
  const text = '帮我做一个交互地图';
  const intent = intentSkillsForText(text, skills);
  const preload = await buildSkillPreload({
    text,
    skills,
    transcript: [],
    intent,
    model: { api: 'openai-completions', provider: 'test', id: 'driver' },
    readSkillFile: readSkillFileText,
  });
  expect(preload.injected.map((s) => s.name)).toEqual(['interactive-inquiry']);
  const ref = await createNativeSkillReadTool(skills, () => {}).execute('ref', {
    path: join(dirname(intent[0]!.filePath), 'references', 'patterns.md'),
  });
  expect(JSON.stringify(ref.content)).toContain('地理信息系统');
});

it.each([
  ['interactive-lab', 'cube.html', '__openmaic3d'],
  ['interactive-inquiry', 'archive.html', '教学模拟'],
])('makes %s examples available on demand', async (name, file, marker) => {
  const skills = await listSkills();
  const skill = skills.find((s) => s.name === name)!;
  expect(skill.content).toContain('references/' + file);
  expect(skill.content).not.toContain('<!doctype html>');
  const result = await createNativeSkillReadTool(skills, () => {}).execute('example', {
    path: join(dirname(skill.filePath), 'references', file),
  });
  expect(JSON.stringify(result.content)).toContain(marker);
});
