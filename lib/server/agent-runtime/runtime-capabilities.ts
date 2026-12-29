/**
 * Machine-readable description of the desktop authoring environment.
 *
 * The model should choose a route from this inventory before writing code.
 * Package installation is intentionally outside this module. The inventory
 * reports what is present and gives a bounded fallback when it is absent.
 */
import { Type, type Static } from 'typebox';
import type { AgentTool } from '@earendil-works/pi-agent-core';
import { existsSync } from 'node:fs';
import { browserToolAvailable } from './browser-tool';
import { desktopVerifierAvailable } from './desktop-verify';
import path from 'node:path';
import {
  installedBrowserLibraries,
  readPythonDistributions,
  readNodeLibraries,
} from './local-terminal';
import {
  detectBuiltinExecutorInventory,
  type ExecutorDescriptor,
} from './executor-registry';

export type RuntimeRoute = 'browser' | 'python' | 'node' | 'cloud';

export interface RuntimeRecipe {
  id: string;
  label: string;
  route: RuntimeRoute;
  required: string[];
  available: boolean;
  fallback: string;
  inputs?: string;
  verify?: string;
  aliases?: string[];
  deliverable: string;
}

export interface RuntimeCapabilities {
  schemaVersion: 1;
  executors: ExecutorDescriptor[];
  engines: Array<{ id: string; available: boolean; notes: string }>;
  python: Array<{ name: string; version: string }>;
  node: string[];
  browser: Array<{ package: string; version: string; entry: string }>;
  recipes: RuntimeRecipe[];
  constraints: {
    /** Network package installs are possible only through the guarded local terminal. */
    networkInstall: 'confirmation' | false;
    foregroundTimeoutMs: number;
    sourceCharacterLimit: number;
    workspaceRelativePaths: true;
  };
}

const RecipeParams = Type.Object({
  focus: Type.Optional(
    Type.String({
      maxLength: 80,
      description: 'Optional topic such as 3D, GIS, audio, documents, or data.',
    }),
  ),
});

type RecipeParamsInput = Static<typeof RecipeParams>;

const RECIPE_DEFINITIONS: Array<Omit<RuntimeRecipe, 'available'>> = [
  {
    id: 'browser_3d',
    aliases: ['三维', '建模', '模型', 'glb', 'stl'],
    verify:
      'Check model scale, labels and reset. Use browser interaction checks as well as file structure checks.',
    label: 'Offline interactive 3D',
    route: 'browser',
    required: ['three'],
    fallback: 'Use plain Canvas or SVG only when Three.js is unavailable.',
    deliverable: 'Single offline HTML, optionally with GLB or STL output.',
  },
  {
    id: 'browser_charts',
    label: 'Offline charts and data stories',
    route: 'browser',
    required: ['chart.js'],
    fallback: 'Use SVG or Canvas with hand-written scales for small datasets.',
    deliverable: 'Single offline HTML, optionally with CSV or XLSX output.',
  },
  {
    id: 'browser_rich_visualization',
    aliases: ['数据', '图表', '统计', '可视化'],
    verify:
      'Compare displayed values, units and denominators with source rows after changing filters.',
    label: 'Offline rich data visualization',
    route: 'browser',
    required: ['echarts'],
    fallback: 'Use Chart.js for common charts or SVG/Canvas for small datasets.',
    deliverable: 'Single offline HTML, optionally with CSV or XLSX output.',
  },
  {
    id: 'browser_math',
    label: 'Offline mathematical notation',
    route: 'browser',
    required: ['katex'],
    fallback: 'Use accessible plain text formulas when KaTeX is unavailable.',
    deliverable: 'Single offline HTML.',
  },
  {
    id: 'python_data',
    aliases: ['数据', '统计', '图表'],
    verify: 'Reconcile totals with the original table and state missing values and units.',
    label: 'Python numerical data work',
    route: 'python',
    required: ['numpy', 'pandas', 'matplotlib'],
    fallback: 'Use the browser chart route or Python standard-library CSV processing.',
    deliverable: 'CSV, PNG, SVG, XLSX, or a generated offline HTML page.',
  },
  {
    id: 'python_documents',
    aliases: ['文档', '表格', '课件', '教案', '办公'],
    label: 'Office document generation',
    route: 'python',
    required: ['openpyxl', 'python-docx', 'python-pptx'],
    fallback: 'Generate HTML or CSV and explain which office format is unavailable.',
    deliverable: 'DOCX, PPTX, XLSX, or a browser-previewable HTML file.',
  },
  {
    id: 'python_image',
    label: 'Offline image inspection',
    route: 'python',
    required: ['pillow'],
    fallback: 'Use browser image inspection or return the original asset unchanged.',
    deliverable: 'PNG, JPEG, or an annotated offline HTML page.',
  },
  {
    id: 'node_build',
    label: 'Offline TypeScript transpilation and bundling',
    aliases: ['编程', '构建', '调试'],
    route: 'node',
    required: ['typescript', 'esbuild'],
    fallback: 'Use plain JavaScript with Node built-ins.',
    deliverable: 'JavaScript or single-file HTML.',
    verify: 'Run local tests and check exit codes before publishing.',
  },
  {
    id: 'browser_geojson',
    label: 'GIS maps with SVG or Canvas',
    aliases: ['地理', '地图', '地形', '等高线', 'DEM'],
    route: 'browser',
    required: [],
    inputs:
      'Use licensed GeoJSON for boundaries or a documented elevation grid for contours. A map library provides neither.',
    fallback: 'Request source data or label synthetic terrain explicitly as schematic.',
    deliverable: 'Offline HTML, GeoJSON or SVG.',
    verify:
      'Check attribution, projection, coordinate order, elevation units and a known location.',
  },
  {
    id: 'browser_audio',
    label: 'Waveforms and pitch via Web Audio',
    aliases: ['音频', '音乐', '音高', '波形', 'WAV', 'MIDI'],
    route: 'browser',
    required: [],
    inputs: 'Use a recording supplied for analysis or explicitly generated tones.',
    fallback: 'Use a static waveform with marked time and amplitude axes.',
    deliverable: 'HTML with a user-activated play control.',
    verify:
      'Check frequency against sample rate and period. Test play and stop from a user gesture.',
  },
  {
    id: 'python_debug_trace',
    label: 'Programming and Python debugging',
    aliases: ['编程', '调试', '算法', '变量'],
    route: 'python',
    required: [],
    inputs:
      'Trace a small trusted example with sys.settrace. Avoid executing untrusted submissions on the host.',
    fallback: 'Show a worked example with a manually checked trace.',
    deliverable: 'JSON trace and offline HTML replay.',
    verify: 'Compare final variable values with expected test outputs and check boundary cases.',
  },
  {
    id: 'cloud_heavy_media',
    label: 'Heavy audio, video, OCR, GIS, or CAD work',
    route: 'cloud',
    required: ['ffmpeg', 'opencv', 'gdal', 'tesseract'],
    fallback:
      'No cloud tools in this desktop run. Request a prepared input or use a smaller local route. Never transfer files automatically.',
    deliverable: 'A verified media file or a browser-ready derived artifact.',
  },
];

function normalize(value: string): string {
  return value.toLowerCase().replace(/[-_.]/g, '');
}

function hasPythonPackage(packages: RuntimeCapabilities['python'], wanted: string): boolean {
  const target = normalize(wanted);
  return packages.some((entry) => normalize(entry.name) === target);
}

function hasNodePackage(packages: string[], wanted: string): boolean {
  const target = normalize(wanted);
  return packages.some((entry) => normalize(entry.slice(0, entry.lastIndexOf('@'))) === target);
}

function hasBrowserPackage(packages: RuntimeCapabilities['browser'], wanted: string): boolean {
  return packages.some((entry) => normalize(entry.package) === normalize(wanted));
}

function requiredAvailable(
  recipe: (typeof RECIPE_DEFINITIONS)[number],
  snapshot: Omit<RuntimeCapabilities, 'recipes'>,
): boolean {
  if (recipe.route === 'cloud') return false;
  if (
    recipe.route !== 'browser' &&
    !snapshot.engines.some((engine) => engine.id === recipe.route && engine.available)
  )
    return false;
  return recipe.required.every((requirement) => {
    if (recipe.route === 'browser') return hasBrowserPackage(snapshot.browser, requirement);
    if (recipe.route === 'python') return hasPythonPackage(snapshot.python, requirement);
    if (recipe.route === 'node') return hasNodePackage(snapshot.node, requirement);
    return false;
  });
}

export function runtimeCapabilitiesFor(appDir: string, publicDir?: string): RuntimeCapabilities {
  const python = readPythonDistributions(path.join(appDir, 'python', 'packages'));
  const node = readNodeLibraries(path.join(appDir, 'node-libs', 'node_modules'));
  const browser = installedBrowserLibraries(publicDir).map((entry) => ({
    package: entry.package,
    version: entry.version,
    entry: '/vendor/interactive/' + entry.package + '@' + entry.version + '/' + entry.entry,
  }));
  const base = {
    schemaVersion: 1 as const,
    executors: detectBuiltinExecutorInventory(),
    engines: [
      {
        id: 'python',
        available: existsSync(path.join(appDir, 'python', 'python.exe')),
        notes: 'Python 3.13 embedded runtime. Packages are offline and fixed at build time.',
      },
      {
        id: 'node',
        available: true,
        notes: 'Node standard library plus bundled offline packages.',
      },
      {
        id: 'powershell',
        available:
          process.platform === 'win32' &&
          existsSync(
            path.join(
              process.env.SystemRoot ?? '',
              'System32',
              'WindowsPowerShell',
              'v1.0',
              'powershell.exe',
            ),
          ),
        notes: 'Non-interactive Windows PowerShell in the session workspace.',
      },
      {
        id: 'browser',
        available: browserToolAvailable(),
        notes:
          'Browser automation worker. Authoring HTML with bundled libraries is independent of this worker.',
      },
      {
        id: 'offline_html_check',
        available: desktopVerifierAvailable(),
        notes: 'Offline browser checks for published HTML.',
      },
    ],
    python,
    node,
    browser,
    constraints: {
      networkInstall: 'confirmation' as const,
      foregroundTimeoutMs: 120_000,
      sourceCharacterLimit: 60_000,
      workspaceRelativePaths: true as const,
    },
  };
  const recipes = RECIPE_DEFINITIONS.map((recipe) => ({
    ...recipe,
    available: requiredAvailable(recipe, base),
  }));
  return { ...base, recipes };
}

function focusMatches(recipe: RuntimeRecipe, focus: string): boolean {
  const normalized = normalize(focus);
  return [
    recipe.id,
    recipe.label,
    recipe.route,
    ...recipe.required,
    ...(recipe.aliases ?? []),
  ].some((value) => normalize(value).includes(normalized));
}

export function runtimeCapabilitiesText(snapshot: RuntimeCapabilities, focus?: string): string {
  const recipes = focus?.trim()
    ? snapshot.recipes.filter((recipe) => focusMatches(recipe, focus.trim()))
    : snapshot.recipes;
  const payload = {
    ...snapshot,
    recipes: recipes.length ? recipes : snapshot.recipes,
  };
  return JSON.stringify(payload, null, 2);
}

export function runtimeCapabilitiesPromptBlock(snapshot: RuntimeCapabilities): string {
  const executors = snapshot.executors
    .filter((executor) => executor.available)
    .map(
      (executor) =>
        `${executor.id} (${executor.route}, isolation=${executor.capabilities.isolation}, network=${executor.capabilities.network})`,
    )
    .join(', ');
  const unavailableExecutors = snapshot.executors
    .filter((executor) => !executor.available)
    .map((executor) => `${executor.id}: ${executor.note}`)
    .join(' ');
  const available = snapshot.recipes
    .filter((recipe) => recipe.available)
    .map((recipe) => `${recipe.id} (${recipe.route})`)
    .join(', ');
  const unavailable = snapshot.recipes
    .filter((recipe) => !recipe.available)
    .map((recipe) => `${recipe.id}: ${recipe.fallback}`)
    .join(' ');
  return [
    '## Environment-aware authoring',
    'Call \`runtime_capabilities\` before choosing a local execution route when the task depends on installed packages, interpreters or browser libraries.',
    `Execution routes: ${executors || 'none'}. Prefer an isolated executor for untrusted code and treat local execution as host access.`,
    unavailableExecutors ? `Unavailable execution routes: ${unavailableExecutors}` : '',
    `Choose from verified routes before writing implementation. Available recipe routes: ${available || 'none'}.`,
    unavailable ? `Unavailable or incomplete routes: ${unavailable}` : '',
    'Prefer bundled libraries. Do not run pip, npm or another package installer blindly. If a required package is missing and the guarded local terminal is registered, check the package manager and ask its native confirmation before running one network install. After installation, verify that the package resolves and rerun the original check. Never install from a project sandbox unless its allow_commands policy explicitly permits it. A local library does not supply real measurements or permission to upload data.',
    snapshot.engines.find((engine) => engine.id === 'offline_html_check')?.available
      ? ''
      : 'Offline browser checks are unavailable. Do not claim interactions were tested.',
  ]
    .filter(Boolean)
    .join('\n');
}

export function buildRuntimeCapabilitiesTool(appDir: string): AgentTool {
  const tool: AgentTool<typeof RecipeParams, unknown> = {
    name: 'runtime_capabilities',
    label: 'Inspect local runtime capabilities',
    description:
      'Return the installed local Python, Node, browser-library and authoring-recipe inventory. Use focus to select recipes, inputs and checks. Availability concerns software only. This is read-only and never installs packages.',
    parameters: RecipeParams,
    executionMode: 'parallel',
    execute: async (_id: string, params: RecipeParamsInput) => {
      const snapshot = runtimeCapabilitiesFor(appDir);
      return {
        content: [{ type: 'text' as const, text: runtimeCapabilitiesText(snapshot, params.focus) }],
        details: { schemaVersion: snapshot.schemaVersion, focus: params.focus ?? null },
      };
    },
  };
  return tool as unknown as AgentTool;
}
