// The durable event stores text, never arbitrary binary payloads. Build a
// native file on demand for both publication and owner-scoped downloads.
import JSZip from 'jszip';

export async function makeWord(content: string) {
  if (/\p{Cc}/u.test(content.replace(/[\n\t\r]/g, '')))
    throw Error('Remove invalid control characters.');
  const { Document, Packer, Paragraph, TextRun, HeadingLevel } = await import('docx');
  const lines = content.split(/\r?\n/);
  if (lines.length > 5000) throw Error('Split documents longer than 5000 paragraphs.');
  const children = lines.map((line) => {
    const [, prefix, text] = /^(?:(## |# |- ))?([\s\S]*)$/.exec(line)!;
    const title = prefix === '# ',
      section = prefix === '## ';
    return new Paragraph({
      heading: title ? HeadingLevel.TITLE : section ? HeadingLevel.HEADING_1 : undefined,
      bullet: prefix === '- ' ? { level: 0 } : undefined,
      spacing: { after: 120, line: 360 },
      keepNext: title || section,
      children: [
        new TextRun({
          text,
          size: title ? 36 : section ? 29 : 23,
          bold: title || section,
          color: title || section ? '184D59' : '20323E',
        }),
      ],
    });
  });
  const doc = new Document({
    creator: '知序',
    // Avoid docx's default hyperlink run (underline before color), which
    // fails validation in the Office 2007 Open XML schema.
    styles: { default: { hyperlink: { run: { color: '0563C1' } } } },
    sections: [{ children }],
  });
  return new Uint8Array(await Packer.toBuffer(doc));
}

const openXml = 'http://schemas.openxmlformats.org';
const rel = openXml + '/officeDocument/2006/relationships';
const spreadsheet = openXml + '/spreadsheetml/2006/main';
function label(column: number): string {
  return column < 26
    ? String.fromCharCode(65 + column)
    : label(Math.floor(column / 26) - 1) + label(column % 26);
}
function cell(value: unknown, ref: string) {
  if (value === null) return '';
  if (typeof value === 'number' && Number.isFinite(value) && Math.abs(value) < 1e15)
    return '<c r="' + ref + '"><v>' + value + '</v></c>';
  if (typeof value === 'boolean')
    return '<c r="' + ref + '" t="b"><v>' + Number(value) + '</v></c>';
  if (
    typeof value !== 'string' ||
    value.length > 32767 ||
    /[\p{Cc}]/u.test(value.replace(/[\n\t\r]/g, ''))
  )
    throw Error('Use plain cells. Quote long IDs and use finite numbers under 15 digits.');
  // Explicit text cells keep leading zeros and never execute supplied formulas.
  const safe = value
    .replace(/_x(?=[0-9a-f]{4}_)/gi, '_x005F_x')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');
  return '<c r="' + ref + '" t="inlineStr"><is><t xml:space="preserve">' + safe + '</t></is></c>';
}

type Sheet = { name: string; rows: unknown[][] };
function parseSheets(content: string): Sheet[] {
  const parsed = JSON.parse(content);
  const sheets = Array.isArray(parsed) ? [{ name: '数据', rows: parsed }] : parsed?.sheets;
  if (!Array.isArray(sheets) || sheets.length < 1 || sheets.length > 32)
    throw Error('Supply a table or 1 to 32 sheets.');
  const names = new Set<string>();
  let count = 0;
  for (const sheet of sheets) {
    const name = sheet?.name;
    if (
      typeof name !== 'string' ||
      name !== name.trim() ||
      !name ||
      name.length > 31 ||
      /[\p{Cc}\p{Cs}\\/?*:[\]]|^'|'$|_x[0-9a-f]{4}_|^history$/iu.test(name) ||
      names.has(name.toUpperCase())
    )
      throw Error('Use unique valid Excel sheet names of 1 to 31 characters.');
    names.add(name.toUpperCase());
    const rows = sheet.rows;
    if (
      !Array.isArray(rows) ||
      !rows.length ||
      rows.length > 10000 ||
      !Array.isArray(rows[0]) ||
      !rows[0].length ||
      rows[0].length > 256
    )
      throw Error('Use a rectangular table with headers, up to 256 columns and 10000 rows.');
    count += rows[0].length * rows.length;
    if (count > 50000) throw Error('Workbook exceeds 50000 cells.');
    if (rows.some((row: unknown) => !Array.isArray(row) || row.length !== rows[0].length))
      throw Error('Rows must have equal width. Use null for missing values.');
  }
  return sheets;
}

function escapeXml(value: string) {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}
function columnIndex(value: string) {
  return [...value].reduce((total, char) => total * 26 + char.charCodeAt(0) - 64, 0) - 1;
}

// Generate only internal range aggregates. Plain strings always stay literal,
// including pasted source data beginning with an equals sign.
function aggregate(
  value: object,
  current: Sheet,
  sheets: Sheet[],
  ref: string,
  budget: { remaining: number },
) {
  const { op, sheet, range } = value as Record<string, unknown>;
  const source = sheet === undefined ? current : sheets.find((s) => s.name === sheet);
  const match =
    typeof range === 'string' &&
    /^([A-Z]{1,2})([1-9]\d{0,4}):([A-Z]{1,2})([1-9]\d{0,4})$/.exec(range);
  if (
    !source ||
    !match ||
    typeof op !== 'string' ||
    !['SUM', 'AVERAGE', 'COUNT', 'MIN', 'MAX'].includes(op) ||
    Object.keys(value).some((k) => !['op', 'sheet', 'range'].includes(k))
  )
    throw Error(
      'Use a local aggregate such as {"op":"SUM","sheet":"Data","range":"B2:B5"} at ' + ref,
    );
  const left = columnIndex(match[1]!),
    right = columnIndex(match[3]!),
    first = Number(match[2]) - 1,
    last = Number(match[4]) - 1;
  if (left > right || first > last || last >= source.rows.length || right >= source.rows[0]!.length)
    throw Error('Out-of-bounds formula range at ' + ref);
  budget.remaining -= (right - left + 1) * (last - first + 1);
  if (budget.remaining < 0) throw Error('Reduce total formula references to 1000000 cells.');
  let sum = 0,
    n = 0,
    min = Infinity,
    max = -Infinity;
  for (let r = first; r <= last; r++)
    for (let c = left; c <= right; c++) {
      const item = source.rows[r]![c];
      if (typeof item === 'object' && item !== null)
        throw Error('Aggregate ranges must reference raw values only. Check ' + ref);
      if (typeof item !== 'number') continue;
      sum += item;
      n++;
      min = Math.min(min, item);
      max = Math.max(max, item);
    }
  if (op === 'AVERAGE' && !n) throw Error('No numeric values for AVERAGE at ' + ref);
  const result =
    op === 'COUNT'
      ? n
      : op === 'AVERAGE'
        ? sum / n
        : op === 'MIN'
          ? n
            ? min
            : 0
          : op === 'MAX'
            ? n
              ? max
              : 0
            : sum;
  if (!Number.isFinite(result)) throw Error('Non-finite aggregate at ' + ref);
  const prefix = source === current ? '' : "'" + source.name.replaceAll("'", "''") + "'!";
  return (
    '<c r="' +
    ref +
    '"><f>' +
    escapeXml(op + '(' + prefix + range + ')') +
    '</f><v>' +
    result +
    '</v></c>'
  );
}

export async function makeWorkbook(content: string) {
  const sheets = parseSheets(content);
  const zip = new JSZip();
  const budget = { remaining: 1000000 };
  const manifest: string[] = [],
    relationships: string[] = [],
    overrides: string[] = [];
  const relationship = (id: number, type: string, target: string) =>
    '<Relationship Id="rId' + id + '" Type="' + rel + '/' + type + '" Target="' + target + '"/>';
  const links = (body: string) =>
    '<Relationships xmlns="' +
    openXml +
    '/package/2006/relationships">' +
    body +
    '</Relationships>';
  for (const [index, sheet] of sheets.entries()) {
    const id = index + 1;
    const path = 'worksheets/sheet' + id + '.xml';
    manifest.push(
      '<sheet name="' + escapeXml(sheet.name) + '" sheetId="' + id + '" r:id="rId' + id + '"/>',
    );
    relationships.push(relationship(id, 'worksheet', path));
    overrides.push(
      '<Override PartName="/xl/' +
        path +
        '" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>',
    );
    const widths: number[] = Array(sheet.rows[0]!.length).fill(12);
    const data = sheet.rows.map((row, r) => {
      const cells = row.map((v, c) => {
        const ref = label(c) + (r + 1);
        if (v !== null && typeof v === 'object') {
          widths[c] = Math.max(widths[c]!, 18);
          return aggregate(v, sheet, sheets, ref, budget);
        }
        const xml = cell(v, ref);
        widths[c] = Math.min(
          55,
          Math.max(widths[c]!, 2 + String(v ?? '').replace(/[^\x00-\x7f]/g, 'xx').length),
        );
        return xml;
      });
      return '<row r="' + (r + 1) + '">' + cells.join('') + '</row>';
    });
    const cols = widths
      .map(
        (w, i) =>
          '<col min="' + (i + 1) + '" max="' + (i + 1) + '" width="' + w + '" customWidth="1"/>',
      )
      .join('');
    zip.file(
      'xl/' + path,
      '<worksheet xmlns="' +
        spreadsheet +
        '"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>' +
        cols +
        '</cols><sheetData>' +
        data.join('') +
        '</sheetData><autoFilter ref="A1:' +
        label(widths.length - 1) +
        sheet.rows.length +
        '"/></worksheet>',
    );
  }
  zip.file(
    '[Content_Types].xml',
    '<Types xmlns="' +
      openXml +
      '/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
      overrides.join('') +
      '</Types>',
  );
  zip.file('_rels/.rels', links(relationship(1, 'officeDocument', 'xl/workbook.xml')));
  zip.file('xl/_rels/workbook.xml.rels', links(relationships.join('')));
  zip.file(
    'xl/workbook.xml',
    '<workbook xmlns="' +
      spreadsheet +
      '" xmlns:r="' +
      rel +
      '"><sheets>' +
      manifest.join('') +
      '</sheets><calcPr calcId="0" calcMode="auto" fullCalcOnLoad="1"/></workbook>',
  );
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}
