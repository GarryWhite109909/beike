import { Checks } from './work-file-checks';
export { Checks } from './work-file-checks';
import { Edits, editSource } from './source-edits';
import { Workspace } from './workspace-file';
import { createHash } from 'node:crypto';
import { Type, type Static } from 'typebox';
import type { AgentSessionEventLog } from '@openmaic/storage';

export type SessionFiles = Pick<AgentSessionEventLog, 'readEventsAfter'>;
export type WorkFile = {
  filename: string;
  checks?: Static<typeof Checks>;
  content: string;
  modelCheck?: 'assembly' | 'simulation' | 'spatial';
};

export const Version = Type.String({
  pattern: '^[a-f0-9]{64}$',
  description: 'The exact version key from inspect_file or the download URL in this conversation.',
});
export const Revision = Type.Object({
  checks: Type.Optional(Checks),
  key: Version,
  edits: Edits,
});
type Change = Static<typeof Revision>;

export function validFile(file: unknown): file is WorkFile {
  const f = file as Partial<WorkFile> | null;
  return (
    typeof f?.filename === 'string' &&
    /^[\p{L}\p{N} _()-]{1,90}\.(html|md|txt|csv|json|docx|xlsx)$/u.test(f.filename) &&
    typeof f.content === 'string' &&
    !!f.content.trim() &&
    f.content.length <= 500_000 &&
    (f.modelCheck === undefined || ['assembly', 'spatial', 'simulation'].includes(f.modelCheck))
  );
}
export function fileKey(file: WorkFile) {
  return createHash('sha256')
    .update(JSON.stringify([file.filename, file.content]))
    .digest('hex');
}

export function applyRevision(file: WorkFile, change: Change): WorkFile {
  if (change.key !== fileKey(file)) throw Error('Source version mismatch.');
  const content = editSource(file.content, change.key, change.edits, 500000);
  const updated = { ...file, content, ...(change.checks ? { checks: change.checks } : {}) };
  if (!validFile(updated)) throw Error('Invalid or oversized revised file.');
  return updated;
}

type Entry = { filename: string; confirmed: boolean; parent?: string } & (
  | { source: WorkFile }
  | { patch: Change }
);
type ToolMessage = {
  role?: string;
  content?: unknown;
  toolName?: string;
  toolCallId?: string;
  isError?: boolean;
  details?: { key?: string; href?: string };
};
const isKey = (key: unknown): key is string =>
  typeof key === 'string' && /^[a-f0-9]{64}$/.test(key);

// Retain only the original sources and small diffs. Reconstruct one requested
// branch, never every intermediate document. A revision requires a successful
// tool receipt, linked to its actual assistant call in this session.
type Assembled = import('./web-project').ProjectInput;
export async function fileHistory(
  store: SessionFiles,
  id: string,
  signal: AbortSignal,
  until?: string,
) {
  const entries = new Map<string, Entry>();
  const workspace = new Workspace();
  const calls = new Map<
    string,
    { name: string; key: string; change?: Change; parts?: Assembled }
  >();
  let after = 0;
  for (;;) {
    signal.throwIfAborted();
    const events = await store.readEventsAfter(id, after, 100);
    for (const event of events) {
      if (event.type !== 'message_end') continue;
      const msg = (event.data as { message?: ToolMessage } | null)?.message;
      workspace.observe(msg);
      if (msg?.role === 'assistant' && Array.isArray(msg.content)) {
        for (const part of msg.content) {
          if (part?.type !== 'toolCall') continue;
          if (
            part.name === 'publish_file' &&
            (part.arguments?.parts !== undefined || part.arguments?.project !== undefined) &&
            typeof part.id === 'string'
          ) {
            calls.set(part.id, { name: part.name, key: '', parts: part.arguments });
          } else if (part.name === 'publish_file' && validFile(part.arguments)) {
            const source = part.arguments as WorkFile,
              key = fileKey(source);
            if (!entries.has(key))
              entries.set(key, { source, filename: source.filename, confirmed: false });
            if (typeof part.id === 'string') calls.set(part.id, { name: part.name, key });
            if (until === key) return entries;
          } else if (
            part.name === 'revise_file' &&
            typeof part.id === 'string' &&
            isKey(part.arguments?.key)
          ) {
            calls.set(part.id, {
              name: part.name,
              key: part.arguments.key,
              change: part.arguments,
            });
          }
        }
      } else if (msg?.role === 'toolResult' && msg.toolCallId) {
        const call = calls.get(msg.toolCallId);
        calls.delete(msg.toolCallId);
        if (!call || msg.isError || msg.toolName !== call.name) continue;
        const key = msg.details?.key ?? msg.details?.href?.split('/').at(-1);
        if (!isKey(key)) continue;
        if (call.parts) {
          try {
            const source = workspace.assemble(call.parts);
            if (!validFile(source) || fileKey(source) !== key) continue;
            // Retain references for listing. Rebuild just the chosen source on demand.
            entries.delete(key);
            entries.set(key, {
              filename: source.filename,
              confirmed: true,
              get source() {
                return workspace.assemble(call.parts!);
              },
            });
            if (key === until) return entries;
          } catch {
            /* Ignore malformed historical receipts. */
          }
          continue;
        }
        const base = entries.get(call.key);
        if (!base) continue;
        if (!call.change) {
          if (key === call.key) base.confirmed = true;
        } else if (!entries.has(key)) {
          entries.set(key, {
            filename: base.filename,
            patch: call.change,
            parent: call.key,
            confirmed: true,
          });
        } else entries.get(key)!.confirmed = true;
        // Reusing an existing version (including undo) should move it to
        // the front of the recent list without creating a cyclic diff.
        const current = entries.get(key);
        if (current?.confirmed) {
          entries.delete(key);
          entries.set(key, current);
        }
        if (key === until && current) return entries;
      }
    }
    if (events.length < 100) return entries;
    const next = events.at(-1)!.id;
    if (next <= after) throw Error('Cannot advance file history.');
    after = next;
  }
}

export async function findPublishedFile(
  store: SessionFiles,
  id: string,
  key: string,
  signal: AbortSignal,
) {
  if (!isKey(key)) return;
  const entries = await fileHistory(store, id, signal, key);
  const patches: { change: Change; key: string }[] = [];
  let current = entries.get(key),
    version = key;
  while (current && 'patch' in current) {
    patches.push({ change: current.patch, key: version });
    version = current.patch.key;
    current = entries.get(version);
  }
  if (!current) return;
  let file = current.source;
  for (const step of patches.reverse()) {
    signal.throwIfAborted();
    try {
      file = applyRevision(file, step.change);
    } catch {
      return;
    }
    if (fileKey(file) !== step.key) return;
  }
  return file;
}
