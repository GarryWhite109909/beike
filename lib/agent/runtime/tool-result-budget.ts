import { promises as fs } from 'node:fs';
import path from 'node:path';
import type { AgentToolResult } from '@earendil-works/pi-agent-core';
import { truncateUtf8Bytes, type ToolContract } from './tool-contract';

export interface ToolArtifactWrite {
  traceId: string;
  toolName: string;
  text: string;
}

export interface ToolArtifactRecord {
  /** Workspace-relative POSIX path so fs_read can open it in the same session. */
  ref: string;
  bytes: number;
  storedBytes: number;
  truncated: boolean;
}

export interface ToolArtifactSink {
  save(
    input: ToolArtifactWrite,
  ): Promise<ToolArtifactRecord | undefined> | ToolArtifactRecord | undefined;
}

export interface WorkspaceArtifactStoreOptions {
  /** Upper bound for one stored artifact. Default 8 MiB. */
  maxStoredBytes?: number;
  /** Number of newest artifact files retained. Default 100. */
  maxFiles?: number;
}

function safeSegment(value: string): string {
  const cleaned = value.replace(/[^A-Za-z0-9._-]+/g, '_').replace(/^_+|_+$/g, '');
  return cleaned.slice(0, 100) || 'artifact';
}

/**
 * Persist oversized tool output under <workspace>/.zhixu/artifacts.
 *
 * The store is best-effort: if the file cannot be written the caller falls
 * back to truncation, so a read-only workspace never fails a tool call.
 */
export function createWorkspaceArtifactStore(
  workspaceRoot: string,
  options: WorkspaceArtifactStoreOptions = {},
): ToolArtifactSink {
  const root = path.resolve(workspaceRoot);
  const dir = path.join(root, '.zhixu', 'artifacts');
  const maxStoredBytes = options.maxStoredBytes ?? 8 * 1024 * 1024;
  const maxFiles = options.maxFiles ?? 100;

  async function prune(): Promise<void> {
    try {
      const entries = await fs.readdir(dir);
      if (entries.length <= maxFiles) return;
      const withTimes = await Promise.all(
        entries.map(async (name) => {
          const stat = await fs.stat(path.join(dir, name)).catch(() => undefined);
          return { name, mtime: stat?.mtimeMs ?? 0 };
        }),
      );
      withTimes.sort((a, b) => b.mtime - a.mtime);
      await Promise.all(
        withTimes
          .slice(maxFiles)
          .map((entry) => fs.rm(path.join(dir, entry.name), { force: true })),
      );
    } catch {
      // Retention is best-effort.
    }
  }

  return {
    async save({ traceId, toolName, text }) {
      const bytes = Buffer.byteLength(text, 'utf8');
      const stored = bytes > maxStoredBytes ? truncateUtf8Bytes(text, maxStoredBytes).text : text;
      const storedBytes = Buffer.byteLength(stored, 'utf8');
      const filename = safeSegment(traceId) + '-' + safeSegment(toolName) + '.txt';
      const target = path.join(dir, filename);
      try {
        await fs.mkdir(dir, { recursive: true });
        await fs.writeFile(target, stored, 'utf8');
      } catch {
        return undefined;
      }
      void prune();
      return {
        ref: path.relative(root, target).split(path.sep).join('/'),
        bytes,
        storedBytes,
        truncated: bytes > maxStoredBytes,
      };
    },
  };
}

export interface ApplyToolResultBudgetOptions {
  contract: ToolContract;
  traceId: string;
  toolName: string;
  artifactStore?: ToolArtifactSink;
}

export type BudgetedToolResult<T> = AgentToolResult<T> & {
  traceId?: string;
  artifactRefs?: string[];
};

/**
 * Bound every text part of a tool result to the contract's model budget.
 *
 * With an artifact store and strategy 'artifact', the complete output is saved
 * first and the model receives a preview plus the artifact path. Otherwise the
 * text is truncated with an explicit notice. Non-text parts are never changed.
 */
export async function applyToolResultBudget<T>(
  result: AgentToolResult<T>,
  options: ApplyToolResultBudgetOptions,
): Promise<BudgetedToolResult<T>> {
  const { contract, traceId, toolName, artifactStore } = options;
  const budget = contract.resultBudget;
  const maxBytes = budget.maxModelBytes;
  const artifactRefs: string[] = [];
  let changed = false;
  const content: AgentToolResult<T>['content'] = [];

  for (const part of result.content) {
    if (part.type !== 'text') {
      content.push(part);
      continue;
    }
    const bytes = Buffer.byteLength(part.text, 'utf8');
    if (bytes <= maxBytes) {
      content.push(part);
      continue;
    }
    changed = true;
    if (budget.strategy === 'artifact' && artifactStore) {
      let saved: ToolArtifactRecord | undefined;
      try {
        saved = await artifactStore.save({ traceId, toolName, text: part.text });
      } catch {
        saved = undefined;
      }
      if (saved) {
        artifactRefs.push(saved.ref);
        const suffix =
          `\n[full output (${bytes} bytes) saved to ${saved.ref}` +
          (saved.truncated ? `; stored artifact capped at ${saved.storedBytes} bytes` : '') +
          '; read it with fs_read if needed]';
        const suffixBytes = Buffer.byteLength(suffix, 'utf8');
        if (suffixBytes >= maxBytes) {
          content.push({ ...part, text: truncateUtf8Bytes(part.text + suffix, maxBytes).text });
        } else {
          const previewLimit = Math.max(
            0,
            Math.min(budget.previewBytes ?? budget.maxInlineBytes, maxBytes - suffixBytes),
          );
          const preview = truncateUtf8Bytes(part.text, previewLimit);
          content.push({ ...part, text: preview.text + suffix });
        }
        continue;
      }
    }
    const suffix = '\n[tool output truncated; use the tool again with a narrower query]';
    const suffixBytes = Buffer.byteLength(suffix, 'utf8');
    if (maxBytes <= suffixBytes) {
      content.push({ ...part, text: truncateUtf8Bytes(part.text, maxBytes).text });
    } else {
      const kept = truncateUtf8Bytes(part.text, maxBytes - suffixBytes);
      content.push({ ...part, text: kept.text + suffix });
    }
  }

  if (!changed) return result as BudgetedToolResult<T>;
  return {
    ...result,
    content,
    traceId,
    ...(artifactRefs.length > 0 ? { artifactRefs } : {}),
  } as BudgetedToolResult<T>;
}
