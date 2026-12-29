import { escapeHtmlText } from '@/lib/export/standalone-html/assemble';

export function isHtmlDeliverable(filename: string) {
  return /\.html?$/i.test(filename);
}

export type DeliverableKind = 'html' | 'text' | 'image' | 'pdf' | 'office' | 'binary';

const TEXT_EXTENSIONS = new Set([
  'md', 'markdown', 'txt', 'csv', 'tsv', 'json', 'log', 'xml', 'yaml', 'yml',
  'js', 'mjs', 'cjs', 'ts', 'tsx', 'jsx', 'css', 'html.txt', 'py',
]);
const IMAGE_EXTENSIONS = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'avif']);
const OFFICE_EXTENSIONS = new Set(['docx', 'xlsx', 'pptx', 'doc', 'xls', 'ppt']);

/** Content family used to pick the right-hand preview surface. */
export function deliverableKind(filename: string): DeliverableKind {
  const lower = filename.toLowerCase();
  if (/\.html?$/.test(lower)) return 'html';
  if (lower.endsWith('.pdf')) return 'pdf';
  const ext = lower.includes('.') ? lower.slice(lower.lastIndexOf('.') + 1) : '';
  if (TEXT_EXTENSIONS.has(ext)) return 'text';
  if (IMAGE_EXTENSIONS.has(ext)) return 'image';
  if (OFFICE_EXTENSIONS.has(ext)) return 'office';
  return 'binary';
}

export function imageContentType(filename: string): string | undefined {
  const ext = filename.toLowerCase().split('.').pop() ?? '';
  return ({ png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml', avif: 'image/avif' } as Record<string, string>)[ext];
}

const VIEWER_STYLE = [
  'html,body{margin:0;height:100%;overflow:hidden}',
  'body{background:#07111a;color:#e9f0f6;font-family:"Microsoft YaHei UI","PingFang SC","Noto Sans SC",sans-serif}',
  '.zx-bar{height:46px;box-sizing:border-box;display:flex;align-items:center;gap:10px;padding:0 12px;background:#0b1723;border-bottom:1px solid rgba(255,255,255,.1);font-size:13px}',
  '.zx-bar b{font-weight:600;letter-spacing:.02em;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
  '.zx-bar a{color:#ffcf8a;text-decoration:none;padding:6px 11px;border-radius:8px;border:1px solid rgba(255,255,255,.14);white-space:nowrap;line-height:1.2}',
  '.zx-bar a:hover{background:rgba(255,255,255,.08)}',
  '.zx-bar .zx-sp{flex:1;min-width:4px}',
  'iframe{display:block;width:100%;height:calc(100% - 46px);height:calc(100dvh - 46px);border:0}',
].join('');

/**
 * Add a slim in-app toolbar around the sandboxed HTML deliverable so opening the
 * preview link inside the desktop shell never strands the user on a page with
 * no browser chrome. The generated page still runs inside its original
 * allow-scripts iframe and keeps working when the downloaded file is opened
 * offline.
 */
export function buildInlineViewer(wrapped: string, filename: string): string {
  const safeName = escapeHtmlText(filename);
  const bar =
    '<div class="zx-bar">' +
    '<a href="/" onclick="if(history.length>1){history.back();return false;}" title="返回知序">← 返回知序</a>' +
    '<b>' + safeName + '</b><span class="zx-sp"></span>' +
    '<a href="?download=1" title="保存到本机离线打开">下载 HTML</a>' +
    '</div>';
  let html = /<title>[\s\S]*?<\/title>/i.test(wrapped)
    ? wrapped.replace(/<title>[\s\S]*?<\/title>/i, '<title>' + safeName + '</title>')
    : wrapped.replace(/<head([^>]*)>/i, '<head$1><title>' + safeName + '</title>');
  html = /<style>[\s\S]*?<\/style>/i.test(html)
    ? html.replace(/<style>[\s\S]*?<\/style>/i, '<style>' + VIEWER_STYLE + '</style>')
    : html.replace(/<\/head>/i, '<style>' + VIEWER_STYLE + '</style></head>');
  return /<body([^>]*)>/i.test(html) ? html.replace(/<body([^>]*)>/i, '<body$1>' + bar) : bar + html;
}
