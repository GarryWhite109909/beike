/**
 * The market's shared vocabulary: plugins, skills and connectors are one
 * catalog with one state model, so the three tabs cannot drift apart.
 *
 * This module is pure data and types. Resolution lives in `./resolve`,
 * persistence in `lib/server/market/store.ts`.
 */

export type MarketItemType = 'plugin' | 'skill' | 'connector';

/**
 * `ready` can be installed and used now. `needs-config` needs an owner
 * credential or endpoint first. `reserved` names a real integration the
 * runtime cannot serve yet; the reason is shown instead of an install button.
 */
export type MarketAvailability = 'ready' | 'needs-config' | 'reserved';

export interface MarketRequirement {
  kind: 'service' | 'capability' | 'mcp';
  label: string;
  note?: string;
}

export interface MarketItem {
  /** Catalog id: `plugin:<name>`, `skill:<name>` or `connector:<name>`. */
  id: string;
  type: MarketItemType;
  /** English contract name, unique inside its type. */
  name: string;
  /** Display name shown to teachers. */
  title: string;
  summary: string;
  description?: string;
  version: string;
  author: string;
  license?: string;
  homepage?: string;
  tags: string[];
  stages: string[];
  subjects: string[];
  uses: string[];
  properties: string[];
  /** Installed for every owner until they uninstall it. */
  defaultInstalled: boolean;
  /** Enabled unless the owner switches it off. */
  defaultEnabled: boolean;
  availability: MarketAvailability;
  /** Why the item cannot be installed yet; required unless `ready`. */
  unavailableReason?: string;
  /**
   * What installing the item actually changes. Skills are what the agent
   * can discover and read; tools are informational here, because tools stay
   * capability-gated by the runner rather than market-gated.
   */
  provides: {
    skills: string[];
    tools: string[];
    /** Model-facing guidance added while the item is installed and enabled. */
    promptBlock?: string;
  };
  requires?: MarketRequirement[];
  /** Reserved import path this item would arrive through. */
  adapter?: 'mcode';
}

export interface MarketItemState {
  installed: boolean;
  enabled: boolean;
}

/** One stored row, keyed by catalog id. */
export interface MarketStateRow extends MarketItemState {
  itemId: string;
}

export interface MarketItemView extends MarketItem {
  state: MarketItemState;
  /**
   * Whether the item is on for this owner right now: its own switch, or an
   * installed and enabled plugin that provides it.
   */
  effectiveEnabled: boolean;
  /** Plugins that provide this item and are installed and enabled. */
  providedBy: string[];
}

/** The minimum a skill needs to be listed; the loader's shape satisfies it. */
export interface SkillCatalogEntry {
  id: string;
  name: string;
  title?: string;
  description: string;
  source: 'builtin' | 'user';
}