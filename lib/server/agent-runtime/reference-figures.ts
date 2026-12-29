import sharp from 'sharp';
import { fetch } from 'undici';
import { normalizeUrlForStrictFetch } from '@/lib/server/ssrf-guard';
import { readResponseBodyWithLimit } from '@/lib/server/bounded-download';
import { createPinnedFetchAgent, type ExtractedWebPage } from '@/lib/web-fetch/builtin-extraction';

// Only consider images in the extracted article. No arbitrary image URL parameter,
// credential forwarding, redirects, or new trusted origins.
export async function referenceFigures(
  page: Pick<ExtractedWebPage, 'finalUrl' | 'markdown'>,
  vision: boolean,
  allowed: (url: string) => Promise<boolean>,
  signal?: AbortSignal,
) {
  const figures: { alt: string; url: string; image?: number }[] = [];
  const images: { type: 'image'; mimeType: 'image/jpeg'; data: string }[] = [];
  const origin = new URL(page.finalUrl).origin;
  const seen = new Set<string>();
  const matches = page.markdown.matchAll(
    /!\[([^\]\n]{0,300})\]\(\s*<?([^\s<>()]{1,2048})>?(?:\s+"[^"\n]{0,300}")?\)/g,
  );
  for (const [, alt, src] of matches) {
    if (figures.length >= 6) break;
    try {
      const url = normalizeUrlForStrictFetch(new URL(src!, page.finalUrl).href);
      if (seen.has(url.href)) continue;
      seen.add(url.href);
      figures.push({ alt: alt!.trim(), url: url.href });
    } catch {
      /* Skip embedded or invalid URLs. */
    }
  }
  if (vision && figures.length) {
    const deadline = AbortSignal.timeout(6000);
    const stop = signal ? AbortSignal.any([signal, deadline]) : deadline;
    const dispatcher = createPinnedFetchAgent();
    try {
      for (const figure of figures) {
        if (images.length === 2 || stop.aborted) break;
        const url = new URL(figure.url);
        if (url.protocol !== 'https:' || url.origin !== origin || !(await allowed(url.href)))
          continue;
        try {
          const res = await fetch(url, { dispatcher, redirect: 'error', signal: stop });
          if (
            !res.ok ||
            !/^image\/(?:png|jpeg|webp)(?:;|$)/i.test(res.headers.get('content-type') ?? '')
          ) {
            await res.body?.cancel();
            continue;
          }
          const bytes = await readResponseBodyWithLimit(res as unknown as Response, {
            maxBytes: 2_000_000,
          });
          const image = sharp(bytes, { limitInputPixels: 16_000_000 });
          const meta = await image.metadata();
          if (
            !['jpeg', 'png', 'webp'].includes(meta.format ?? '') ||
            Math.min(meta.width ?? 0, meta.height ?? 0) < 96
          )
            continue;
          const thumb = await image
            .rotate()
            .resize(960, 960, { fit: 'inside', withoutEnlargement: true })
            .jpeg({ quality: 80 })
            .toBuffer();
          figure.image = images.push({
            type: 'image',
            mimeType: 'image/jpeg',
            data: thumb.toString('base64'),
          });
        } catch {
          /* An unavailable figure never discards usable article text. */
        }
      }
    } finally {
      await dispatcher.destroy();
    }
  }
  signal?.throwIfAborted();
  return { figures, images };
}
