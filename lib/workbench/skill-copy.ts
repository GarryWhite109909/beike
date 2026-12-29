/**
 * What a skill is CALLED and WHAT IT DOES, in the reader's language.
 *
 * Both functions are pure and hook-free on purpose: the workbench chat, the
 * settings dialog, the composer menu and the market API all show skills, and
 * the translator is passed in so each surface reads the language it already
 * has instead of loading one of its own.
 *
 * The copy lives in `lib/i18n/workbench.ts` under `skill.title.<handle>` and
 * `skill.description.<handle>`. The registry's own `description` is the model's
 * selection contract — dense, English and full of field names — so it is only
 * the fallback for a user-authored Skill (whose author wrote it for people) or
 * a built-in handle whose copy has not landed yet.
 */
import {
  defaultWorkbenchTranslator,
  type WorkbenchCopyKey,
  type WorkbenchTranslator,
} from '@/lib/i18n/workbench';

/** The subset of the registry row these helpers need. */
export interface SkillCopySource {
  readonly name: string;
  readonly title?: string | null;
  readonly description?: string | null;
  readonly source?: string;
}

function localizedCopy(
  skill: SkillCopySource,
  field: 'title' | 'description',
  t: WorkbenchTranslator,
): string | undefined {
  // A user Skill is named and described by its author: product copy keyed by
  // handle would overwrite the author's own words.
  if (skill.source === 'user') return undefined;
  const key = `workbench.skill.${field}.${skill.name}` as WorkbenchCopyKey;
  const localized = t(key);
  return localized === key ? undefined : localized;
}

/** A built-in skill's display name in the reader's language, or the frontmatter. */
export function skillTitle(
  skill: SkillCopySource,
  t: WorkbenchTranslator = defaultWorkbenchTranslator,
): string | undefined {
  return localizedCopy(skill, 'title', t) ?? (skill.title?.trim() || undefined);
}

/**
 * One or two sentences on what the skill does, for the people who pick it.
 * Always returns a string: the frontmatter description is a readable fallback.
 */
export function skillDescription(
  skill: SkillCopySource,
  t: WorkbenchTranslator = defaultWorkbenchTranslator,
): string {
  return localizedCopy(skill, 'description', t) ?? skill.description?.trim() ?? '';
}
