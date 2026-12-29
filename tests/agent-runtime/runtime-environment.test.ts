import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { runtimeEnvironmentBlockFor } from '@/lib/server/agent-runtime/local-terminal';

let dir: string | undefined;
afterEach(() => {
  if (dir) rmSync(dir, { recursive: true, force: true });
  dir = undefined;
});

function fakeApp(withPackages: boolean): string {
  dir = mkdtempSync(join(tmpdir(), 'beike-env-'));
  if (withPackages) {
    const dists = join(dir, 'python', 'packages');
    mkdirSync(join(dists, 'numpy-2.5.5.dist-info'), { recursive: true });
    writeFileSync(
      join(dists, 'numpy-2.5.5.dist-info', 'METADATA'),
      'Metadata-Version: 2.1\nName: numpy\nVersion: 2.5.5\n',
    );
    mkdirSync(join(dists, 'pillow-13.0.0.dist-info'), { recursive: true });
    writeFileSync(
      join(dists, 'pillow-13.0.0.dist-info', 'METADATA'),
      'Metadata-Version: 2.1\nName: Pillow\nVersion: 13.0.0\n',
    );
    const libs = join(dir, 'node-libs', 'node_modules');
    mkdirSync(join(libs, 'three'), { recursive: true });
    writeFileSync(
      join(libs, 'three', 'package.json'),
      JSON.stringify({ name: 'three', version: '0.160.0' }),
    );
    mkdirSync(join(libs, '@esbuild', 'win32-x64'), { recursive: true });
  }
  return dir;
}

describe('runtime environment manifest', () => {
  it('lists the real Python/Node/browser packages and limits extracted from the app directory', () => {
    const block = runtimeEnvironmentBlockFor(fakeApp(true));
    expect(block).toContain('## Runtime environment');
    expect(block).toContain('Python 3.13 packages: numpy 2.5.5, Pillow 13.0.0');
    expect(block).toContain('three@0.160.0');
    expect(block).toContain('chart.js@4.4.8');
    expect(block).toContain('echarts@6.0.0');
    expect(block).toContain('NODE_PATH: three@0.160.0');
    expect(block).toContain('no pip network installs');
    expect(block).toContain('Agg');
    expect(block).toContain('Microsoft YaHei');
    expect(block).toContain('120 seconds');
    expect(block).toContain('three/addons/');
  });

  it('states plainly when no extra packages are installed', () => {
    const block = runtimeEnvironmentBlockFor(fakeApp(false));
    expect(block).toContain('- Python: standard library only.');
    expect(block).toContain('standard library only. No npm install.');
  });
});
