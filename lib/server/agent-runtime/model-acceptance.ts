import type { Scene, Stage } from '@/lib/types/stage';
import { desktopVerify } from './desktop-verify';
import { prepareInteractiveScenePreview } from './scene-preview-content';
import { parseVerifyReport, type VerifyReportView } from './scene-verify';

export async function checkDesktopModel(
  scene: Extract<Scene, { type: 'interactive' }>,
  stage: Pick<Stage, 'id' | 'name'>,
  signal?: AbortSignal,
): Promise<VerifyReportView | undefined> {
  const deadline = AbortSignal.timeout(60_000);
  const combined = signal ? AbortSignal.any([signal, deadline]) : deadline;
  const prepared = await prepareInteractiveScenePreview(scene, { signal: combined });
  if (!prepared.ok || prepared.notes.length) return;
  const response = await desktopVerify(
    JSON.stringify({
      version: 1,
      scene: prepared.scene,
      stage: { id: stage.id, name: stage.name },
      kind: 'model3d',
      profile: 'acceptance',
      screenshots: 0,
      viewport: { width: 1280, height: 720, deviceScaleFactor: 1 },
      viewports: [390, 768].map((width) => ({ width, height: 844, deviceScaleFactor: 1 })),
    }),
    combined,
  );
  const report = parseVerifyReport(await response.json());
  if (report?.kind === 'model3d' && report.profile === 'acceptance') return report;
}

function gaps(report: VerifyReportView) {
  return new Set([
    ...report.findings.filter((f) => f.severity === 'error').map((f) => f.id),
    ...report.steps.filter((s) => s.status === 'fail').map((s) => s.id),
    ...report.pageErrors.map((e) => e.message),
  ]);
}

export function improved(before: VerifyReportView, after: VerifyReportView) {
  if (after.verdict === 'partial' || !after.webgl.available || !after.steps.length) return false;
  const previous = gaps(before);
  const next = gaps(after);
  if (after.verdict === 'pass') return after.ok && next.size === 0;
  return (
    next.size > 0 &&
    next.size < previous.size &&
    [...next].every((id) => previous.has(id)) &&
    before.steps
      .filter((s) => s.status === 'pass')
      .every((s) => after.steps.some((t) => t.id === s.id && t.status === 'pass'))
  );
}

export function repairEvidence(report: VerifyReportView) {
  return JSON.stringify({
    errors: report.pageErrors.slice(0, 4),
    failures: report.steps.filter((s) => s.status === 'fail').slice(0, 8),
    findings: report.findings.filter((f) => f.severity === 'error').slice(0, 8),
  });
}
