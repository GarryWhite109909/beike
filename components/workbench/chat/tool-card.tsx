'use client';

/**
 * Tool call card — the OpenPBL/kimi ToolRow shape fed by the presentation
 * rule table (`tool-presentation.ts`): the collapsed row is a human sentence
 * built from the tool's structured `details`, and the raw wire format lives
 * behind the disclosure. Tool output is rendered as text, never as markdown.
 *
 * PR5 ("harness in harness"):
 *
 *  - The head is ONE flex line: the summary truncates, chips never wrap to
 *    their own row (a long title used to shove the type chip onto a second
 *    line, doubling the card's height mid-stream).
 *  - Live traces stay behind the disclosure. The collapsed row already
 *     carries the human summary; repeating raw `onTrace` lines underneath
 *     is redundant.
 *  - A failed card shows its error sentence on the collapsed row (via
 *    `errorLine`, which clips at a word boundary).
 */
import { useState } from 'react';
import { Check, ChevronDown, ChevronRight, ExternalLink, Loader2, X } from 'lucide-react';
import type { ChatNode, PlannedPage } from '@/lib/workbench/session-store';
import { defaultWorkbenchTranslator, type WorkbenchTranslator } from '@/lib/i18n/workbench';
import { skillLabelForId, useAgentSkills } from '@/lib/workbench/agent-skills';
import { openDeliverablePreview } from '@/lib/workbench/deliverable-preview';
import { wbStyles as styles } from './chat-styles';
import { formatDurationBetween } from './format';
import { formatToolPayload, isSkillLoadTool, presentTool } from './tool-presentation';
import { deriveToolProgress, progressLine } from './tool-progress';

export type ToolStackPosition = 'single' | 'first' | 'middle' | 'last';

/** Chips the collapsed row shows before "+N"; the rest wait for the disclosure. */
const INLINE_CHIPS_MAX = 2;

type ImageSearchCandidate = {
  title?: string;
  thumbnailUrl?: string;
  imageUrl?: string;
  pageUrl?: string;
  sourceHost?: string;
  width?: number;
  height?: number;
};

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function candidateList(value: unknown): ImageSearchCandidate[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    const entry = record(item);
    return typeof entry.title === 'string' || typeof entry.thumbnailUrl === 'string'
      ? [
          {
            title: typeof entry.title === 'string' ? entry.title : undefined,
            thumbnailUrl: typeof entry.thumbnailUrl === 'string' ? entry.thumbnailUrl : undefined,
            imageUrl: typeof entry.imageUrl === 'string' ? entry.imageUrl : undefined,
            pageUrl: typeof entry.pageUrl === 'string' ? entry.pageUrl : undefined,
            sourceHost: typeof entry.sourceHost === 'string' ? entry.sourceHost : undefined,
            width: typeof entry.width === 'number' ? entry.width : undefined,
            height: typeof entry.height === 'number' ? entry.height : undefined,
          },
        ]
      : [];
  });
}

function safeExternalUrl(value: string | undefined): string | undefined {
  if (!value) return undefined;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.toString() : undefined;
  } catch {
    return undefined;
  }
}

function attachedCandidateMap(
  trusted: Record<string, unknown>,
  untrusted: Record<string, unknown>,
  candidates: ImageSearchCandidate[],
): { byAttachment: Map<number, ImageSearchCandidate>; flatIndexes: Set<number> } {
  const attached = Array.isArray(trusted.attached) ? trusted.attached : [];
  const groups = Array.isArray(untrusted.groups) ? untrusted.groups : [];
  const offsets = new Map<string, number>();
  let offset = 0;
  for (const group of groups) {
    const entry = record(group);
    const query = typeof entry.query === 'string' ? entry.query : undefined;
    const images = candidateList(entry.images);
    if (query) offsets.set(query, offset);
    offset += images.length;
  }
  const mapped = new Map<number, ImageSearchCandidate>();
  const flatIndexes = new Set<number>();
  for (const item of attached) {
    const entry = record(item);
    const query = typeof entry.query === 'string' ? entry.query : undefined;
    const imageIndex = typeof entry.imageIndex === 'number' ? entry.imageIndex : undefined;
    if (imageIndex === undefined) continue;
    const flatIndex = (query ? offsets.get(query) : undefined) ?? imageIndex;
    const candidate = candidates[flatIndex];
    if (candidate) {
      mapped.set(mapped.size, candidate);
      flatIndexes.add(flatIndex);
    }
  }
  return { byAttachment: mapped, flatIndexes };
}

function openImageSearchPreview(
  sessionId: string | null | undefined,
  toolCallId: string | undefined,
  image: { mimeType: string; data: string },
  index: number,
) {
  if (!sessionId) return;
  try {
    const bytes = Uint8Array.from(atob(image.data), (char) => char.charCodeAt(0));
    const extension = image.mimeType.split('/')[1]?.replace('jpeg', 'jpg') || 'bin';
    const filename = `image-search-ref-${index + 1}.${extension}`;
    openDeliverablePreview({
      sessionId,
      key: `image-search-${toolCallId ?? 'call'}-${index}`,
      file: new File([bytes], filename, { type: image.mimeType }),
      filename,
    });
  } catch {
    // A malformed image should not break the transcript. The inline thumbnail
    // remains visible and the source link is still available below it.
  }
}

function ImageSearchEvidence({
  node,
  sessionId,
  resultImages,
  t,
}: {
  node: ChatNode;
  sessionId?: string | null;
  resultImages: Array<{ mimeType: string; data: string }>;
  t: WorkbenchTranslator;
}) {
  const details = record(node.toolDetails);
  const trusted = record(details.trusted);
  const untrusted = record(details.untrusted);
  const candidates = candidateList(untrusted.images);
  const { byAttachment: attachedCandidates, flatIndexes: attachedIndexes } = attachedCandidateMap(
    trusted,
    untrusted,
    candidates,
  );
  const query =
    (typeof trusted.query === 'string' && trusted.query) ||
    (typeof node.toolArgs?.query === 'string' && node.toolArgs.query) ||
    '';
  const resultCount =
    typeof trusted.resultCount === 'number' ? trusted.resultCount : candidates.length;
  const attachedCount =
    typeof trusted.attachedImages === 'number' ? trusted.attachedImages : resultImages.length;
  const note = typeof trusted.note === 'string' ? trusted.note : '';
  const singleQuery = /single query|单个查询/iu.test(note);
  if (!query && candidates.length === 0 && resultImages.length === 0) return null;

  return (
    <div className="space-y-3" data-testid="workbench-image-search-evidence">
      <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
        {query ? (
          <span className="rounded-md bg-muted/60 px-2 py-1" title={query}>
            {query}
          </span>
        ) : null}
        <span className="rounded-md border border-border/60 px-2 py-1">
          {resultCount} {t('workbench.tool.imageSearch.candidates')}
        </span>
        <span className="rounded-md border border-emerald-500/30 bg-emerald-500/5 px-2 py-1 text-emerald-700 dark:text-emerald-300">
          {attachedCount} {t('workbench.tool.imageSearch.attached')}
        </span>
      </div>
      {singleQuery ? (
        <div className="rounded-md border border-amber-500/30 bg-amber-500/5 px-2.5 py-2 text-xs text-amber-800 dark:text-amber-200">
          {t('workbench.tool.imageSearch.singleQueryHint')}
        </div>
      ) : null}

      {resultImages.length > 0 ? (
        <div>
          <div className="mb-2 text-[11px] font-medium text-muted-foreground">
            {t('workbench.tool.imageSearch.evidenceTitle')}
          </div>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            {resultImages.map((image, index) => {
              const candidate = attachedCandidates.get(index) ?? candidates[index];
              const sourceUrl = safeExternalUrl(candidate?.pageUrl);
              const filename = `image-search-ref-${index + 1}.${image.mimeType.split('/')[1]?.replace('jpeg', 'jpg') || 'bin'}`;
              return (
                <div
                  key={`${image.mimeType}-${index}`}
                  className="overflow-hidden rounded-lg border border-border/60 bg-muted/20"
                >
                  <button
                    type="button"
                    className="group block w-full text-left"
                    onClick={() => openImageSearchPreview(sessionId, node.toolCallId, image, index)}
                    disabled={!sessionId}
                    title={sessionId ? t('workbench.tool.imageSearch.openPreview') : filename}
                  >
                    <img
                      className="h-24 w-full object-cover transition group-hover:brightness-90"
                      src={`data:${image.mimeType};base64,${image.data}`}
                      alt={candidate?.title || filename}
                      loading="lazy"
                    />
                  </button>
                  <div className="flex items-center gap-1 px-2 py-1.5 text-[10px] text-muted-foreground">
                    <span className="min-w-0 flex-1 truncate" title={filename}>
                      {filename}
                    </span>
                    {sourceUrl ? (
                      <a
                        href={sourceUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="shrink-0 text-muted-foreground hover:text-foreground"
                        aria-label={t('workbench.tool.imageSearch.openSource')}
                        title={t('workbench.tool.imageSearch.openSource')}
                        onClick={(event) => event.stopPropagation()}
                      >
                        <ExternalLink size={12} />
                      </a>
                    ) : null}
                  </div>
                </div>
              );
            })}
          </div>
          <div className="mt-2 text-[11px] text-muted-foreground">
            {t('workbench.tool.imageSearch.attachedHint')}
          </div>
        </div>
      ) : null}

      {candidates.length > 0 ? (
        <div>
          <div className="mb-2 text-[11px] font-medium text-muted-foreground">
            {t('workbench.tool.imageSearch.resultsTitle')}
          </div>
          <div className="space-y-1.5">
            {candidates.map((candidate, index) => {
              const attached = attachedIndexes.has(index);
              const sourceUrl = safeExternalUrl(candidate.pageUrl);
              return (
                <div
                  key={`${candidate.title ?? 'result'}-${index}`}
                  className="flex min-w-0 items-center gap-2 rounded-md border border-border/50 px-2 py-1.5 text-xs"
                >
                  <span
                    className={`size-1.5 shrink-0 rounded-full ${attached ? 'bg-emerald-500' : 'bg-muted-foreground/40'}`}
                    aria-hidden="true"
                  />
                  <span className="min-w-0 flex-1 truncate" title={candidate.title}>
                    {candidate.title || t('workbench.tool.imageSearch.untitled')}
                  </span>
                  {candidate.sourceHost ? (
                    <span className="max-w-28 shrink-0 truncate text-[10px] text-muted-foreground">
                      {candidate.sourceHost}
                    </span>
                  ) : null}
                  {candidate.width && candidate.height ? (
                    <span className="shrink-0 text-[10px] text-muted-foreground">
                      {candidate.width}×{candidate.height}
                    </span>
                  ) : null}
                  {sourceUrl ? (
                    <a
                      href={sourceUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="shrink-0 text-muted-foreground hover:text-foreground"
                      aria-label={t('workbench.tool.imageSearch.openSource')}
                      title={t('workbench.tool.imageSearch.openSource')}
                    >
                      <ExternalLink size={12} />
                    </a>
                  ) : null}
                </div>
              );
            })}
          </div>
        </div>
      ) : null}
    </div>
  );
}

export function ToolCard({
  node,
  plan = [],
  stackPosition = 'single',
  sessionId,
  t = defaultWorkbenchTranslator,
}: {
  node: ChatNode;
  plan?: PlannedPage[];
  stackPosition?: ToolStackPosition;
  sessionId?: string | null;
  t?: WorkbenchTranslator;
}) {
  const presentation = presentTool(node, plan, t);
  const skillLoad = isSkillLoadTool(node);
  const [open, setOpen] = useState(false);
  // A skill load's subject is the skill's id, which is the only thing the
  // transcript records. The copy map (and, for a user Skill, the installed
  // registry) turns it into display name + the English id — the same pairing the
  // composer's picker and chip show — and falls back to the bare id for a skill
  // that has neither.
  const { skills } = useAgentSkills();

  const details =
    node.toolDetails && typeof node.toolDetails === 'object' && !Array.isArray(node.toolDetails)
      ? (node.toolDetails as Record<string, unknown>)
      : {};
  const browserUrl =
    node.toolName === 'browser' &&
    details.trusted &&
    typeof details.trusted === 'object' &&
    typeof (details.trusted as Record<string, unknown>).url === 'string'
      ? (details.trusted as Record<string, string>).url
      : null;
  const createdSkillId =
    node.toolName === 'create_skill' && typeof details.skillId === 'string'
      ? details.skillId
      : undefined;
  const [loadedSkillContent, setLoadedSkillContent] = useState<string>();
  const [skillContentLoading, setSkillContentLoading] = useState(false);
  const [skillContentError, setSkillContentError] = useState(false);

  const argsText = presentation.hidePayload
    ? ''
    : node.toolArgs
      ? formatToolPayload(node.toolArgs)
      : '';
  const persistedResultText = node.toolResultCopyKey
    ? t(node.toolResultCopyKey)
    : (node.toolResultText ?? '');
  const skillResultText =
    presentation.expandedResultText ??
    loadedSkillContent ??
    (skillContentLoading
      ? [persistedResultText, t('workbench.common.loading')].filter(Boolean).join('\n\n')
      : skillContentError
        ? [persistedResultText, t('workbench.skill.contentLoadFailed')].filter(Boolean).join('\n\n')
        : persistedResultText);
  const rawResultText = presentation.hidePayload
    ? ''
    : node.toolName === 'create_skill'
      ? skillResultText
      : persistedResultText;
  const resultText = node.toolResultTruncated
    ? `${rawResultText}\n… (${t('workbench.tool.section.truncated')})`
    : rawResultText;
  const resultImages =
    node.toolName === 'image_search'
      ? (node.toolResultImages ?? [])
      : presentation.hidePayload
        ? []
        : (node.toolResultImages ?? []);
  const traces = presentation.hidePayload ? [] : (node.toolTraces ?? []);
  const failed = Boolean(presentation.errorText);
  const running = node.toolState === 'running';
  const progress = deriveToolProgress(
    {
      toolName: node.toolName,
      traces,
      running,
      failed,
    },
    t,
  );
  const hasBody = Boolean(
    argsText ||
    resultText ||
    resultImages.length > 0 ||
    node.toolName === 'image_search' ||
    presentation.pages ||
    (!running && traces.length > 0) ||
    (createdSkillId && !failed),
  );
  const duration = formatDurationBetween(node.toolStartedAt, node.toolEndedAt);

  // The collapsed row's one-liner: the failure sentence when failed, otherwise
  // what the verb acted on.
  const subject =
    skillLoad && presentation.subject
      ? skillLabelForId(presentation.subject, skills, t)
      : presentation.subject;
  const summary = failed ? presentation.errorText : (subject ?? presentation.detail);
  const inlineChips = presentation.chips.slice(0, INLINE_CHIPS_MAX);
  const extraChips = presentation.chips.length - inlineChips.length;

  const Icon = presentation.icon;

  const toggleOpen = () => {
    if (!hasBody) return;
    const nextOpen = !open;
    setOpen(nextOpen);
    if (
      !nextOpen ||
      !createdSkillId ||
      presentation.expandedResultText ||
      loadedSkillContent ||
      skillContentLoading
    ) {
      return;
    }
    setSkillContentLoading(true);
    setSkillContentError(false);
    void fetch(`/api/agent/skills/${encodeURIComponent(createdSkillId)}`)
      .then(async (response) => {
        if (!response.ok) throw new Error(`skill content request failed: ${response.status}`);
        const body = (await response.json()) as { content?: unknown };
        if (typeof body.content !== 'string') throw new Error('skill content is missing');
        setLoadedSkillContent(body.content);
      })
      .catch(() => setSkillContentError(true))
      .finally(() => setSkillContentLoading(false));
  };

  return (
    <div
      className={styles.toolCard.box}
      data-status={failed ? 'failed' : node.toolState === 'done' ? 'done' : 'running'}
      data-kind={skillLoad ? 'skill' : 'tool'}
      data-stack={stackPosition}
      data-open={open}
      data-testid={skillLoad ? 'workbench-skill-card' : 'workbench-tool-card'}
    >
      <button
        type="button"
        className={styles.toolCard.head}
        aria-expanded={open}
        disabled={!hasBody}
        onClick={toggleOpen}
      >
        {failed ? (
          <span className={styles.toolCard.status} data-status="error">
            <X size={13} />
          </span>
        ) : node.toolState === 'done' ? (
          <span className={styles.toolCard.status} data-status="ok">
            <Check size={13} />
          </span>
        ) : (
          <Loader2
            size={13}
            className="shrink-0 animate-spin text-[var(--wb-accent)] motion-reduce:animate-none"
            aria-hidden="true"
          />
        )}
        <span className={styles.toolCard.icon} aria-hidden="true">
          <Icon size={13} />
        </span>
        <span className={styles.toolCard.text}>
          <span className={styles.toolCard.name}>{presentation.label}</span>
          {!open && running && progress ? (
            <span
              key={progressLine(progress)}
              className={styles.toolCard.progressTick}
              data-testid="workbench-tool-progress"
              title={summary ?? progressLine(progress)}
            >
              {progressLine(progress)}
            </span>
          ) : !open && summary ? (
            <span className={styles.toolCard.arg} title={summary}>
              {summary}
            </span>
          ) : null}
        </span>
        {!open && inlineChips.length > 0 ? (
          <span className="inline-flex shrink-0 items-center gap-1">
            {inlineChips.map((chip) => (
              <span
                key={chip.label}
                className={styles.toolCard.chip}
                data-tone={chip.tone ?? 'neutral'}
              >
                {chip.label}
              </span>
            ))}
            {extraChips > 0 ? (
              <span className={styles.toolCard.chip} data-tone="neutral">
                +{extraChips}
              </span>
            ) : null}
          </span>
        ) : null}
        {duration ? <time className={styles.toolCard.time}>{duration}</time> : null}
        {hasBody ? (
          <span className={styles.toolCard.car} aria-hidden="true">
            {open ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
          </span>
        ) : null}
      </button>

      {open ? (
        <div className={styles.toolCard.body}>
          {node.toolName === 'image_search' ? (
            <div className={styles.toolCard.section}>
              <ImageSearchEvidence
                node={node}
                sessionId={sessionId}
                resultImages={resultImages}
                t={t}
              />
            </div>
          ) : null}
          {argsText ? (
            <div className={styles.toolCard.section}>
              <span className={styles.toolCard.sectionLabel}>
                {t('workbench.tool.section.input')}
              </span>
              <pre className={styles.toolCard.payload}>{argsText}</pre>
            </div>
          ) : null}
          {resultText ? (
            <div className={styles.toolCard.section}>
              <span className={styles.toolCard.sectionLabel}>
                {t(failed ? 'workbench.tool.section.error' : 'workbench.tool.section.result')}
              </span>
              <div className={styles.toolCard.output} data-error={failed || undefined}>
                {resultText}
              </div>
            </div>
          ) : null}
          {browserUrl && sessionId ? (
            <button
              type="button"
              className="mb-2 text-xs text-primary underline"
              onClick={() =>
                openDeliverablePreview({
                  sessionId,
                  key: `browser-url-${node.toolCallId ?? Date.now()}`,
                  filename: '浏览器页面',
                  url: browserUrl,
                })
              }
            >
              {t('workbench.tool.imageSearch.openPreview')}
            </button>
          ) : null}
          {resultImages.length > 0 ? (
            <div className={styles.toolCard.section} data-testid="workbench-tool-images">
              <span className={styles.toolCard.sectionLabel}>
                {t('workbench.tool.section.images')}
              </span>
              <div className={styles.toolCard.images}>
                {resultImages.map((image, index) => {
                  const src = `data:${image.mimeType};base64,${image.data}`;
                  return (
                    <div key={`${image.mimeType}-${index}`} className="space-y-1">
                      <img
                        className={styles.toolCard.image}
                        src={src}
                        alt={`${t('workbench.tool.section.images')} ${index + 1}`}
                        loading="lazy"
                      />
                      {node.toolName === 'browser' && sessionId ? (
                        <button
                          type="button"
                          className="text-xs text-primary underline"
                          onClick={() => {
                            const bytes = Uint8Array.from(atob(image.data), (char) =>
                              char.charCodeAt(0),
                            );
                            openDeliverablePreview({
                              sessionId,
                              key: `browser-${node.toolCallId ?? 'result'}-${index}`,
                              filename: `browser-check-${index + 1}.jpg`,
                              file: new File([bytes], `browser-check-${index + 1}.jpg`, {
                                type: image.mimeType,
                              }),
                            });
                          }}
                        >
                          {t('workbench.tool.imageSearch.openPreview')}
                        </button>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            </div>
          ) : null}
          {presentation.pages ? (
            <div className={styles.toolCard.section}>
              <span className={styles.toolCard.sectionLabel}>
                {t('workbench.tool.section.outline')}
              </span>
              <pre className={styles.toolCard.payload}>
                {presentation.pages.map((p) => `${p.order}. ${p.title}`).join('\n')}
              </pre>
            </div>
          ) : null}
          {!running && traces.length > 0 ? (
            <div className={styles.toolCard.section}>
              <span className={styles.toolCard.sectionLabel}>
                {t('workbench.tool.section.process')}
              </span>
              <pre className={styles.toolCard.payload}>{traces.join('\n')}</pre>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
