'use client';

/**
 * The workspace's resting surface: the product lockup, the composer, and the
 * feed under it.
 *
 * The lockup and the composer are the first screen. The feed — the category
 * chips and the cards under them — belongs to the composer, which renders it
 * from the same task data that primes the composer when a category is chosen
 * (see `ProLaunchPanel`); this file is the column they sit in.
 *
 * It fills the main column only when nothing is open — a conversation or a
 * course takes its place, because a home page behind a working session is a
 * page nobody reads. Discovery runs in `discover-only` mode: folders, courses
 * and sessions are managed in the navigation tree, never twice on one screen.
 *
 * Under the composer, a host may add a section of its own (a featured-course
 * strip, say) through `WorkbenchShellExtensions.homeSection`.
 */

import { useI18n } from '@/lib/hooks/use-i18n';
import { useWorkbenchShellExtensions } from '@/lib/workbench/shell-extensions';
import { useBrand, useIsDesktop } from '@/lib/brand/brand-context';
import { ProLaunchPanel, type PromptSeed } from '@/components/workbench/ProLaunchPanel';
import type { CourseMentionSource } from '@/lib/workbench/course-mention';
import type { MaterialSeed } from '@/components/workbench/compose-extras';

export function WorkspaceHome({
  composerReset,
  courseOptions,
  onOpenSession,
  onOpenSessionAfterLeaving,
  materialSeed,
  onMaterialSeedConsumed,
  promptSeed,
  onPromptSeedConsumed,
}: {
  readonly composerReset: number;
  /**
   * What the composer's `@` picker may name. The shell already has this list
   * (the rail renders it), so it is handed down rather than fetched again here.
   */
  readonly courseOptions: readonly CourseMentionSource[];
  readonly onOpenSession: (sessionId: string) => void;
  /** The composer's conversation exists, but home was left meanwhile. */
  readonly onOpenSessionAfterLeaving: (sessionId: string) => void;
  /** A knowledge base hand-over, passed through to the composer. */
  readonly materialSeed?: MaterialSeed | null;
  readonly onMaterialSeedConsumed?: (key: number) => void;
  /** An example picked in the first-run tour, put in (or sent from) the composer. */
  readonly promptSeed?: PromptSeed | null;
  readonly onPromptSeedConsumed?: (key: number) => void;
}) {
  const { t, locale } = useI18n();
  const brand = useBrand();
  const isDesktop = useIsDesktop();
  const { homeSection } = useWorkbenchShellExtensions();

  return (
    <main
      data-testid="pro-workspace-home"
      aria-label={t('workspace.homeAria')}
      className="ws-canvas relative flex min-w-0 flex-1 flex-col overflow-y-auto"
    >
      <div className="wsc-home">
        <section
          className="wsc-hero ws-enter ws-d1"
          data-teaching={locale === 'zh-CN' || undefined}
          data-testid="pro-workspace-first-screen"
        >
          <div className="relative w-fit" data-testid="pro-workspace-hero-lockup">
            {locale === 'zh-CN' ? (
              <h1 className="teacher-title">
                <img src={brand.markSrc} alt="" />
                {brand.productName}
              </h1>
            ) : isDesktop && !brand.logoHasWordmark ? (
              // A brand whose mark carries no wordmark gets the product name
              // beside it, exactly as the classic hero does.
              <div className="flex items-center gap-3">
                <img src={brand.markSrc} alt={brand.productName} className="size-11 md:size-14" />
                <span
                  className="text-xl font-semibold tracking-tight md:text-2xl"
                  style={{ color: brand.themeColor }}
                >
                  {brand.productName}
                </span>
              </div>
            ) : (
              <img
                src={brand.logoSrc}
                alt={brand.productName}
                data-testid="pro-workspace-hero-logo"
                className="ws-hero-logo ws-wordmark"
              />
            )}
          </div>

          <p className="wsc-tagline" data-testid="pro-workspace-hero-tagline">
            {locale === 'zh-CN' ? '今天想完成什么？' : t('home.slogan')}
          </p>
        </section>

        <ProLaunchPanel
          autoFocus
          focusSignal={composerReset}
          variant="workspace"
          courseOptions={courseOptions}
          onSessionCreated={onOpenSession}
          onSessionCreatedAfterLeaving={onOpenSessionAfterLeaving}
          materialSeed={materialSeed}
          onMaterialSeedConsumed={onMaterialSeedConsumed}
          promptSeed={promptSeed}
          onPromptSeedConsumed={onPromptSeedConsumed}
        />

        {homeSection ? (
          <section data-testid="pro-workspace-featured" className="wsc-feed">
            {homeSection}
          </section>
        ) : null}
      </div>
    </main>
  );
}
