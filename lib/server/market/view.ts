/**
 * The market as one owner sees it: the shipped catalog, the skills the loader
 * can actually read, and this owner's stored state resolved together.
 */
import { MARKET_ITEMS } from '@/lib/market/catalog';
import { buildMarketViews, marketPromptBlock, skillItems } from '@/lib/market/resolve';
import type { MarketItemView, MarketStateRow } from '@/lib/market/types';
import { listSkills } from '@/lib/server/agent-runtime/skills';

import { readMarketState } from './store';

const NO_ROWS: ReadonlyMap<string, MarketStateRow> = new Map();

/** Every catalog item with this owner's state resolved. */
export async function marketViews(ownerId?: string): Promise<MarketItemView[]> {
  const [skills, rows] = await Promise.all([
    listSkills(),
    ownerId ? readMarketState(ownerId) : Promise.resolve(NO_ROWS),
  ]);
  return buildMarketViews([...MARKET_ITEMS, ...skillItems(skills)], rows);
}

/**
 * Guidance for the plugins this owner has on. Only the shipped catalog is
 * consulted: a skill never contributes prompt text, so a disabled skill
 * cannot smuggle instructions into the system prompt.
 */
export async function marketPromptBlockFor(ownerId?: string): Promise<string | undefined> {
  if (!ownerId) return undefined;
  const rows = await readMarketState(ownerId);
  return marketPromptBlock(buildMarketViews(MARKET_ITEMS, rows));
}