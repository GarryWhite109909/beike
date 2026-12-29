import { browserToolAvailable, runBrowserTask } from '@/lib/server/agent-runtime/browser-tool';
import { apiError } from '@/lib/server/api-response';
import { validateUrlForSSRF } from '@/lib/server/ssrf-guard';
import { withRequestOwner } from '@/lib/server/identity/with-owner';

export const runtime = 'nodejs';

export async function POST(request: Request) {
  if (!browserToolAvailable())
    return apiError('BROWSER_UNAVAILABLE', 503, 'browser is unavailable');

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return apiError('INVALID_REQUEST', 400, 'invalid JSON body');
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return apiError('INVALID_REQUEST', 400, 'request body must be an object');
  }
  const url = String((body as Record<string, unknown>).url ?? '').trim();
  let protocol = '';
  try {
    protocol = new URL(url.includes('://') ? url : 'https://' + url).protocol;
  } catch {
    protocol = '';
  }
  if (!url || url.length > 4096 || !/^https?:$/iu.test(protocol)) {
    return apiError('INVALID_REQUEST', 400, 'url must be an HTTP(S) URL');
  }

  return withRequestOwner(request, async (_owner, headers) => {
    const safeUrl = await validateUrlForSSRF(url);
    if (!safeUrl)
      return apiError('URL_BLOCKED', 400, 'the URL is blocked by the server URL policy');
    try {
      const result = await runBrowserTask({
        url: safeUrl,
        screenshot: false,
        maxChars: 12000,
        timeoutMs: 55000,
      });
      return new Response(
        JSON.stringify({
          ok: result.ok,
          title: result.title ?? '',
          url: result.url ?? safeUrl,
          text: result.text ?? '',
          interactive: result.interactive ?? [],
          errors: result.errors ?? [],
          warnings: result.warnings ?? [],
          ...(result.error ? { error: result.error } : {}),
        }),
        {
          status: result.ok ? 200 : 502,
          headers: { ...headers, 'content-type': 'application/json' },
        },
      );
    } catch (error) {
      return apiError(
        'BROWSER_OBSERVE_FAILED',
        502,
        error instanceof Error ? error.message : 'browser observe failed',
      );
    }
  });
}
