/**
 * Deferred tool catalog.
 *
 * Low-frequency, domain-specific tools are kept out of the initial tool schema
 * to keep the coding loop's prompt prefix small. The model discovers and
 * activates them with tool_search; buildAgent refreshes the turn context from
 * the next model request on, so activated tools become callable without a
 * second run.
 */
import { Type } from 'typebox';
import type { AgentTool } from '@earendil-works/pi-agent-core';
import { defineToolContract } from './tool-contract';

export const TOOL_SEARCH_NAME = 'tool_search';

export const TOOL_SEARCH_PROMPT_BLOCK = [
  '## Deferred tool catalog',
  '',
  'Low-frequency domain tools are not preloaded in this conversation: course and stage authoring, page generation and media, curriculum folders, materials, roster and voices, past history, and scene preview/verification. When the task needs one of them, first call `tool_search` with a short task phrase, category or exact tool name (calling it with no arguments lists categories). Matched tool schemas are returned and those tools become callable from your next turn; do not guess their arguments before loading them. Core workspace, file, terminal, browser, publishing, search, skill and task tools are already loaded — use them directly.',
].join('\n');

const MAX_RESULTS = 12;
const DEFAULT_RESULTS = 5;
const MAX_NAMES = 24;
const MAX_DESCRIPTION_CHARS = 1200;
const MAX_RESULT_CHARS = 24_000;

const STOP_WORDS = new Set([
  'a',
  'an',
  'the',
  'to',
  'for',
  'of',
  'and',
  'or',
  'in',
  'on',
  'with',
  'me',
  'my',
  'i',
  'we',
  'it',
  'is',
  'are',
  'be',
  'can',
  'please',
  'need',
  'want',
  'use',
  'using',
  'tool',
  'tools',
]);

const CATEGORY_KEYWORDS: Record<string, string> = {
  course:
    'course stage slide deck classroom page scene generate generation media presentation ppt pptx courseware 课程 舞台 课件 幻灯片 页面 生成 图片 视频 音频 演示',
  curriculum: 'curriculum course folder outline classroom stage 课程 文件夹 目录 大纲 课堂 舞台',
  materials: 'material materials attachment upload source file 材料 资料 附件 上传 文件 素材',
  roster:
    'roster roles role-play assign agents teacher student voices list 花名册 名单 角色 分配 声音',
  voice: 'voice audio clone clone-voice register clip tts speech 语音 配音 克隆 声音 音频 录音',
  history: 'history chat chats classroom past records 历史 聊天 课堂 记录',
  scenes: 'scene preview render verify audit visual check page 场景 预览 渲染 验收 页面 检查',
};

export interface DeferredToolCatalogEntry {
  name: string;
  description: string;
  schema: Record<string, unknown>;
  category: string;
}

export interface DeferredToolSearchOptions {
  entries: readonly DeferredToolCatalogEntry[];
  activate: (names: string[]) => void;
  defaultLimit?: number;
  maxResults?: number;
}

function plainSchema(parameters: unknown): Record<string, unknown> {
  try {
    const parsed = JSON.parse(JSON.stringify(parameters)) as unknown;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    // Fall through to a generic object schema.
  }
  return { type: 'object', properties: {} };
}

export function deferredToolCatalogEntry(
  tool: Pick<AgentTool, 'name' | 'description' | 'parameters'>,
  category?: string,
): DeferredToolCatalogEntry {
  return {
    name: tool.name,
    description:
      typeof tool.description === 'string' && tool.description.trim()
        ? tool.description.trim()
        : tool.name,
    schema: plainSchema(tool.parameters),
    category: category?.trim() || 'other',
  };
}

function queryTokens(query: string): string[] {
  return query
    .toLowerCase()
    .split(/[^a-z0-9_\u4e00-\u9fff]+/i)
    .map((token) => token.trim())
    .filter((token) => token.length > 0 && !STOP_WORDS.has(token));
}

function categorySummary(entries: readonly DeferredToolCatalogEntry[]): Record<string, string[]> {
  const groups = new Map<string, string[]>();
  for (const entry of entries) {
    const list = groups.get(entry.category) ?? [];
    list.push(entry.name);
    groups.set(entry.category, list);
  }
  return Object.fromEntries(
    [...groups.entries()].sort(([left], [right]) => left.localeCompare(right)),
  );
}

function scoreEntry(
  entry: DeferredToolCatalogEntry,
  tokens: readonly string[],
  query: string,
): number {
  const name = entry.name.toLowerCase();
  const category = entry.category.toLowerCase();
  const keywords = ((CATEGORY_KEYWORDS[category] ?? '') + ' ' + category).toLowerCase();
  const description = entry.description.toLowerCase();
  const haystack = `${name} ${keywords} ${description}`;
  let score = 0;
  let matched = 0;
  for (const token of tokens) {
    let tokenScore = 0;
    if (name === token) tokenScore += 30;
    else if (name.startsWith(token)) tokenScore += 14;
    else if (name.includes(token)) tokenScore += 8;
    if (category === token) tokenScore += 8;
    else if (keywords.includes(token)) tokenScore += 4;
    if (description.includes(token)) tokenScore += 2;
    if (tokenScore === 0 && token.length >= 2 && /[\u4e00-\u9fff]/.test(token)) {
      for (let index = 0; index < token.length - 1; index += 1) {
        if (haystack.includes(token.slice(index, index + 2))) tokenScore += 2;
      }
    }
    if (tokenScore > 0) {
      matched += 1;
      score += tokenScore;
    }
  }
  if (matched === 0) {
    return query.length >= 2 && haystack.includes(query) ? 6 : 0;
  }
  return score * 10 + matched;
}

function clampInteger(value: unknown, fallback: number, min: number, max: number): number {
  const numeric =
    typeof value === 'number' && Number.isFinite(value) ? Math.floor(value) : fallback;
  return Math.min(max, Math.max(min, numeric));
}

function trimmedDescription(description: string): string {
  return description.length <= MAX_DESCRIPTION_CHARS
    ? description
    : description.slice(0, MAX_DESCRIPTION_CHARS - 1) + '…';
}

function buildPayload(
  picked: readonly DeferredToolCatalogEntry[],
  options: {
    missing: readonly string[];
    entries: readonly DeferredToolCatalogEntry[];
    activatedCount: number;
  },
): Record<string, unknown> {
  if (picked.length === 0) {
    const payload: Record<string, unknown> = {
      activated: [],
      totalDeferred: options.entries.length,
      categories: categorySummary(options.entries),
      note: 'No deferred tool matched. Call tool_search again with a different phrase or exact tool name. Activated tools are callable from the next turn.',
    };
    if (options.missing.length) payload.missing = options.missing;
    return payload;
  }
  return {
    activated: picked.map((entry) => entry.name),
    tools: picked.map((entry) => ({
      name: entry.name,
      category: entry.category,
      description: trimmedDescription(entry.description),
      parameters: entry.schema,
    })),
    ...(options.missing.length ? { missing: options.missing } : {}),
    totalDeferred: options.entries.length,
    note:
      options.activatedCount > 0
        ? 'Matched tools are callable from the next turn. Use exact names and arguments from tools[].'
        : 'No new tools were activated. Use exact names and arguments from tools[].',
  };
}

export function createDeferredToolSearchTool(options: DeferredToolSearchOptions): AgentTool {
  const entries = [...options.entries].sort((left, right) => left.name.localeCompare(right.name));
  const defaultLimit = clampInteger(options.defaultLimit, DEFAULT_RESULTS, 1, MAX_RESULTS);
  const maxResults = clampInteger(options.maxResults, MAX_RESULTS, 1, MAX_RESULTS);
  const byName = new Map(entries.map((entry) => [entry.name.toLowerCase(), entry]));

  const Params = Type.Object({
    query: Type.Optional(
      Type.String({
        maxLength: 300,
        description:
          'Short task phrase, category, or tool-name keyword. Omit together with names to list catalog categories.',
      }),
    ),
    names: Type.Optional(
      Type.Array(Type.String({ maxLength: 80 }), {
        maxItems: MAX_NAMES,
        description: 'Exact deferred tool names to activate.',
      }),
    ),
    limit: Type.Optional(
      Type.Number({
        minimum: 1,
        maximum: MAX_RESULTS,
        description: 'Maximum tools to return (default 5, max 12).',
      }),
    ),
  });

  const tool = {
    name: TOOL_SEARCH_NAME,
    label: 'Search deferred tools',
    description:
      'Search and activate deferred tools that are not currently loaded: course and stage authoring, page generation and media, curriculum folders, materials, roster and voices, history, and scene preview/verification. Pass a short task phrase, category, or exact tool names. Matched schemas are returned and those tools become callable from the next turn. Calling with no arguments lists categories. Do not call this for tools already in the current tool list.',
    parameters: Params,
    execute: async (
      _id: string,
      params: unknown,
    ): Promise<{
      content: Array<{ type: 'text'; text: string }>;
      details: Record<string, unknown>;
    }> => {
      const input = (params ?? {}) as {
        query?: unknown;
        names?: unknown;
        limit?: unknown;
      };
      const query = typeof input.query === 'string' ? input.query.trim().slice(0, 300) : '';
      const queryLower = query.toLowerCase();
      const tokens = queryTokens(query);
      const requestedNames = Array.isArray(input.names)
        ? input.names
            .filter((name): name is string => typeof name === 'string' && name.trim().length > 0)
            .map((name) => name.trim())
            .slice(0, MAX_NAMES)
        : [];
      const limit = clampInteger(input.limit, defaultLimit, 1, maxResults);

      if (tokens.length === 0 && requestedNames.length === 0) {
        const payload = buildPayload([], { missing: [], entries, activatedCount: 0 });
        return {
          content: [{ type: 'text', text: JSON.stringify(payload) }],
          details: { activated: [], total: entries.length, query: '' },
        };
      }

      const missing: string[] = [];
      const explicit: DeferredToolCatalogEntry[] = [];
      for (const requested of requestedNames) {
        const entry = byName.get(requested.toLowerCase());
        if (entry) explicit.push(entry);
        else missing.push(requested);
      }
      const searched =
        tokens.length > 0
          ? entries
              .map((entry) => ({ entry, score: scoreEntry(entry, tokens, queryLower) }))
              .filter((candidate) => candidate.score > 0)
              .sort(
                (left, right) =>
                  right.score - left.score || left.entry.name.localeCompare(right.entry.name),
              )
              .map((candidate) => candidate.entry)
          : [];
      const effectiveLimit = Math.min(maxResults, Math.max(limit, explicit.length));
      const seen = new Set<string>();
      let picked: DeferredToolCatalogEntry[] = [];
      for (const entry of [...explicit, ...searched]) {
        if (seen.has(entry.name)) continue;
        seen.add(entry.name);
        picked.push(entry);
        if (picked.length >= effectiveLimit) break;
      }
      while (
        picked.length > 1 &&
        JSON.stringify(buildPayload(picked, { missing, entries, activatedCount: 1 })).length >
          MAX_RESULT_CHARS
      ) {
        picked = picked.slice(0, -1);
      }
      if (picked.length > 0) options.activate(picked.map((entry) => entry.name));
      const payload = buildPayload(picked, { missing, entries, activatedCount: picked.length });
      return {
        content: [{ type: 'text', text: JSON.stringify(payload) }],
        details: {
          activated: picked.map((entry) => entry.name),
          matched: picked.length,
          total: entries.length,
          query,
          ...(missing.length ? { missing } : {}),
        },
      };
    },
  } as unknown as AgentTool;

  return defineToolContract(tool, {
    readOnly: true,
    destructive: false,
    sideEffectScope: 'session',
    permission: {
      reason: 'Discover and activate deferred tools for this session',
      riskLevel: 'low',
      needsApproval: false,
    },
    timeoutMs: 10_000,
    cancellation: 'supported',
    resultBudget: {
      maxInlineBytes: 32_000,
      maxModelBytes: 48_000,
      strategy: 'artifact',
      previewBytes: 12_000,
    },
    trace: {
      recordInput: 'summary',
      recordOutput: 'summary',
    },
  }) as unknown as AgentTool;
}
