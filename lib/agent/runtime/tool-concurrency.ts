/**
 * Which tools may run concurrently inside one assistant message.
 *
 * ## Why this is a policy and not a scheduler
 *
 * pi already schedules: an `AgentTool` may declare `executionMode`, and a
 * batch that contains ANY `sequential` tool runs entirely sequentially (see
 * `executeToolCalls` in pi-agent-core). The course toolset already uses that
 * for the document writers, precisely because a lost write is silent while a
 * slower turn is not.
 *
 * So the safe shape is the inverse of a deny-list: the agent's default is
 * `parallel`, this module PINS every tool that has not been vetted as
 * read-only to `sequential`, and only the names below are allowed to overlap.
 * A tool nobody has looked at keeps today's behaviour (sequential) instead of
 * silently gaining concurrency.
 *
 * ## What is deliberately absent
 *
 * `verify_scene` and `render_scene_preview` read the course but call the
 * render service, whose concurrency limits this module does not know. They
 * stay sequential until that is measured.
 */
import type { AgentTool } from '@earendil-works/pi-agent-core';

/** Tools that only read, and may therefore overlap with each other. */
export const PARALLEL_SAFE_TOOL_NAMES: ReadonlySet<string> = new Set([
  // skill and document reads
  'read',
  'read_skill',
  'read_stage',
  'read_stage_outline',
  'grep_stage',
  // listings
  'list_scenes',
  'list_folder_stages',
  'list_materials',
  'list_material_folders',
  'list_voices',
  // searches
  'search_material',
  'search_classrooms',
  'search_chats',
  // record reads
  'read_material',
  'read_classroom',
  'read_chat',
  // workspace reads (local desktop and project sandbox share these names);
  // writers stay sequential and are serialized by the per-file write queue.
  'fs_list',
  'fs_read',
  'fs_grep',
  'fs_glob',
  // network reads
  'web_search',
  'fetch_url',
  // polling: repeated by design, and its own tool never mutates a course
  'wait_for_materials',
]);

/**
 * Give every tool an explicit execution mode.
 *
 * A tool that already declares one keeps it — the factory that owns the tool
 * knows more than this list does.
 */
export function applyToolConcurrencyPolicy<T extends AgentTool>(tools: readonly T[]): T[] {
  return tools.map((tool) => {
    if (tool.executionMode) return tool;
    const executionMode = PARALLEL_SAFE_TOOL_NAMES.has(tool.name) ? 'parallel' : 'sequential';
    return { ...tool, executionMode } as T;
  });
}
