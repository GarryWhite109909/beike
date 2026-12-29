'use client';

import { requestsPreparation, requestsResearch } from '@/lib/agent-runtime/task-intent';
import { useState } from 'react';
import { launchGroups, toggleOption } from '@/lib/agent-runtime/launch-options';

export function teachingContext(skill: string | undefined, prompt: string) {
  if (prompt.trimStart().startsWith('/') || /【(?:教学需求|交付要求)】/.test(prompt)) return;
  if (skill === 'personalized-study') return 'study';
  if (skill === 'ppt-workflow') return 'slides';
  if (requestsPreparation(prompt, skill)) return 'lesson';
  if (skill === 'learning-diagnosis') return 'exercise';
  if (skill === 'interactive-lab') return 'model';
  if (skill === 'science-explainer-video') return 'video';
  if (skill || requestsResearch(prompt)) return;
  if (/因材施教|学情|成绩|错因|错题|分层|学生答|练习册|定制试卷/.test(prompt)) return 'study';
}

const examples = {
  精选案例: '让学生旋转打点计时器，慢放观察纸带上的点距。',
  物理实验: '改变小车加速度，对比两条纸带上相邻点的间距。',
  生物结构: '逐层隐藏植物细胞外层，观察液泡和细胞核的位置。',
  几何空间: '移动切平面，同时观察立方体和截面的真实形状。',
  天文: '改变两颗恒星的质量比，比较它们绕质心的轨道。',
};

export function TeachingSuggestions({
  skill,
  disabled,
  ids,
  onChange,
}: {
  skill: string;
  disabled: boolean;
  ids: string[];
  onChange: (next: string[]) => void;
}) {
  const [category, setCategory] = useState<keyof typeof examples>('精选案例');
  if (skill === 'interactive-lab')
    return (
      <div className="teaching-tasks" role="group" aria-label="建模案例">
        {(Object.keys(examples) as (keyof typeof examples)[]).map((key) => (
          <button
            type="button"
            key={key}
            disabled={disabled}
            aria-pressed={category === key}
            onClick={() => setCategory(key)}
          >
            {key}
          </button>
        ))}
        <p aria-live="polite" className="w-full text-center text-sm text-muted-foreground">
          示例 · {examples[category]}
        </p>
      </div>
    );
  return launchGroups(skill).map((group) => (
    <div key={group.title} className="teaching-tasks" role="group" aria-label={group.title}>
      <span className="text-xs text-muted-foreground">{group.title}</span>
      {Object.entries(group.choices).map(([id, label]) => (
        <button
          type="button"
          disabled={disabled}
          key={id}
          aria-pressed={ids.includes(id)}
          onClick={() => onChange(toggleOption(ids, group, id))}
        >
          {skill === 'ppt-workflow' && (
            <span className="deck-sample" data-layout={id} aria-hidden="true" />
          )}
          {label}
        </button>
      ))}
    </div>
  ));
}
