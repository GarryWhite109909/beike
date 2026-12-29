/**
 * Owner-scoped market state: which plugins, skills and connectors an owner
 * has installed, and which of them are switched on.
 *
 * One row per (owner, item). A missing row means the catalog default applies,
 * so a deployment that never touched the market behaves exactly as before.
 * Item ids are the catalog's (`plugin:<name>`, `skill:<name>`,
 * `connector:<name>`); the catalog is the only place that decides what an id
 * means.
 */
import type { Queryable } from '@openmaic/storage/document/pg';
import { applySchemaMigrations, type SchemaMigrationSet } from '@openmaic/storage/pg-migrations';
import type { ConnectableQueryable } from '@openmaic/storage/server/reference';

import { withSchemaBootstrapLock } from '@/lib/persistence/schema-bootstrap-lock';

export const MARKET_INSTALLATION_MIGRATIONS: SchemaMigrationSet = {
  store: 'market-installation',
  migrations: [
    {
      version: 1,
      name: 'baseline',
      transaction: true,
      up: `
CREATE TABLE IF NOT EXISTS market_installation (
  owner_id TEXT NOT NULL,
  item_id TEXT NOT NULL,
  installed BOOLEAN NOT NULL DEFAULT true,
  enabled BOOLEAN NOT NULL DEFAULT true,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (owner_id, item_id)
);
CREATE INDEX IF NOT EXISTS market_installation_owner_idx
  ON market_installation (owner_id);`,
    },
  ],
};

export async function ensureMarketInstallationSchema(queryable: Queryable): Promise<void> {
  await applySchemaMigrations(queryable, MARKET_INSTALLATION_MIGRATIONS);
}

const SCHEMA_STATE_KEY = Symbol.for('openmaic.market-installation.schema');
const globalState = globalThis as typeof globalThis & {
  [SCHEMA_STATE_KEY]?: WeakMap<ConnectableQueryable, Promise<void>>;
};
const provisioned = (globalState[SCHEMA_STATE_KEY] ??= new WeakMap());

/**
 * Provision the table at most once per process and pool, under the bootstrap
 * lock. A failed attempt is cleared so a later call retries.
 */
export function provisionMarketInstallationSchema(pool: ConnectableQueryable): Promise<void> {
  const existing = provisioned.get(pool);
  if (existing) return existing;
  const attempt = withSchemaBootstrapLock(pool, ensureMarketInstallationSchema).catch((error) => {
    provisioned.delete(pool);
    throw error;
  });
  provisioned.set(pool, attempt);
  return attempt;
}