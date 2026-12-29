import { escapeHtmlText, STANDALONE_HTML_CSP } from '@/lib/export/standalone-html/assemble';
import type { Scene } from '@/lib/types/stage';
import { prepareInteractiveScenePreview } from './scene-preview-content';

type Download = { ok: true; html: string; href: string } | { ok: false; reason: string };

// Build only the interactive page. Never include the course, transcript or model settings.
export async function buildInteractiveDownload(
  stageId: string,
  scene: Extract<Scene, { type: 'interactive' }>,
  signal?: AbortSignal,
): Promise<Download> {
  try {
    const ready = await prepareInteractiveScenePreview(scene, { signal });
    if (!ready.ok) return ready;
    if (ready.notes.length)
      return {
        ok: false,
        reason: 'Unresolved assets. Use the hosted interactive libraries and inline local media.',
      };
    if (ready.scene.type !== 'interactive' || !ready.scene.content.html?.trim())
      return { ok: false, reason: 'Empty interactive HTML.' };
    const href =
      '/api/stages/' +
      encodeURIComponent(stageId) +
      '/scenes/download?scene=' +
      encodeURIComponent(scene.id);
    const html = [
      '<!doctype html><html><head><meta charset="utf-8">',
      '<meta http-equiv="Content-Security-Policy" content="' +
        escapeHtmlText(STANDALONE_HTML_CSP) +
        '">',
      '<meta name="viewport" content="width=device-width,initial-scale=1">',
      '<title>' + escapeHtmlText(scene.title) + '</title>',
      '<style>body{margin:0}iframe{display:block;width:100%;height:100dvh;border:0}</style>',
      '</head><body><iframe sandbox="allow-scripts" title="' +
        escapeHtmlText(scene.title) +
        '" srcdoc="' +
        escapeHtmlText(ready.scene.content.html) +
        '"></iframe></body></html>',
    ].join('');
    return { ok: true, html, href };
  } catch {
    signal?.throwIfAborted();
    return {
      ok: false,
      reason: 'Could not embed page assets. Check import maps and resource paths.',
    };
  }
}
