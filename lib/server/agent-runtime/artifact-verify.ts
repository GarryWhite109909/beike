/** Read-only validation for files produced in the desktop session workspace. */
import { promises as fs } from 'node:fs';
import path from 'node:path';
import JSZip from 'jszip';
import { Parser } from 'htmlparser2';
import { inlineScriptIssue } from './workspace-syntax';
import { Type, type Static } from 'typebox';
import type { AgentTool } from '@earendil-works/pi-agent-core';

import { isSensitivePath, resolveWorkspacePath } from './workspace-fs';

const MAX_VERIFY_BYTES = 64 * 1024 * 1024;
const MAX_JSON_BYTES = 8 * 1024 * 1024;
const utf8 = new TextDecoder('utf-8', { fatal: true });

const Params = Type.Object({
  path: Type.String({
    minLength: 1,
    description:
      'File path relative to the session workspace. This tool is read-only and does not execute or upload the file.',
  }),
});

export interface ArtifactCheck {
  id: string;
  passed: boolean;
  detail: string;
}

export type ArtifactKind =
  | 'json'
  | 'html'
  | 'office'
  | 'pdf'
  | 'glb'
  | 'stl'
  | 'wav'
  | 'midi'
  | 'image'
  | 'unknown';

export interface ArtifactVerification {
  path: string;
  kind: ArtifactKind;
  bytes: number;
  passed: boolean;
  checks: ArtifactCheck[];
  scope: 'structure_only';
  unverified: string;
}

function check(id: string, passed: boolean, detail: string): ArtifactCheck {
  return { id, passed, detail };
}

function extension(filePath: string): string {
  return path.extname(filePath).toLowerCase();
}

function relativePath(root: string, target: string): string {
  return (path.relative(root, target) || '.').split(path.sep).join('/');
}

function ascii(bytes: Buffer, start: number, length: number): string {
  return bytes.toString('latin1', start, start + length);
}

function hasBytes(bytes: Uint8Array, offset: number, expected: number[]): boolean {
  return expected.every((value, index) => bytes[offset + index] === value);
}

function detectKind(filePath: string): ArtifactKind {
  const ext = extension(filePath);
  if (ext === '.json' || ext === '.geojson') return 'json';
  if (ext === '.html' || ext === '.htm') return 'html';
  if (ext === '.docx' || ext === '.xlsx' || ext === '.pptx') return 'office';
  if (ext === '.pdf') return 'pdf';
  if (ext === '.glb') return 'glb';
  if (ext === '.stl') return 'stl';
  if (ext === '.wav') return 'wav';
  if (ext === '.mid' || ext === '.midi') return 'midi';
  if (
    ['.png', '.jpg', '.jpeg', '.gif', '.webp', '.avif', '.bmp', '.tif', '.tiff', '.svg'].includes(
      ext,
    )
  )
    return 'image';
  return 'unknown';
}

function verifyJson(bytes: Buffer, geo: boolean): ArtifactCheck[] {
  if (bytes.length > MAX_JSON_BYTES)
    return [check('json_size', false, 'JSON parsing is limited to 8 MiB.')];
  try {
    const value = JSON.parse(utf8.decode(bytes));
    const checks = [check('json_parse', true, 'JSON parsed as UTF-8.')];
    if (geo) {
      const valid =
        value?.type === 'FeatureCollection'
          ? Array.isArray(value.features)
          : value?.type === 'Feature'
            ? 'geometry' in value && 'properties' in value
            : value?.type === 'GeometryCollection'
              ? Array.isArray(value.geometries)
              : [
                  'Point',
                  'MultiPoint',
                  'LineString',
                  'MultiLineString',
                  'Polygon',
                  'MultiPolygon',
                ].includes(value?.type) && Array.isArray(value.coordinates);
      checks.push(
        check(
          'geojson_root',
          valid,
          valid ? 'Recognized GeoJSON root.' : 'Missing GeoJSON type or data array.',
        ),
      );
    }
    return checks;
  } catch {
    // Syntax errors from JSON.parse can include fragments of the input.
    return [check('json_parse', false, 'Invalid UTF-8 or malformed JSON.')];
  }
}

function verifyHtml(bytes: Buffer): ArtifactCheck[] {
  let html = false,
    body = false,
    closed = false,
    remote = false;
  const parser = new Parser({
    onopentag(tag, attrs) {
      if (tag === 'html') html = true;
      if (tag === 'body') body = true;
      if (tag === 'script' && /^(?:https?:)?\/\//i.test(attrs.src?.trim() ?? '')) remote = true;
    },
    onclosetag(tag, implied) {
      if (tag === 'html' && !implied) closed = true;
    },
  });
  let issue = '';
  try {
    const source = utf8.decode(bytes);
    parser.end(source);
    issue = inlineScriptIssue(source);
  } catch {
    return [check('html_parse', false, 'Could not parse UTF-8 HTML.')];
  }
  const complete = html && body && closed;
  return [
    ...(issue ? [check('inline_script_syntax', false, issue)] : []),
    check(
      'html_document',
      complete,
      complete
        ? 'HTML and body detected with a closing html tag.'
        : 'Expected a full HTML document with body and closing html tag.',
    ),
    check(
      'remote_script',
      !remote,
      remote
        ? 'Direct remote script found. Bundle it for offline use.'
        : 'No direct HTTP(S) script source found.',
    ),
  ];
}

function officeRequirements(filePath: string): string[] {
  const ext = extension(filePath);
  if (ext === '.docx') return ['[Content_Types].xml', '_rels/.rels', 'word/document.xml'];
  if (ext === '.xlsx') return ['[Content_Types].xml', '_rels/.rels', 'xl/workbook.xml'];
  return ['[Content_Types].xml', '_rels/.rels', 'ppt/presentation.xml'];
}

async function verifyOffice(
  filePath: string,
  bytes: Uint8Array,
  signal?: AbortSignal,
): Promise<ArtifactCheck[]> {
  try {
    const zip = await JSZip.loadAsync(bytes);
    const entries = Object.values(zip.files);
    // JSZip normalizes traversal segments. Inspect the original member name too.
    const unsafe = entries.some((entry) => {
      const name = entry.unsafeOriginalName ?? entry.name;
      return /^(?:\/|[a-z]:)/i.test(name) || name.includes('\\') || name.split('/').includes('..');
    });
    if (unsafe) return [check('zip_paths', false, 'Office package contains a non-relative path.')];
    const checks = [check('zip_open', true, 'Office ZIP directory opened.')];
    const required = officeRequirements(filePath);
    const pagePattern =
      extension(filePath) === '.pptx'
        ? /^ppt\/slides\/slide\d+\.xml$/
        : extension(filePath) === '.xlsx'
          ? /^xl\/worksheets\/sheet\d+\.xml$/
          : undefined;
    if (pagePattern) {
      const page = entries.find((entry) => !entry.dir && pagePattern.test(entry.name));
      if (!page)
        return [check('office_page', false, 'No worksheet or presentation slide was found.')];
      required.push(page.name);
    }
    for (const name of required) {
      const entry = zip.file(name);
      let size = 0;
      if (entry) {
        // Count decompressed bytes without extracting the package or expanding media.
        const stream = entry.nodeStream();
        const limit = 16 * 1024 * 1024;
        await new Promise<void>((resolve, reject) => {
          stream
            .on('error', reject)
            .on('end', resolve)
            .on('data', (block: Buffer) => {
              size += block.length;
              if (size > limit || signal?.aborted) {
                stream.pause();
                resolve();
              }
            });
        });
        signal?.throwIfAborted();
        if (size > limit)
          return [check('office_xml_size', false, 'An Office XML member exceeded 16 MiB.')];
      }
      checks.push(
        check(
          'office_' + name.replace(/[^a-z0-9]+/gi, '_'),
          size > 0,
          size ? 'Readable nonempty member ' + name : 'Missing or empty member ' + name,
        ),
      );
    }
    return checks;
  } catch {
    return [
      check('zip_open', false, 'Could not read the Office ZIP directory or required members.'),
    ];
  }
}

function verifyPdf(bytes: Buffer): ArtifactCheck[] {
  const header = /^%PDF-\d\.\d/.test(ascii(bytes, 0, 8));
  const tail = bytes
    .subarray(-2048)
    .toString('latin1')
    .match(/startxref\s+(\d+)\s+%%EOF\s*$/);
  const end = !!tail && Number(tail[1]) < bytes.length;
  return [
    check('pdf_header', header, header ? 'PDF version detected.' : 'Missing PDF version header.'),
    check(
      'pdf_eof',
      end,
      end
        ? 'Found final cross-reference offset and EOF marker.'
        : 'Missing or invalid startxref or EOF.',
    ),
  ];
}

function verifyGlb(bytes: Buffer): ArtifactCheck[] {
  if (
    bytes.length < 20 ||
    ascii(bytes, 0, 4) !== 'glTF' ||
    bytes.readUInt32LE(4) !== 2 ||
    bytes.readUInt32LE(8) !== bytes.length
  )
    return [
      check(
        'glb_header',
        false,
        'Expected a GLB 2 container with matching length and a JSON chunk.',
      ),
    ];
  const checks = [check('glb_header', true, 'GLB 2 container length matches.')];
  let offset = 12;
  while (offset < bytes.length) {
    if (offset + 8 > bytes.length)
      return [...checks, check('glb_chunk', false, 'Incomplete chunk header.')];
    const length = bytes.readUInt32LE(offset);
    const type = bytes.readUInt32LE(offset + 4);
    const end = offset + 8 + length;
    if (end > bytes.length || length % 4 || (type === 0x4e4f534a) !== (offset === 12))
      return [
        ...checks,
        check(
          'glb_chunk',
          false,
          'Check chunk type, alignment and declared size. The first chunk must be JSON.',
        ),
      ];
    if (offset === 12) {
      if (length > MAX_JSON_BYTES)
        return [...checks, check('glb_json_size', false, 'GLB JSON exceeds 8 MiB.')];
      try {
        const json = JSON.parse(utf8.decode(bytes.subarray(20, end)));
        const valid = json?.asset?.version === '2.0';
        checks.push(
          check(
            'glb_json',
            valid,
            valid ? 'glTF 2.0 metadata parsed.' : 'Missing glTF asset version 2.0.',
          ),
        );
      } catch {
        return [...checks, check('glb_json', false, 'Malformed UTF-8 glTF JSON.')];
      }
    }
    offset = end;
  }
  return checks;
}

function verifyStl(bytes: Buffer): ArtifactCheck[] {
  const triangles = bytes.length >= 84 ? bytes.readUInt32LE(80) : 0;
  if (triangles && 84 + triangles * 50 === bytes.length)
    return [
      check(
        'stl_length',
        true,
        'Binary triangle count matches file length. Triangles = ' + triangles,
      ),
    ];
  if (!/^\s*solid\b/i.test(ascii(bytes, 0, 80)))
    return [check('stl_format', false, 'Invalid binary STL length or missing ASCII solid.')];
  const text = bytes.toString('latin1');
  const valid =
    /\bfacet\s+normal\b/i.test(text) &&
    /\bvertex\b/i.test(text) &&
    /\bendfacet\b/i.test(text) &&
    /\bendsolid\b[^\r\n]*\s*$/i.test(text);
  return [
    check(
      'stl_format',
      valid,
      valid ? 'ASCII facet and solid markers present.' : 'Incomplete ASCII STL.',
    ),
  ];
}

function verifyWav(bytes: Buffer): ArtifactCheck[] {
  if (
    ascii(bytes, 0, 4) !== 'RIFF' ||
    ascii(bytes, 8, 4) !== 'WAVE' ||
    bytes.readUInt32LE(4) + 8 !== bytes.length
  )
    return [check('wav_header', false, 'Invalid RIFF/WAVE header or declared length.')];
  let format = false,
    data = false;
  let offset = 12;
  while (offset + 8 <= bytes.length) {
    const size = bytes.readUInt32LE(offset + 4);
    const id = ascii(bytes, offset, 4);
    offset += 8;
    if (offset + size > bytes.length) return [check('wav_chunk', false, 'Truncated WAVE chunk.')];
    if (id === 'fmt ' && size >= 16)
      format = bytes.readUInt16LE(offset + 2) > 0 && bytes.readUInt32LE(offset + 4) > 0;
    if (id === 'data' && size > 0) data = true;
    offset += size;
    if (offset < bytes.length) offset += size % 2;
  }
  const valid = format && data && offset === bytes.length;
  return [
    check(
      'wav_chunks',
      valid,
      valid
        ? 'Audio format and nonempty data chunks present.'
        : 'Check WAVE format, data and chunk boundaries.',
    ),
  ];
}

function verifyMidi(bytes: Buffer): ArtifactCheck[] {
  if (bytes.length < 14 || ascii(bytes, 0, 4) !== 'MThd' || bytes.readUInt32BE(4) !== 6)
    return [check('midi_header', false, 'Invalid MIDI header.')];
  const format = bytes.readUInt16BE(8),
    tracks = bytes.readUInt16BE(10);
  if (format > 2 || tracks === 0 || (format === 0 && tracks !== 1) || !bytes.readUInt16BE(12))
    return [check('midi_format', false, 'Invalid MIDI format, track count or time division.')];
  let offset = 14;
  for (let i = 0; i < tracks; i++) {
    if (offset + 8 > bytes.length || ascii(bytes, offset, 4) !== 'MTrk')
      return [check('midi_tracks', false, 'Missing MIDI track header.')];
    const size = bytes.readUInt32BE(offset + 4);
    offset += 8 + size;
    if (size < 4 || offset > bytes.length || !hasBytes(bytes, offset - 3, [0xff, 0x2f, 0]))
      return [check('midi_tracks', false, 'Truncated MIDI track or missing end event.')];
  }
  const valid = offset === bytes.length;
  return [
    check(
      'midi_tracks',
      valid,
      valid ? 'MIDI track lengths and end events match.' : 'Unexpected bytes after MIDI tracks.',
    ),
  ];
}

async function verifyImage(filePath: string, bytes: Buffer): Promise<ArtifactCheck[]> {
  const ext = extension(filePath).slice(1);
  if (ext === 'svg') {
    const valid =
      /<svg(?:\s|>)/i.test(ascii(bytes, 0, 4096)) &&
      /(?:<\/svg>|\/>)\s*$/i.test(bytes.subarray(-1024).toString('latin1'));
    return [
      check('svg_root', valid, valid ? 'SVG root markers present.' : 'Missing SVG root markers.'),
    ];
  }
  if (ext === 'bmp') {
    const valid =
      bytes.length >= 26 &&
      ascii(bytes, 0, 2) === 'BM' &&
      bytes.readUInt32LE(2) === bytes.length &&
      bytes.readUInt32LE(10) < bytes.length;
    return [
      check(
        'bmp_header',
        valid,
        valid ? 'BMP header and size match.' : 'Invalid BMP header or size.',
      ),
    ];
  }
  try {
    const sharp = (await import('sharp')).default;
    const meta = await sharp(bytes).metadata();
    const expected = ext === 'jpg' ? 'jpeg' : ext === 'tif' ? 'tiff' : ext;
    const matches =
      expected === 'avif'
        ? meta.format === 'heif' && meta.compression === 'av1'
        : meta.format === expected;
    const end =
      ext === 'png'
        ? ascii(bytes, bytes.length - 8, 4) === 'IEND'
        : expected === 'jpeg'
          ? hasBytes(bytes, bytes.length - 2, [0xff, 0xd9])
          : true;
    const valid = Boolean(matches && meta.width && meta.height && end);
    return [
      check(
        'image_metadata',
        valid,
        valid
          ? 'Image metadata matches, ' + meta.width + ' × ' + meta.height + '.'
          : 'Image type, dimensions or end marker mismatch.',
      ),
    ];
  } catch {
    return [check('image_metadata', false, 'Image metadata could not be read.')];
  }
}

export async function verifyArtifact(
  workspaceRoot: string,
  inputPath: string,
  signal?: AbortSignal,
): Promise<ArtifactVerification> {
  signal?.throwIfAborted();
  const kind = detectKind(inputPath.trim());
  const report = (bytes: number, checks: ArtifactCheck[]): ArtifactVerification => ({
    path: relativePath(workspaceRoot, path.resolve(workspaceRoot, inputPath.trim())),
    kind,
    bytes,
    checks,
    passed: checks.every((entry) => entry.passed),
    scope: 'structure_only',
    unverified:
      kind === 'html'
        ? 'Browser loading, interactions, layout and offline behavior were not tested.'
        : 'Content accuracy, rendering, playback and subject-specific correctness were not tested.',
  });
  const missing = () => report(0, [check('file_exists', false, 'File not found or inaccessible.')]);
  let target: string;
  try {
    target = resolveWorkspacePath(workspaceRoot, inputPath);
  } catch (error) {
    // The session directory is created lazily by writers. A probe must not create it.
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return missing();
    throw error;
  }
  if (isSensitivePath(workspaceRoot, target))
    throw new Error('Private workspace files are excluded from verification.');
  const stat = await fs.lstat(target).catch(() => null);
  if (!stat) return missing();
  if (!stat.isFile() || stat.nlink !== 1)
    return report(0, [check('file_type', false, 'Expected a regular file without links.')]);
  if (kind === 'unknown')
    return report(stat.size, [
      check('supported_type', false, 'Unsupported file type. Use a format-specific check.'),
    ]);
  if (!stat.size || stat.size > MAX_VERIFY_BYTES)
    return report(stat.size, [
      check('size_limit', false, 'Expected a nonempty file up to 64 MiB.'),
    ]);
  const handle = await fs.open(target, 'r');
  let bytes: Buffer;
  try {
    const current = await handle.stat();
    if (
      !current.isFile() ||
      current.nlink !== 1 ||
      current.ino !== stat.ino ||
      current.dev !== stat.dev ||
      current.size !== stat.size
    )
      return report(stat.size, [
        check(
          'file_changed',
          false,
          'File changed before verification. Retry once the writer finishes.',
        ),
      ]);
    bytes = Buffer.alloc(stat.size);
    let offset = 0;
    while (offset < bytes.length) {
      signal?.throwIfAborted();
      const { bytesRead } = await handle.read(bytes, offset, bytes.length - offset);
      if (!bytesRead) break;
      offset += bytesRead;
    }
    const after = await handle.stat();
    if (offset !== stat.size || after.size !== stat.size || after.mtimeMs !== stat.mtimeMs)
      return report(offset, [check('file_changed', false, 'File changed during verification.')]);
  } finally {
    await handle.close();
  }
  signal?.throwIfAborted();
  const inspect = {
    json: () => verifyJson(bytes, extension(target) === '.geojson'),
    html: () => verifyHtml(bytes),
    office: () => verifyOffice(target, bytes, signal),
    pdf: () => verifyPdf(bytes),
    glb: () => verifyGlb(bytes),
    stl: () => verifyStl(bytes),
    wav: () => verifyWav(bytes),
    midi: () => verifyMidi(bytes),
    image: () => verifyImage(target, bytes),
  };
  const checks = await inspect[kind]();
  signal?.throwIfAborted();
  return report(bytes.length, checks);
}

export function formatArtifactVerification(result: ArtifactVerification): string {
  return JSON.stringify(result, null, 2);
}

export function artifactVerifyPromptBlock(): string {
  return [
    '## Artifact verification',
    'For files in the local terminal folder only, call verify_artifact on final JSON, GeoJSON, HTML, Office, PDF, GLB, STL, WAV, MIDI and image outputs. Check passed and fix failed checks. Files in publish_file and workspace_file have separate receipts.',
    'The result is structural evidence. HTML runtime behavior still needs browser verification, and media semantics or visual quality may need a domain-specific check.',
  ].join('\n');
}

export function buildArtifactVerifyTool(workspaceRoot: string): AgentTool {
  const tool: AgentTool<typeof Params, unknown> = {
    name: 'verify_artifact',
    label: 'Verify workspace artifact',
    description:
      'Read-only structural validation for a workspace artifact. Checks JSON, HTML structure, Office ZIP members, PDF, GLB, STL, WAV, MIDI and image signatures. It does not execute, upload, or modify files. HTML runtime behavior still requires browser verification.',
    parameters: Params,
    executionMode: 'sequential',
    execute: async (_id: string, params: Static<typeof Params>, signal) => {
      const result = await verifyArtifact(workspaceRoot, params.path, signal);
      return {
        content: [{ type: 'text' as const, text: formatArtifactVerification(result) }],
        details: result,
      };
    },
  };
  return tool as unknown as AgentTool;
}
