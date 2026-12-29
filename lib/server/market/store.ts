/**
 * Owner-scoped market state on PostgreSQL.
 *
 * Reads fail soft: a deployment without a database, or one whose table cannot
 * be provisioned, keeps the catalog defaults rather than losing the agent's
 * skills. Writes go through the owner fence, so a retired identity cannot
 * write under an owner a claim has already moved.
 */
import type { Pool } from 'pg';

import type { Queryable } from '@openmaic/storage/document/pg';
import {
  nodePostgresTransaction,
  type ConnectableQueryable,
} from '@openmaic/storage/server/reference';

import { isServerPersistenceConfigured } from '@/lib/config/feature-flags';
import { createLogger } from '@/lib/logger';
import type { MarketStateRow } from '@/lib/market/types';
import { provisionMarketInstallationSchema } from '@/lib/persistence/market-installations';
import { canonicalizeOwner, fenceOwnerWrite } from '@/lib/persistence/owner-merges';
import { getServerPersistenceProvider } from '@/lib/persistence/server-provider';

const log = createLogger('MarketStore');

async function marketPool(): Promise<Pool> {
  const { pool } = await getServerPersistenceProvider(process.env.DATABASE_URL ?? '');
  await provisionMarketInstallationSchema(pool as unknown as ConnectableQueryable);
  return pool;
}

/** Every stored row of one owner, keyed by catalog id. */
export async function readMarketState(ownerId: string): Promise<Map<string, MarketStateRow>> {
  if (!isServerPersistenceConfigured()) return new Map();
  try {
    const pool = await marketPool();
    const owner = await canonicalizeOwner(pool as unknown as Queryable, ownerId);
    const result = await pool.query<{ item_id: string; installed: boolean; enabled: boolean }>(
      'SELECT item_id, installed, enabled FROM market_installation WHERE owner_id = $1',
      [owner],
    );
    const rows = new Map<string, MarketStateRow>();
    for (const row of result.rows) {
      rows.set(row.item_id, {
        itemId: row.item_id,
        installed: row.installed,
        enabled: row.enabled,
      });
    }
    return rows;
  } catch (error) {
    log.warn('market state read failed; catalog defaults apply', error);
    return new Map();
  }
}

export interface MarketStatePatch {
  installed?: boolean;
  enabled?: boolean;
}

/** Upsert one row; an omitted field keeps its stored value. */
export async function writeMarketState(
  ownerId: string,
  itemId: string,
  patch: MarketStatePatch,
): Promise<void> {
  const pool = await marketPool();
  await nodePostgresTransaction(pool)(async (transaction) => {
    await fenceOwnerWrite(transaction, ownerId);
    await transaction.query(
      `INSERT INTO market_installation (owner_id, item_id, installed, enabled, updated_at)
       VALUES ($1, $2, COALESCE($3, true), COALESCE($4, true), now())
       ON CONFLICT (owner_id, item_id) DO UPDATE SET
         installed = COALESCE($3, market_installation.installed),
         enabled = COALESCE($4, market_installation.enabled),
         updated_at = now()`,
      [ownerId, itemId, patch.installed ?? null, patch.enabled ?? null],
    );
  });
}