import { describe, expect, it } from 'vitest';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { learningPlazaResources } from '@/components/educator/LearningPlazaPage';
import { lessons } from '@/components/educator/lessons';

describe('teacher resource illustrations', () => {
  it('each plaza card resolves to a local image bundled by the app', () => {
    for (const resource of learningPlazaResources) {
      expect(resource.image).toMatch(/^\/learning-plaza\/.+\.svg$/);
      expect(existsSync(join(process.cwd(), 'public', resource.image.slice(1)))).toBe(true);
    }
  });

  it('every featured lesson has an illustration supported by the card renderer', () => {
    const rendered = new Set(['function', 'text', 'inertia']);
    expect(lessons.map((lesson) => lesson.illustration)).toHaveLength(lessons.length);
    for (const lesson of lessons) expect(rendered.has(lesson.illustration)).toBe(true);
  });
});
