import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  buildRuntimeCapabilitiesTool,
  runtimeCapabilitiesFor,
  runtimeCapabilitiesText,
  runtimeCapabilitiesPromptBlock,
} from '@/lib/server/agent-runtime/runtime-capabilities';
import { diagnoseRuntimeFailure } from '@/lib/server/agent-runtime/local-terminal';

let dir: string | undefined;
afterEach(() => {
  if (dir) rmSync(dir, { recursive: true, force: true });
  dir = undefined;
});

function fakeApp(): string {
  dir = mkdtempSync(join(tmpdir(), 'beike-capabilities-'));
  const dists = join(dir, 'python', 'packages');
  for (const [folder, metadata] of [
    ['numpy-2.5.5.dist-info', 'Name: numpy\nVersion: 2.5.5\n'],
    ['pandas-3.1.2.dist-info', 'Name: pandas\nVersion: 3.1.2\n'],
    ['matplotlib-3.11.2.dist-info', 'Name: matplotlib\nVersion: 3.11.2\n'],
  ] as const) {
    mkdirSync(join(dists, folder), { recursive: true });
    writeFileSync(join(dists, folder, 'METADATA'), metadata);
  }
  const libs = join(dir, 'node-libs', 'node_modules', '@scope', 'pkg');
  writeFileSync(join(dir, 'python', 'python.exe'), 'fixture');
  mkdirSync(libs, { recursive: true });
  writeFileSync(
    join(libs, 'package.json'),
    JSON.stringify({ name: '@scope/pkg', version: '1.2.3' }),
  );
  return dir;
}

describe('runtime capability inventory', () => {
  it('distinguishes local files, browser automation and required lesson inputs', () => {
    const app = fakeApp();
    const empty = runtimeCapabilitiesFor(app, join(app, 'empty'));
    expect(empty.browser).toEqual([]);
    expect(empty.recipes.find((r) => r.id === 'browser_3d')?.available).toBe(false);
    expect(empty.recipes.find((r) => r.id === 'node_build')?.available).toBe(false);
    const mapping = JSON.parse(runtimeCapabilitiesText(empty, '等高线'));
    expect(mapping.recipes).toHaveLength(1);
    expect(mapping.recipes[0]).toMatchObject({
      id: 'browser_geojson',
      inputs: expect.stringContaining('elevation grid'),
      verify: expect.stringContaining('coordinate order'),
    });
    expect(JSON.parse(runtimeCapabilitiesText(empty, '音高')).recipes[0].id).toBe('browser_audio');
    expect(JSON.parse(runtimeCapabilitiesText(empty, '变量')).recipes[0].id).toBe(
      'python_debug_trace',
    );
    expect(
      diagnoseRuntimeFailure(app, 'node', "Error: Cannot find module './local'"),
    ).toBeUndefined();
    expect(
      diagnoseRuntimeFailure(app, 'node', "Error: Cannot find module '@scope/pkg/subpath'"),
    ).toBeUndefined();
  });

  it('reports recipes from verified package and browser-library inventories', () => {
    const snapshot = runtimeCapabilitiesFor(fakeApp());
    expect(snapshot.schemaVersion).toBe(1);
    expect(snapshot.python).toEqual([
      { name: 'matplotlib', version: '3.11.2' },
      { name: 'numpy', version: '2.5.5' },
      { name: 'pandas', version: '3.1.2' },
    ]);
    expect(snapshot.node).toContain('@scope/pkg@1.2.3');
    expect(snapshot.recipes.find((recipe) => recipe.id === 'python_data')).toMatchObject({
      available: true,
      route: 'python',
    });
    expect(snapshot.recipes.find((recipe) => recipe.id === 'browser_3d')).toMatchObject({
      available: true,
      route: 'browser',
    });
    expect(
      snapshot.recipes.find((recipe) => recipe.id === 'browser_rich_visualization'),
    ).toMatchObject({ available: true, route: 'browser' });
    expect(snapshot.recipes.find((recipe) => recipe.id === 'cloud_heavy_media')).toMatchObject({
      available: false,
      route: 'cloud',
    });
  });

  it('gives the model a concise route prompt and supports focused machine-readable lookup', async () => {
    const app = fakeApp();
    const snapshot = runtimeCapabilitiesFor(app);
    const prompt = runtimeCapabilitiesPromptBlock(snapshot);
    expect(prompt).toContain('Choose from verified routes');
    expect(prompt).toContain('Do not run pip, npm');

    const tool = buildRuntimeCapabilitiesTool(app) as unknown as {
      execute: (id: string, params: unknown) => Promise<{ content: Array<{ text: string }> }>;
    };
    const result = await tool.execute('call', { focus: 'GIS' });
    const payload = JSON.parse(result.content[0]!.text) as {
      schemaVersion: number;
      recipes: Array<{ id: string }>;
    };
    expect(payload.schemaVersion).toBe(1);
    expect(payload.recipes.some((recipe) => recipe.id === 'cloud_heavy_media')).toBe(true);
  });

  it('turns missing package errors into bounded alternatives without suggesting installation', () => {
    const app = fakeApp();
    expect(
      diagnoseRuntimeFailure(app, 'python', "ModuleNotFoundError: No module named 'geopandas'"),
    ).toContain('browser SVG/Canvas with GeoJSON');
    expect(diagnoseRuntimeFailure(app, 'node', "Error: Cannot find module 'echarts'")).toContain(
      'Do not retry npm install',
    );
    expect(
      diagnoseRuntimeFailure(app, 'python', "ModuleNotFoundError: No module named 'numpy'"),
    ).toBeUndefined();
  });
});
