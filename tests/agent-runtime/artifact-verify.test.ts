import { existsSync, mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import JSZip from 'jszip';
import sharp from 'sharp';
import { makeWord, makeWorkbook } from '@/lib/server/agent-runtime/office-files';
import { afterEach, describe, expect, it } from 'vitest';

import {
  buildArtifactVerifyTool,
  verifyArtifact,
} from '@/lib/server/agent-runtime/artifact-verify';

let workspace: string | undefined;

afterEach(() => {
  if (workspace) rmSync(workspace, { recursive: true, force: true });
  workspace = undefined;
});

function makeWorkspace() {
  workspace = mkdtempSync(join(tmpdir(), 'beike-artifact-verify-'));
  mkdirSync(join(workspace, 'out'), { recursive: true });
  return workspace;
}

describe('artifact verification', () => {
  it('reports a missing artifact without creating a session folder on the first call', async () => {
    const root = join(makeWorkspace(), 'fresh-session');
    await expect(verifyArtifact(root, 'lesson.json')).resolves.toMatchObject({
      path: 'lesson.json',
      kind: 'json',
      bytes: 0,
      passed: false,
      checks: [{ id: 'file_exists', passed: false }],
    });
    await expect(verifyArtifact(root, '../other.json')).rejects.toThrow(/escapes/);
    expect(existsSync(root)).toBe(false);
  });

  it('validates JSON and reports malformed JSON as data', async () => {
    const root = makeWorkspace();
    writeFileSync(join(root, 'out', 'good.json'), '{"answer":42}\n');
    writeFileSync(join(root, 'out', 'bad.json'), '{"answer":}\n');

    await expect(verifyArtifact(root, 'out/good.json')).resolves.toMatchObject({
      kind: 'json',
      passed: true,
      bytes: 14,
    });
    await expect(verifyArtifact(root, 'out/bad.json')).resolves.toMatchObject({
      kind: 'json',
      passed: false,
    });
  });

  it('checks required Office package members without extracting or executing it', async () => {
    const root = makeWorkspace();
    const zip = new JSZip();
    zip.file('[Content_Types].xml', '<Types/>');
    zip.file('_rels/.rels', '<Relationships/>');
    zip.file('word/document.xml', '<document/>');
    writeFileSync(
      join(root, 'out', 'lesson.docx'),
      await zip.generateAsync({ type: 'nodebuffer' }),
    );

    const result = await verifyArtifact(root, 'out/lesson.docx');
    expect(result).toMatchObject({ kind: 'office', passed: true });
    expect(result.checks.map((entry) => entry.id)).toContain('office_word_document_xml');
  });

  it('checks binary signatures and keeps paths inside the workspace', async () => {
    const root = makeWorkspace();
    writeFileSync(
      join(root, 'out', 'image.png'),
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    );
    const image = await verifyArtifact(root, 'out/image.png');
    expect(image.passed).toBe(false);
    writeFileSync(
      join(root, 'out', 'image.png'),
      await sharp({ create: { width: 2, height: 2, channels: 3, background: 'white' } })
        .png()
        .toBuffer(),
    );
    expect(await verifyArtifact(root, 'out/image.png')).toMatchObject({
      passed: true,
      scope: 'structure_only',
    });

    await expect(verifyArtifact(root, '../outside.png')).rejects.toThrow(
      /escapes the session workspace/i,
    );

    const tool = buildArtifactVerifyTool(root) as unknown as {
      execute: (id: string, params: { path: string }) => Promise<{ details: { passed: boolean } }>;
    };
    await expect(tool.execute('call', { path: 'out/missing.pdf' })).resolves.toMatchObject({
      details: { passed: false },
    });
  });

  it('rejects private files and avoids leaking parser fragments', async () => {
    const root = makeWorkspace();
    writeFileSync(join(root, 'credentials.json'), '{}');
    await expect(verifyArtifact(root, 'credentials.json')).rejects.toThrow(/excluded/);
    writeFileSync(join(root, 'notes.json'), 'private_note');
    expect(JSON.stringify(await verifyArtifact(root, 'notes.json'))).not.toContain('private_note');
    writeFileSync(join(root, 'good.json'), '"�"');
    expect((await verifyArtifact(root, 'good.json')).passed).toBe(true);
    await expect(verifyArtifact(root, 'good.json', AbortSignal.abort())).rejects.toThrow();
  });

  it('catches broken inline modules without interpreting embedded data or external scripts', async () => {
    const root = makeWorkspace();
    const target = join(root, 'demo.html');
    const prefix = '<html><body><script type="application/json">not JS</script><script src="local.js">?</script>\n';
    writeFileSync(target, prefix + '<script type="module">export const n = ;</script></body></html>');
    const report = await verifyArtifact(root, 'demo.html');
    expect(report.passed).toBe(false);
    expect(report.checks).toContainEqual(expect.objectContaining({ id: 'inline_script_syntax', detail: expect.stringContaining('line 2') }));
    writeFileSync(target, prefix + '<script type="module">export const n = 1;</script></body></html>');
    expect((await verifyArtifact(root, 'demo.html')).passed).toBe(true);
  });

  it('separates static document checks from actual browser results', async () => {
    const root = makeWorkspace();
    const page = (body: string) => '<html><head></head><body>' + body + '</body></html>';
    writeFileSync(join(root, 'page.html'), page('<script>throw Error()</script>'));
    const report = await verifyArtifact(root, 'page.html');
    expect(report).toMatchObject({ passed: true, scope: 'structure_only' });
    expect(report.unverified).toContain('interactions');
    expect(report.checks.some((check) => check.id === 'browser_runtime')).toBe(false);
    writeFileSync(join(root, 'page.html'), page('<script src=//example.org/a.js></script>'));
    expect((await verifyArtifact(root, 'page.html')).passed).toBe(false);
    writeFileSync(join(root, 'page.html'), '<html><body>');
    expect((await verifyArtifact(root, 'page.html')).passed).toBe(false);
  });

  it('reads native Office output and rejects empty, missing or unsafe package members', async () => {
    const root = makeWorkspace();
    writeFileSync(join(root, 'lesson.docx'), await makeWord('# 物理实验\n记录数据'));
    writeFileSync(join(root, 'results.xlsx'), await makeWorkbook('[["列"],[2]]'));
    for (const name of ['lesson.docx', 'results.xlsx'])
      expect((await verifyArtifact(root, name)).passed).toBe(true);
    const zip = new JSZip()
      .file('[Content_Types].xml', '<Types/>')
      .file('_rels/.rels', '<Relationships/>')
      .file('ppt/presentation.xml', '<presentation/>');
    const checkDeck = async () => {
      writeFileSync(
        join(root, 'deck.pptx'),
        await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' }),
      );
      return (await verifyArtifact(root, 'deck.pptx')).passed;
    };
    expect(await checkDeck()).toBe(false);
    zip.file('ppt/slides/slide1.xml', '');
    expect(await checkDeck()).toBe(false);
    zip.file('ppt/slides/slide1.xml', '<sld/>');
    expect(await checkDeck()).toBe(true);
    zip.file('../escape.xml', 'ignored');
    expect(await checkDeck()).toBe(false);
  });

  it('checks GLB version, JSON, chunk boundaries and exact STL length', async () => {
    const root = makeWorkspace();
    const valid = async (file: string, bytes: Buffer) => {
      writeFileSync(join(root, file), bytes);
      return (await verifyArtifact(root, file)).passed;
    };
    const json = Buffer.from('{"asset":{"version":"2.0"}} ');
    const glb = Buffer.alloc(20 + json.length);
    glb.write('glTF');
    glb.writeUInt32LE(2, 4);
    glb.writeUInt32LE(glb.length, 8);
    glb.writeUInt32LE(json.length, 12);
    glb.write('JSON', 16);
    json.copy(glb, 20);
    expect(await valid('model.glb', glb)).toBe(true);
    glb.writeUInt32LE(258, 4);
    expect(await valid('model.glb', glb)).toBe(false);
    glb.writeUInt32LE(2, 4);
    glb.writeUInt32LE(12, 8);
    expect(await valid('model.glb', glb.subarray(0, 12))).toBe(false);
    glb.writeUInt32LE(glb.length, 8);
    glb.writeUInt32LE(json.length + 4, 12);
    expect(await valid('model.glb', glb)).toBe(false);
    const stl = Buffer.alloc(134);
    stl.writeUInt32LE(1, 80);
    expect(await valid('part.stl', stl)).toBe(true);
    expect(await valid('part.stl', stl.subarray(0, 133))).toBe(false);
  });

  it.each([
    ['tone.mid', '4d546864000000060000000100604d54726b0000000400ff2f00'],
    [
      'tone.wav',
      '524946462600000057415645666d74201000000001000100401f0000803e00000200100064617461020000000000',
    ],
  ])('rejects incomplete tracks and audio data in %s', async (file, hex) => {
    const root = makeWorkspace();
    const data = Buffer.from(hex, 'hex');
    writeFileSync(join(root, file), data);
    expect((await verifyArtifact(root, file)).passed).toBe(true);
    if (file.endsWith('.wav')) data.writeUInt32LE(90, 40);
    else data.writeUInt16BE(2, 10);
    writeFileSync(join(root, file), data);
    expect((await verifyArtifact(root, file)).passed).toBe(false);
  });

  it.each([
    ['map.geojson', '{"type":"FeatureCollection","features":[]}', true],
    ['map.geojson', '{}', false],
    ['book.pdf', '%PDF-1.7\nstartxref\n9\n%%EOF\n', true],
    ['book.pdf', '%PDF-1.7\n%%EOF\n', false],
    ['plot.svg', '<svg xmlns="http://www.w3.org/2000/svg"></svg>', true],
  ] as const)('checks %s contents with expected result %s', async (file, source, passed) => {
    const root = makeWorkspace();
    writeFileSync(join(root, file), source);
    expect((await verifyArtifact(root, file)).passed).toBe(passed);
  });
});
