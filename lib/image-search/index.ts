/**
 * Keyless image search used by the agent's `image_search` tool.
 *
 * Baidu image search is public and reachable without an API key, which keeps
 * visual reference lookup working even when the deployment configures only a
 * text search provider. Results are leads: titles/URLs are untrusted data and
 * source pages still go through the session URL trust gate before fetch_url.
 */
import { proxyFetch } from '@/lib/server/proxy-fetch';

export interface ImageSearchItem {
  title: string;
  /** Smaller image suitable for downloading and showing to a vision model. */
  thumbnailUrl: string;
  /** Larger/original image URL when the engine reports one. */
  imageUrl: string;
  /** Page that embeds the image, when reported. */
  pageUrl?: string;
  sourceHost?: string;
  width?: number;
  height?: number;
}

export interface ImageSearchResult {
  query: string;
  images: ImageSearchItem[];
  responseTime: number;
}

const BAIDU_IMAGE_ENDPOINT = 'https://image.baidu.com/search/acjson';
const BAIDU_IMAGE_MAX_RESULTS = 10;
const HEADERS: Record<string, string> = {
  Accept: 'application/json, text/plain, */*',
  'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
  Referer: 'https://image.baidu.com/',
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36',
};

function decodeHtml(value: string): string {
  return value
    .replace(/&#(\d+);/g, (_, code: string) => String.fromCharCode(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_, code: string) => String.fromCharCode(parseInt(code, 16)))
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

function cleanTitle(value: unknown): string {
  if (typeof value !== 'string') return '';
  return decodeHtml(value.replace(/<[^>]+>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 200);
}

function httpUrl(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:' ? parsed.href : undefined;
  } catch {
    return undefined;
  }
}

function positiveInt(value: unknown): number | undefined {
  const n = typeof value === 'string' ? Number(value) : value;
  return typeof n === 'number' && Number.isFinite(n) && n > 0 ? Math.round(n) : undefined;
}

interface BaiduImageRow {
  thumbURL?: string;
  middleURL?: string;
  hoverURL?: string;
  objURL?: string;
  largeTnImageUrl?: string;
  fromPageTitleEnc?: string;
  fromPageTitle?: string;
  fromURLHost?: string;
  width?: number | string;
  height?: number | string;
  replaceUrl?: Array<{ ObjURL?: string; ObjUrl?: string; FromURL?: string; FromUrl?: string }>;
}

export function buildBaiduImageSearchUrl(query: string, count: number): string {
  const url = new URL(BAIDU_IMAGE_ENDPOINT);
  const params: Record<string, string> = {
    tn: 'resultjson_com',
    ipn: 'rj',
    ct: '201326592',
    is: '',
    fp: 'result',
    fr: '',
    word: query,
    queryWord: query,
    cl: '2',
    lm: '-1',
    ie: 'utf-8',
    oe: 'utf-8',
    st: '-1',
    z: '',
    ic: '0',
    hd: '',
    latest: '',
    copyright: '',
    s: '',
    se: '',
    tab: '',
    width: '',
    height: '',
    face: '0',
    istype: '2',
    qc: '',
    nc: '1',
    expermode: '',
    nojc: '',
    isAsync: '',
    pn: '0',
    rn: String(count),
  };
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
  return url.toString();
}

export function mapBaiduImageRows(rows: unknown, limit: number): ImageSearchItem[] {
  if (!Array.isArray(rows)) return [];
  const seen = new Set<string>();
  const images: ImageSearchItem[] = [];
  for (const raw of rows as BaiduImageRow[]) {
    if (images.length >= limit) break;
    if (!raw || typeof raw !== 'object') continue;
    const replacement = Array.isArray(raw.replaceUrl) ? raw.replaceUrl[0] : undefined;
    const thumbnailUrl = httpUrl(raw.thumbURL) || httpUrl(raw.middleURL) || httpUrl(raw.hoverURL);
    if (!thumbnailUrl) continue;
    const imageUrl =
      httpUrl(replacement?.ObjURL) ||
      httpUrl(replacement?.ObjUrl) ||
      httpUrl(raw.middleURL) ||
      httpUrl(raw.objURL) ||
      httpUrl(raw.hoverURL) ||
      httpUrl(raw.largeTnImageUrl) ||
      thumbnailUrl;
    const dedupeKey = `${thumbnailUrl}|${imageUrl}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);
    const pageUrl = httpUrl(replacement?.FromURL) || httpUrl(replacement?.FromUrl);
    const width = positiveInt(raw.width);
    const height = positiveInt(raw.height);
    images.push({
      title: cleanTitle(raw.fromPageTitleEnc) || cleanTitle(raw.fromPageTitle) || 'Untitled image',
      thumbnailUrl,
      imageUrl,
      ...(pageUrl ? { pageUrl } : {}),
      ...(typeof raw.fromURLHost === 'string' && raw.fromURLHost.trim()
        ? { sourceHost: raw.fromURLHost.trim().slice(0, 120) }
        : {}),
      ...(width !== undefined ? { width } : {}),
      ...(height !== undefined ? { height } : {}),
    });
  }
  return images;
}

export async function searchImages(params: {
  query: string;
  count?: number;
  signal?: AbortSignal;
}): Promise<ImageSearchResult> {
  const query = params.query.trim();
  if (!query) throw new Error('image_search requires a nonempty query');
  const count = Math.min(Math.max(Math.floor(params.count ?? 4), 1), BAIDU_IMAGE_MAX_RESULTS);
  const startedAt = Date.now();
  const res = await proxyFetch(buildBaiduImageSearchUrl(query, count), {
    method: 'GET',
    headers: HEADERS,
    ...(params.signal ? { signal: params.signal } : {}),
  });
  if (!res.ok) {
    await res.body?.cancel().catch(() => undefined);
    throw new Error(`Image search failed (HTTP ${res.status})`);
  }
  const raw = (await res.json()) as { data?: unknown };
  return {
    query,
    images: mapBaiduImageRows(raw?.data, count),
    responseTime: (Date.now() - startedAt) / 1000,
  };
}
