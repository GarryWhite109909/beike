/**
 * Reserved import path for MiniMax Plugin V1 packages.
 *
 * The product's own plugin format is a bundle of skills plus optional
 * server-side tools. A MiniMax package (`.minimax-plugin/plugin.json`) can
 * also declare MCP servers, synchronous command hooks, apps and host
 * bindings, none of which this runtime hosts yet. So this module only READS a
 * package and reports what would be lost; it never installs anything, and a
 * report always becomes a `reserved` market item.
 *
 * The manifest shape follows `docs/plugins/package-format-v1.md`: `skills`
 * references `skills/<skill-name>/SKILL.md`, `mcpServers` references
 * `*.mcp.json`, `hooks` references hook JSON files, `apps` references
 * `*.app.json`, and `hostBindings` references `bindings/*.binding.json`.
 */
import type { MarketItem } from '../types';

export const MCODE_MANIFEST_PATH = '.minimax-plugin/plugin.json';

export type McodeUnsupportedFeature = 'mcpServers' | 'hooks' | 'apps' | 'hostBindings';

export interface McodeImportReport {
  /** The id this package would take in the market. */
  id: string;
  name: string;
  title: string;
  summary: string;
  version: string;
  author: string;
  category?: string;
  /** Skill directory names the package carries, in manifest order. */
  skills: string[];
  /** Declared capabilities this runtime cannot host. */
  unsupported: { feature: McodeUnsupportedFeature; detail: string }[];
  /** True when the package declares nothing this runtime cannot host. */
  importable: boolean;
}

const UNSUPPORTED: readonly McodeUnsupportedFeature[] = [
  'mcpServers',
  'hooks',
  'apps',
  'hostBindings',
];

function text(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : undefined;
}

/** `skills/pptx/SKILL.md`, `skills/pptx` and `pptx` all name the skill `pptx`. */
function skillNameFromReference(reference: string): string | undefined {
  const cleaned = reference.replace(/\\/g, '/').replace(/^\.\//, '');
  const match = /^skills\/([^/]+)/.exec(cleaned);
  if (match?.[1]) return match[1];
  if (cleaned.includes('/')) return undefined;
  return cleaned.replace(/\/SKILL\.md$/, '') || undefined;
}

/**
 * Read one package's files (relative path -> text). Returns `null` when the
 * manifest is missing, unparsable or has no usable `name`.
 */
export function readMcodePluginPackage(
  files: ReadonlyMap<string, string>,
): McodeImportReport | null {
  const raw = files.get(MCODE_MANIFEST_PATH);
  if (!raw) return null;
  let manifest: unknown;
  try {
    manifest = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof manifest !== 'object' || manifest === null || Array.isArray(manifest)) return null;
  const record = manifest as Record<string, unknown>;
  const name = text(record.name);
  if (!name) return null;

  const skills: string[] = [];
  if (Array.isArray(record.skills)) {
    for (const reference of record.skills) {
      const referenceText = text(reference);
      if (!referenceText) continue;
      const skill = skillNameFromReference(referenceText);
      if (!skill || skills.includes(skill)) continue;
      // A reference the package does not actually carry is not a skill.
      if (!files.has(`skills/${skill}/SKILL.md`)) continue;
      skills.push(skill);
    }
  }

  const unsupported: McodeImportReport['unsupported'] = [];
  for (const feature of UNSUPPORTED) {
    const declared = record[feature];
    if (Array.isArray(declared) && declared.length > 0) {
      unsupported.push({ feature, detail: `声明了 ${declared.length} 项` });
    }
  }

  return {
    id: `plugin:${name}`,
    name,
    title: text(record.displayName) ?? name,
    summary: text(record.description) ?? '',
    version: text(record.version) ?? '0.0.0',
    author: text(record.author) ?? '未知作者',
    ...(text(record.category) ? { category: text(record.category) } : {}),
    skills,
    unsupported,
    importable: unsupported.length === 0 && skills.length > 0,
  };
}

/**
 * The market item a report would become. It stays `reserved`: importing even a
 * skill-only package needs a step that copies its skills into a directory the
 * loader reads, which this runtime does not do yet.
 */
export function mcodeItemFromReport(report: McodeImportReport): MarketItem {
  const lost = report.unsupported.map((entry) => entry.feature).join('、');
  return {
    id: report.id,
    type: 'plugin',
    name: report.name,
    title: report.title,
    summary: report.summary,
    version: report.version,
    author: report.author,
    tags: ['MCode 插件', ...(report.category ? [report.category] : [])],
    stages: [],
    subjects: [],
    uses: [],
    properties: [],
    defaultInstalled: false,
    defaultEnabled: false,
    availability: 'reserved',
    unavailableReason: lost
      ? `该包声明了本运行时无法承载的能力：${lost}；适配层尚未接入。`
      : '适配层尚未接入：技能文件需要先安装到本产品的技能目录。',
    provides: { skills: report.skills, tools: [] },
    adapter: 'mcode',
  };
}