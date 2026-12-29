import { Type, type Static } from 'typebox';
import type { WorkFile } from './work-file-history';
import { INTERACTIVE_ASSET_PATH, INTERACTIVE_LIBRARIES } from '@openmaic/generation/browser';
import { buildInteractiveDownload } from './interactive-download';
import { desktopVerifierAvailable, desktopVerify } from './desktop-verify';

export const Checks = Type.Array(
  Type.Object({
    action: Type.Union([
      Type.Literal('click'),
      Type.Literal('set'),
      Type.Literal('contains'),
      Type.Literal('equals'),
    ]),
    id: Type.String({ pattern: '^[a-zA-Z][a-zA-Z0-9_-]{0,79}$' }),
    value: Type.Optional(Type.String({ minLength: 1, maxLength: 150 })),
  }),
  {
    minItems: 1,
    maxItems: 16,
    description:
      'Optional offline HTML interaction checks at desktop and mobile widths. Use element IDs without #. click a button, set an input or select to string value, contains waits for visible text value. Prefer equals for exact trimmed visible text, especially numbers. Include an observable result. No code.',
  },
);

export function normalizeChecks(steps: Static<typeof Checks>) {
  if (
    !Array.isArray(steps) ||
    steps.length > 16 ||
    steps.some(
      (step) =>
        !step ||
        !['click', 'set', 'equals', 'contains'].includes(step.action) ||
        typeof step.id !== 'string' ||
        !/^[a-zA-Z][a-zA-Z0-9_-]{0,79}$/.test(step.id) ||
        (step.action !== 'click' &&
          (typeof step.value !== 'string' || !step.value.trim() || step.value.length > 150)),
    ) ||
    !steps.some((step) => step.action === 'contains' || step.action === 'equals')
  )
    throw Error('Use checks only for HTML and include at least one visible text assertion.');
  return steps.map(({ action, id, value }) =>
    action === 'click' ? { action, id } : { action, id, value },
  );
}

/** Whether an HTML document has the closing structure the editors and players require. */
export function isCompleteHtmlDocument(html: string): boolean {
  return /<head\b[^>]*>/i.test(html) && /<body\b/i.test(html) && /<\/html>/i.test(html);
}

/**
 * Add the deployment-hosted Three.js import map to an authored document that
 * imports bare `three` without declaring one. Workspace delivery and classroom
 * scenes share this so the page loads offline from hosted libraries.
 */
export function ensureHostedImportMap(html: string): string {
  if (
    !/\bfrom\s*['"]three(?:['"]|\/)/.test(html) ||
    /type\s*=\s*["']?importmap/i.test(html)
  )
    return html;
  const lib = INTERACTIVE_LIBRARIES.find((x) => x.package === 'three');
  if (!lib) return html;
  const root = INTERACTIVE_ASSET_PATH + '/three@' + lib.version + '/';
  const imports = { three: root + lib.entry, 'three/addons/': root + 'examples/jsm/' };
  return html.replace(
    /<head\b[^>]*>/i,
    (tag) => tag + '<script type="importmap">' + JSON.stringify({ imports }) + '</script>',
  );
}

export async function prepareHtml(file: WorkFile, signal?: AbortSignal) {
  if (!isCompleteHtmlDocument(file.content))
    throw Error('Supply a complete HTML document including head and body.');
  const html = ensureHostedImportMap(file.content);
  const download = await buildInteractiveDownload(
    'standalone',
    {
      id: 'file',
      stageId: 'standalone',
      order: 1,
      title: file.filename,
      type: 'interactive',
      content: { type: 'interactive', url: '', html },
      actions: [],
    },
    signal,
  );
  if (!download.ok) throw Error(download.reason);
  return download.html;
}

export type BrowserView = {
  width: number;
  visible: boolean;
  overflow: boolean;
  controls: number;
  /** Textual portrait of the rendered page for models that cannot see screenshots. */
  title?: string;
  text?: string;
  docHeight?: number;
  smallControls?: number;
  graphics?: Array<{ tag: string; id: string; width: number; height: number }>;
};
export type BrowserReport =
  | { status: 'unavailable' | 'incomplete'; reason: string }
  | {
      status: 'failed';
      errors: string[];
      views: BrowserView[];
      actions: string[];
      warnings?: string[];
    }
  | {
      status: 'passed';
      views: BrowserView[];
      actions: string[];
      checkedSteps?: number;
      warnings?: string[];
    };
export type DraftShot = { label: string; data: string };

export async function verifyHtml(
  file: WorkFile,
  html: string,
  signal?: AbortSignal,
  shots?: DraftShot[],
): Promise<BrowserReport> {
  signal?.throwIfAborted();
  if (!desktopVerifierAvailable())
    return {
      status: 'unavailable',
      reason: 'Desktop browser verification unavailable. No checks ran.',
    };
  const response = await desktopVerify(
    JSON.stringify({
      kind: 'standalone',
      html,
      modelCheck: file.modelCheck,
      ...(shots && file.modelCheck ? { capture: true } : {}),
      checks: file.checks,
    }),
    signal ?? AbortSignal.timeout(90_000),
  );
  signal?.throwIfAborted();
  const result = await response.json();
  // Keep image bytes out of the JSON receipt and checkpoint history.
  if (shots && file.modelCheck && Array.isArray(result?.screenshots)) {
    for (const shot of result.screenshots.slice(0, 5)) {
      if (
        typeof shot?.label === 'string' &&
        typeof shot.data === 'string' &&
        shot.data.length <= 450_000 &&
        shot.data.startsWith('/9j/') &&
        /^[A-Za-z0-9+/]+={0,2}$/.test(shot.data)
      ) {
        shots.push({ label: shot.label.slice(0, 60), data: shot.data });
      }
    }
  }
  const views: BrowserView[] = Array.isArray(result?.views) ? result.views.slice(0, 2) : [];
  const actions: string[] = Array.isArray(result?.actions) ? result.actions.slice(0, 64) : [];
  const errors: string[] = Array.isArray(result?.errors) ? result.errors.slice(0, 4) : [];
  const warnings: string[] = Array.isArray(result?.warnings)
    ? result.warnings
        .filter((entry: unknown): entry is string => typeof entry === 'string')
        .slice(0, 8)
        .map((entry: string) => entry.slice(0, 240))
    : [];
  if (result?.ok === false || errors.length)
    return { status: 'failed', errors, views, actions, ...(warnings.length ? { warnings } : {}) };
  if (
    result?.ok !== true ||
    ![1280, 390].every((width) =>
      views.some((v) => v?.width === width && v.visible === true && v.overflow === false),
    ) ||
    (file.checks && result.checkedSteps !== file.checks.length * 2)
  )
    return {
      status: 'incomplete',
      reason:
        'The browser worker did not confirm both widths and all requested checks. Update the worker or describe those checks as untested.',
    };
  return {
    status: 'passed',
    views,
    actions,
    checkedSteps: result.checkedSteps as number | undefined,
    ...(warnings.length ? { warnings } : {}),
  };
}

// Report draft failures in the durable tool receipt, including failures
// before the browser starts. User cancellation must still abort the tool.
export async function verifyDraft(
  file: WorkFile,
  signal: AbortSignal,
  shots?: DraftShot[],
): Promise<BrowserReport> {
  signal.throwIfAborted();
  let html: string;
  try {
    html = await prepareHtml(file, signal);
  } catch (error) {
    signal.throwIfAborted();
    return { status: 'failed', errors: [String(error).slice(0, 400)], views: [], actions: [] };
  }
  try {
    return await verifyHtml(file, html, signal, shots);
  } catch {
    signal.throwIfAborted();
    return {
      status: 'incomplete',
      reason:
        'The desktop worker did not return a browser report. Check Edge or Chrome and retry verification.',
    };
  }
}
