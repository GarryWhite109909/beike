import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { MARKET_ITEMS } from '@/lib/market/catalog';
import {
  buildMarketViews,
  defaultState,
  isSkillEnabled,
  marketPromptBlock,
  providedByPlugins,
  skillItemId,
  skillItems,
  stateOf,
} from '@/lib/market/resolve';
import type { MarketItem, MarketStateRow } from '@/lib/market/types';

const row = (itemId: string, installed: boolean, enabled: boolean): MarketStateRow => ({
  itemId,
  installed,
  enabled,
});

const rows = (...list: MarketStateRow[]): Map<string, MarketStateRow> =>
  new Map(list.map((entry) => [entry.itemId, entry]));

const plugin = (overrides: Partial<MarketItem> = {}): MarketItem => ({
  id: 'plugin:demo',
  type: 'plugin',
  name: 'demo',
  title: 'Demo',
  summary: '',
  version: '1.0.0',
  author: 'test',
  tags: [],
  stages: [],
  subjects: [],
  uses: [],
  properties: [],
  defaultInstalled: false,
  defaultEnabled: true,
  availability: 'ready',
  provides: { skills: ['demo-skill'], tools: [], promptBlock: 'demo guidance' },
  ...overrides,
});

describe('market catalog', () => {
  it('gives every item a unique id and a reason when it cannot be installed', () => {
    const ids = MARKET_ITEMS.map((item) => item.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const item of MARKET_ITEMS) {
      expect(item.id).toBe(`${item.type}:${item.name}`);
      if (item.availability !== 'ready') {
        expect(item.unavailableReason, item.id).toBeTruthy();
      }
    }
  });

  it('only names skills that ship with the product', () => {
    for (const item of MARKET_ITEMS) {
      for (const skill of item.provides.skills) {
        expect(
          existsSync(join(process.cwd(), 'skills', 'agent-runtime', skill, 'SKILL.md')),
          `${item.id} names missing skill ${skill}`,
        ).toBe(true);
      }
    }
  });
});

describe('market state', () => {
  it('keeps a skill installed whatever the stored row says', () => {
    const skill: MarketItem = plugin({ id: skillItemId('demo-skill'), type: 'skill', name: 'demo-skill' });
    expect(defaultState(skill)).toEqual({ installed: true, enabled: true });
    expect(stateOf(skill, rows(row(skill.id, false, false)))).toEqual({
      installed: true,
      enabled: false,
    });
  });

  it('lets an installed plugin keep its skills available', () => {
    const items = [plugin()];
    const disabled = rows(row(skillItemId('demo-skill'), true, false));
    expect(isSkillEnabled('demo-skill', items, disabled)).toBe(false);
    const provided = rows(
      row(skillItemId('demo-skill'), true, false),
      row('plugin:demo', true, true),
    );
    expect(isSkillEnabled('demo-skill', items, provided)).toBe(true);
    expect(providedByPlugins(items, provided).get('demo-skill')).toEqual(['plugin:demo']);
  });

  it('drops a plugin-provided skill again when the plugin is uninstalled or switched off', () => {
    const items = [plugin()];
    const uninstalled = rows(
      row(skillItemId('demo-skill'), true, false),
      row('plugin:demo', false, true),
    );
    const switchedOff = rows(
      row(skillItemId('demo-skill'), true, false),
      row('plugin:demo', true, false),
    );
    expect(isSkillEnabled('demo-skill', items, uninstalled)).toBe(false);
    expect(isSkillEnabled('demo-skill', items, switchedOff)).toBe(false);
  });

  it('reports what is effectively on for one owner', () => {
    const items = [plugin(), plugin({ id: skillItemId('demo-skill'), type: 'skill', name: 'demo-skill' })];
    const views = buildMarketViews(
      items,
      rows(row('plugin:demo', true, true), row(skillItemId('demo-skill'), true, false)),
    );
    const skill = views.find((view) => view.type === 'skill');
    expect(skill?.state).toEqual({ installed: true, enabled: false });
    expect(skill?.effectiveEnabled).toBe(true);
    expect(skill?.providedBy).toEqual(['plugin:demo']);
  });
});

describe('market prompt block', () => {
  it('is absent until a plugin is installed and enabled', () => {
    expect(marketPromptBlock(buildMarketViews([plugin()], rows()))).toBeUndefined();
    expect(
      marketPromptBlock(buildMarketViews([plugin()], rows(row('plugin:demo', true, false)))),
    ).toBeUndefined();
    expect(
      marketPromptBlock(buildMarketViews([plugin()], rows(row('plugin:demo', false, true)))),
    ).toBeUndefined();
    expect(
      marketPromptBlock(buildMarketViews([plugin()], rows(row('plugin:demo', true, true)))),
    ).toBe('demo guidance');
  });
});

describe('skill items', () => {
  it('lists built-in skills only, with the display name when the skill has one', () => {
    const items = skillItems([
      { id: 'a', name: 'a', title: '甲', description: 'first', source: 'builtin' },
      { id: 'b', name: 'b', description: 'second', source: 'builtin' },
      { id: 'c', name: 'c', description: 'third', source: 'user' },
    ]);
    expect(items.map((item) => item.id)).toEqual([skillItemId('a'), skillItemId('b')]);
    expect(items[0]?.title).toBe('甲');
    expect(items[1]?.title).toBe('b');
    expect(items.every((item) => item.type === 'skill' && item.defaultInstalled)).toBe(true);
  });
});