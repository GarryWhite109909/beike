import { afterEach, expect, it, vi } from 'vitest';
import { resolve } from 'node:path';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { terminalFile, terminalFiles } from '@/lib/server/agent-runtime/terminal-files';
import {
  desktopRuntime,
  executeApproved,
  grantLocalTerminalTrust,
  hasLocalTerminalTrust,
  localTerminalTools,
  resetLocalTerminalTrust,
  revokeLocalTerminalTrust,
} from '@/lib/server/agent-runtime/local-terminal';

afterEach(() => {
  resetLocalTerminalTrust();
  vi.unstubAllEnvs();
});
it('never registers a host shell on a normal web deployment', () => {
  vi.stubEnv('BEIKE_DESKTOP_TOOLS', undefined);
  expect(localTerminalTools('session')).toEqual([]);
});
const app = resolve('output/desktop-check/app');
it.runIf(process.platform === 'win32')(
  'offers model, map and music outputs while excluding private files',
  async () => {
    const root = mkdtempSync(resolve(tmpdir(), 'file-list-'));
    try {
      mkdirSync(resolve(root, 'python'));
      writeFileSync(resolve(root, 'python/python.exe'), '');
      writeFileSync(resolve(root, 'ApproveCommand.exe'), '');
      vi.stubEnv('BEIKE_DESKTOP_TOOLS', root);
      vi.stubEnv('BEIKE_WORKSPACES', root);
      vi.stubEnv('OWNER_SINGLE_USER', 'true');
      vi.stubEnv('HOSTNAME', '127.0.0.1');
      const cwd = desktopRuntime('files')!.cwd;
      mkdirSync(cwd);
      mkdirSync(desktopRuntime('foreign')!.cwd);
      writeFileSync(resolve(desktopRuntime('foreign')!.cwd, 'part.glb'), 'different');
      const files = ['map.geojson', 'part.glb', 'part.stl', 'tone.mid', 'tone.midi'];
      for (const f of [...files, 'credentials.json', 'secrets.json', '.env.json'])
        writeFileSync(resolve(cwd, f), 'fixture');
      const listed = await terminalFiles('files');
      expect(listed.map((f) => f.filename).sort()).toEqual(files);
      for (const file of listed) {
        expect(await terminalFile('files', file.key)).toMatchObject({ filename: file.filename });
        expect(await terminalFile('foreign', file.key)).toBeUndefined();
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  },
);
it.runIf(process.platform === 'win32' && existsSync(resolve(app, 'ApproveCommand.exe')))(
  'runs offline Python, Node and PowerShell with a shared per-session folder and no server settings',
  async () => {
    vi.stubEnv('BEIKE_DESKTOP_TOOLS', app);
    vi.stubEnv('BEIKE_WORKSPACES', resolve('output/desktop-check/sessions'));
    vi.stubEnv('OWNER_SINGLE_USER', 'true');
    vi.stubEnv('HOSTNAME', '0.0.0.0');
    expect(localTerminalTools('one')).toEqual([]);
    vi.stubEnv('HOSTNAME', '127.0.0.1');
    const r = desktopRuntime('one')!;
    expect(r.cwd).not.toEqual(desktopRuntime('two')!.cwd);
    expect(r.env).not.toHaveProperty('DATABASE_URL');
    expect(r.env).not.toHaveProperty('NODE_OPTIONS');
    expect(r.env.MPLBACKEND).toBe('Agg');
    expect(r.env.MPLCONFIGDIR).toContain('.matplotlib');
    const allTools = localTerminalTools('one');
    expect(allTools.map((item) => item.name)).toEqual([
      'local_terminal',
      'process_output',
      'process_stop',
      'process_list',
    ]);
    const tool = allTools[0]!;
    expect(tool.name).toBe('local_terminal');
    await expect(
      tool.execute('id', { engine: 'node', code: '1', purpose: 'x\ny' }),
    ).rejects.toThrow(/Invalid/);
    const run = (engine: 'python' | 'node' | 'powershell', code: string) =>
      executeApproved(r, { engine, purpose: '测试', code }, new AbortController().signal);
    const python = await run(
      'python',
      'from pathlib import Path\nimport numpy as np, pptx, docx, openpyxl, PIL.Image\nPath("result.txt").write_text("结果"+str(np.dot([6],[7])),encoding="utf-8")\nprint("完成")',
    );
    expect(python).toMatchObject({ exitCode: 0, stdout: expect.stringContaining('完成') });
    const artifact = (await terminalFiles('one')).find((f) => f.filename === 'result.txt')!;
    expect(artifact.terminal).toBe(true);
    const result = await terminalFile('one', artifact.key);
    expect(new TextDecoder().decode(result?.bytes)).toBe('结果42');
    expect(await terminalFile('one', '../result.txt')).toBeUndefined();
    expect(await terminalFiles('two')).toEqual([]);
    expect(
      (await run('node', 'console.log(require("node:fs").readFileSync("result.txt","utf8"))'))
        .stdout,
    ).toContain('结果42');
    expect(
      (await run('powershell', 'Get-Content -Encoding UTF8 -LiteralPath result.txt')).stdout,
    ).toContain('结果42');
    const big = await run('node', 'console.log("a".repeat(30000))');
    expect(big.truncated).toBe(true);
    expect(big.stdout.length).toBe(24000);
    expect(big.stdoutLog).toMatch(/^\.terminal\/exec-[a-f0-9]+\.out\.log$/);
    expect(readFileSync(resolve(r.cwd, big.stdoutLog!), 'utf8')).toContain('a'.repeat(30000));
    expect((await run('python', 'raise ValueError("test")')).exitCode).not.toBe(0);
    await run('node', 'require("node:fs").writeFileSync("result.txt","updated version")');
    expect(await terminalFile('one', artifact.key)).toBeUndefined();
  },
  20000,
);

it.runIf(process.platform === 'win32')(
  'skips the confirmation dialog only after the session is trusted, and asks again after revoke',
  async () => {
    const root = mkdtempSync(resolve(tmpdir(), 'local-trust-'));
    try {
      mkdirSync(resolve(root, 'python'));
      writeFileSync(resolve(root, 'python', 'python.exe'), '');
      // An empty executable cannot launch: reaching the approval step would reject.
      writeFileSync(resolve(root, 'ApproveCommand.exe'), '');
      vi.stubEnv('BEIKE_DESKTOP_TOOLS', root);
      vi.stubEnv('BEIKE_WORKSPACES', root);
      vi.stubEnv('OWNER_SINGLE_USER', 'true');
      vi.stubEnv('HOSTNAME', '127.0.0.1');
      const tool = localTerminalTools('trust-session')[0]!;
      await expect(
        tool.execute('untrusted', {
          engine: 'node',
          purpose: '算一下',
          code: 'console.log(6 * 7)',
        }),
      ).rejects.toThrow();
      expect(hasLocalTerminalTrust('trust-session')).toBe(false);

      grantLocalTerminalTrust('trust-session');
      const trusted = await tool.execute('trusted', {
        engine: 'node',
        purpose: '算一下',
        code: 'console.log(6 * 7)',
      });
      expect((trusted as { details?: unknown }).details).toMatchObject({
        engine: 'node',
        exitCode: 0,
      });
      const text = (trusted.content[0] as { text: string }).text;
      expect(text).toContain('"stdout":"42');
      expect(text).not.toContain('Output exceeded the preview limit.');

      const big = await tool.execute('trusted-big', {
        engine: 'node',
        purpose: '长输出',
        code: 'console.log("b".repeat(30000))',
      });
      const bigText = (big.content[0] as { text: string }).text;
      expect(bigText).toContain('Output exceeded the preview limit.');
      expect(bigText).toContain('.terminal/exec-');
      const cwd = desktopRuntime('trust-session')!.cwd;
      const logMatch = bigText.match(/\.terminal\/exec-[a-f0-9]+\.out\.log/);
      expect(logMatch).not.toBeNull();
      expect(readFileSync(resolve(cwd, logMatch![0]), 'utf8')).toContain('b'.repeat(30000));

      revokeLocalTerminalTrust('trust-session');
      await expect(
        tool.execute('revoked', { engine: 'node', purpose: '算一下', code: 'console.log(1)' }),
      ).rejects.toThrow();
      expect(hasLocalTerminalTrust('trust-session')).toBe(false);
    } finally {
      resetLocalTerminalTrust();
      rmSync(root, { recursive: true, force: true });
    }
  },
  20000,
);

it.runIf(process.platform === 'win32')(
  'lets the runner permission broker replace the native confirmation dialog',
  async () => {
    const root = mkdtempSync(resolve(tmpdir(), 'local-broker-'));
    try {
      mkdirSync(resolve(root, 'python'));
      writeFileSync(resolve(root, 'python', 'python.exe'), '');
      writeFileSync(resolve(root, 'ApproveCommand.exe'), '');
      vi.stubEnv('BEIKE_DESKTOP_TOOLS', root);
      vi.stubEnv('BEIKE_WORKSPACES', root);
      vi.stubEnv('OWNER_SINGLE_USER', 'true');
      vi.stubEnv('HOSTNAME', '127.0.0.1');
      const tool = localTerminalTools('broker-session', {
        permissionBroker: { request: vi.fn(async () => ({ decision: 'allow' as const })) },
      })[0]!;
      expect((tool as { contract?: { permission?: { confirmationHandledByTool?: boolean } } }).contract)
        .toMatchObject({ permission: { confirmationHandledByTool: false } });
      const result = await tool.execute('broker-call', {
        engine: 'node',
        purpose: 'broker approval test',
        code: 'console.log(2 + 2)',
      });
      expect((result as { details?: unknown }).details).toMatchObject({ exitCode: 0 });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  },
  20_000,
);
