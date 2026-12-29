/**
 * Pure resolution of catalog defaults plus stored rows into what an owner
 * actually has. No I/O, so the rules are testable without a database.
 */
import { defaultWorkbenchTranslator, type WorkbenchTranslator } from '@/lib/i18n/workbench';
import { skillDescription, skillTitle } from '@/lib/workbench/skill-copy';
import type {
  MarketItem,
  MarketItemState,
  MarketItemView,
  MarketStateRow,
  SkillCatalogEntry,
} from './types';

export const SKILL_ITEM_PREFIX = 'skill:';

export function skillItemId(skillName: string): string {
  return `${SKILL_ITEM_PREFIX}${skillName}`;
}

export type MarketStateMap = ReadonlyMap<string, MarketStateRow>;

/** A skill is always installed; only its switch is the owner's. */
export function defaultState(item: MarketItem): MarketItemState {
  return {
    installed: item.type === 'skill' ? true : item.defaultInstalled,
    enabled: item.defaultEnabled,
  };
}

export function stateOf(item: MarketItem, rows: MarketStateMap): MarketItemState {
  const row = rows.get(item.id);
  if (!row) return defaultState(item);
  return {
    installed: item.type === 'skill' ? true : row.installed,
    enabled: row.enabled,
  };
}

/**
 * Skill name -> ids of the plugins that provide it and are installed and
 * enabled for this owner.
 */
export function providedByPlugins(
  items: readonly MarketItem[],
  rows: MarketStateMap,
): Map<string, string[]> {
  const provided = new Map<string, string[]>();
  for (const item of items) {
    if (item.type !== 'plugin') continue;
    const state = stateOf(item, rows);
    if (!state.installed || !state.enabled) continue;
    for (const skill of item.provides.skills) {
      provided.set(skill, [...(provided.get(skill) ?? []), item.id]);
    }
  }
  return provided;
}

/**
 * Whether a skill is available to the agent. A skill an installed plugin
 * provides stays available even when its own switch is off, so uninstalling
 * the plugin never silently leaves a half-configured bundle behind.
 */
export function isSkillEnabled(
  skillName: string,
  items: readonly MarketItem[],
  rows: MarketStateMap,
): boolean {
  const own = rows.get(skillItemId(skillName));
  if (own?.enabled === false && !providedByPlugins(items, rows).has(skillName)) return false;
  return true;
}

export function buildMarketViews(
  items: readonly MarketItem[],
  rows: MarketStateMap,
): MarketItemView[] {
  const provided = providedByPlugins(items, rows);
  return items.map((item) => {
    const state = stateOf(item, rows);
    const providers = item.type === 'skill' ? (provided.get(item.name) ?? []) : [];
    return {
      ...item,
      state,
      effectiveEnabled: state.enabled || providers.length > 0,
      providedBy: providers,
    };
  });
}

/**
 * Model-facing guidance for the plugins this owner has on. Returns
 * `undefined` when nothing is installed, so the prompt stays byte-identical
 * for a deployment that never used the market.
 */
export function marketPromptBlock(views: readonly MarketItemView[]): string | undefined {
  const blocks = views
    .filter((view) => view.type === 'plugin' && view.state.installed && view.state.enabled)
    .map((view) => view.provides.promptBlock)
    .filter((block): block is string => typeof block === 'string' && block.length > 0);
  if (blocks.length === 0) return undefined;
  return blocks.join('\n');
}

/**
 * Built-in skills as catalog items; user-authored skills stay in settings.
 *
 * The name and the summary are the PRODUCT copy (`workbench.skill.*`), not the
 * SKILL.md frontmatter: the frontmatter description is the model's selection
 * contract, so on a card it reads as machine notes instead of telling a
 * teacher what the skill is for. The market page is Chinese-only, hence the
 * Chinese translator as the default.
 */
export function skillItems(
  skills: readonly SkillCatalogEntry[],
  t: WorkbenchTranslator = defaultWorkbenchTranslator,
): MarketItem[] {
  return skills
    .filter((skill) => skill.source === 'builtin')
    .map((skill) => ({
      id: skillItemId(skill.name),
      type: 'skill' as const,
      name: skill.name,
      title: skillTitle(skill, t) ?? skill.name,
      summary: skillDescription(skill, t),
      version: '1.0.0',
      author: '知序',
      tags: ['技能'],
      stages: [],
      subjects: [],
      uses: [],
      properties: [],
      defaultInstalled: true,
      defaultEnabled: true,
      availability: 'ready' as const,
      provides: { skills: [skill.name], tools: [] },
    }));
}
