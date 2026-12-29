'use client';
import { useEffect, useState } from 'react';
import type { Slide } from '@openmaic/dsl';
import { SlideThumbnail } from '@/components/slide-renderer/SlideThumbnail';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { iconButton } from './PreviewControls';

type Page = { name: string; rows: string[][] };
function elements(parent: Document | Element, tag: string) {
  return Array.from(parent.getElementsByTagNameNS('*', tag));
}
async function readOffice(data: ArrayBuffer, filename: string): Promise<Slide[] | Page[]> {
  const JSZip = (await import('jszip')).default;
  const zip = await JSZip.loadAsync(data);
  const entries = Object.values(zip.files);
  const size = entries.reduce(
    (sum, item) =>
      sum +
      ((item as unknown as { _data?: { uncompressedSize: number } })._data?.uncompressedSize ?? 0),
    0,
  );
  if (entries.length > 6000 || size > 180_000_000) throw Error('文档解压后过大，请在本机打开。');
  if (/\.pptx$/i.test(filename)) {
    const { importPptx } = await import('@openmaic/importer');
    return importPptx(data);
  }
  async function xml(name: string) {
    const text = await zip.file(name)?.async('string');
    if (!text || /<!DOCTYPE/i.test(text)) throw Error('无法解析文档内容');
    const doc = new DOMParser().parseFromString(text, 'application/xml');
    if (doc.querySelector('parsererror')) throw Error('文档内容损坏');
    return doc;
  }
  if (/\.docx$/i.test(filename)) {
    const doc = await xml('word/document.xml');
    return [
      {
        name: '正文',
        rows: elements(doc, 'p')
          .slice(0, 4000)
          .map((p) => [
            elements(p, 't')
              .map((t) => t.textContent)
              .join(''),
          ]),
      },
    ];
  }
  const shared = zip.file('xl/sharedStrings.xml')
    ? elements(await xml('xl/sharedStrings.xml'), 'si').map((s) => s.textContent)
    : [];
  const workbook = await xml('xl/workbook.xml');
  const links = elements(await xml('xl/_rels/workbook.xml.rels'), 'Relationship');
  const pages: Page[] = [];
  for (const sheet of elements(workbook, 'sheet').slice(0, 30)) {
    const rel = links.find((l) => l.getAttribute('Id') === sheet.getAttribute('r:id'));
    const path = rel?.getAttribute('Target');
    if (!path || !/^(?:\/xl\/)?worksheets\/[^/]+\.xml$/.test(path)) continue;
    const data = await xml(path.startsWith('/') ? path.slice(1) : 'xl/' + path);
    const rows = elements(data, 'row')
      .slice(0, 500)
      .map((r) => {
        const values: string[] = [];
        for (const c of elements(r, 'c')) {
          const ref = c.getAttribute('r')?.match(/^[A-Z]+/)?.[0];
          const index = ref
            ? [...ref].reduce((n, l) => 26 * n + l.charCodeAt(0) - 64, 0) - 1
            : values.length;
          if (index >= 60) continue;
          const t = c.getAttribute('t');
          const raw = elements(c, 'v')[0]?.textContent;
          const formula = elements(c, 'f')[0]?.textContent;
          values[index] =
            t === 's'
              ? (shared[Number(raw)] ?? '')
              : t === 'inlineStr'
                ? (c.textContent ?? '')
                : (raw ?? (formula ? '=' + formula : ''));
        }
        return Array.from(values, (x) => x ?? '');
      });
    pages.push({ name: sheet.getAttribute('name') ?? '工作表', rows });
  }
  return pages;
}
export default function OfficePreview({
  source,
  filename,
}: {
  source: File | string;
  filename: string;
}) {
  const [pages, setPages] = useState<Slide[] | Page[]>([]);
  const [error, setError] = useState('');
  const [index, setIndex] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    void (async () => {
      const blob =
        typeof source === 'string'
          ? await fetch(source, { signal: controller.signal }).then((r) => {
              if (!r.ok) throw Error();
              return r.blob();
            })
          : source;
      if (blob.size > 64 * 1024 * 1024) throw Error('文件超过 64 MB，请在本机打开。');
      const result = await readOffice(await blob.arrayBuffer(), filename);
      if (!result.length) throw Error();
      if (!controller.signal.aborted) setPages(result);
    })().catch((err) => {
      if (!controller.signal.aborted) setError(err.message || '无法预览，请用本机应用打开。');
    });
    return () => controller.abort();
  }, [source, filename]);
  const page = pages[index];
  if (!page)
    return (
      <div className="grid h-full place-content-center text-sm">{error || '正在读取文档…'}</div>
    );
  const word = /\.docx$/i.test(filename);
  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center justify-center gap-3 border-b bg-background py-1 text-xs">
        <button
          className={iconButton}
          disabled={!index}
          aria-label="上一页"
          onClick={() => setIndex(index - 1)}
        >
          <ChevronLeft size={16} />
        </button>
        <span>
          {'rows' in page ? page.name + ' · ' : ''}
          {index + 1} / {pages.length}
        </span>
        <button
          className={iconButton}
          disabled={index === pages.length - 1}
          aria-label="下一页"
          onClick={() => setIndex(index + 1)}
        >
          <ChevronRight size={16} />
        </button>
      </div>
      {'rows' in page ? (
        <div className="min-h-0 flex-1 overflow-auto p-5">
          <p className="mb-3 text-xs text-muted-foreground">
            {word
              ? '正文预览 · 最多 4000 段'
              : '数据预览 · 前 30 张表，每表前 500 行、60 列，公式不重算'}
          </p>
          {word ? (
            <article className="mx-auto max-w-3xl bg-background p-8 shadow-sm">
              {page.rows.map(([p], i) => (
                <p key={i} className="mb-2 whitespace-pre-wrap break-words leading-7">
                  {p}
                </p>
              ))}
            </article>
          ) : (
            <table className="border-collapse bg-background text-sm">
              <tbody>
                {page.rows.map((row, i) => (
                  <tr key={i}>
                    {row.map((value, j) => (
                      <td key={j} className="min-w-24 border px-3 py-2 whitespace-pre">
                        {value}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      ) : (
        <div
          className="grid min-h-0 flex-1 place-items-center overflow-hidden p-3"
          style={{ containerType: 'size' }}
        >
          <div
            className="shadow-md"
            style={{
              width: 'min(100cqw, ' + 100 / (page.viewportRatio || 0.5625) + 'cqh)',
              aspectRatio: String(1 / (page.viewportRatio || 0.5625)),
            }}
          >
            <SlideThumbnail slide={page} viewportRatio={page.viewportRatio || 0.5625} />
          </div>
        </div>
      )}
    </div>
  );
}
