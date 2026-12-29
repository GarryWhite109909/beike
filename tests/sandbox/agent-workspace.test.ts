import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
vi.mock('server-only', () => ({}));
import { SandboxStore } from '@/lib/server/sandbox/store';
import { sessionSandboxWorkspace } from '@/lib/server/sandbox/agent-tools';

const grant = {
  session_id: 'session',
  environment_id: '11111111-1111-4111-8111-111111111111',
  grant_id: 'grant',
  allow_writes: false,
  allow_commands: false,
} as unknown as NonNullable<Awaited<ReturnType<typeof SandboxStore.findSessionGrant>>>;

beforeEach(() => {
  vi.stubEnv('DATABASE_URL', 'postgres://workspace-test');
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe('sessionSandboxWorkspace', () => {
  it('returns undefined without a database or a session grant', async () => {
    vi.stubEnv('DATABASE_URL', '');
    expect(await sessionSandboxWorkspace('session', 'owner')).toBeUndefined();
    vi.stubEnv('DATABASE_URL', 'postgres://workspace-test');
    const find = vi.spyOn(SandboxStore, 'findSessionGrant').mockResolvedValue(null);
    const open = vi.spyOn(SandboxStore, 'open');
    expect(await sessionSandboxWorkspace('session', 'owner')).toBeUndefined();
    expect(find).toHaveBeenCalledWith('session', 'owner');
    expect(open).not.toHaveBeenCalled();
  });

  it('registers fs tools and only the granted command tools', async () => {
    vi.spyOn(SandboxStore, 'findSessionGrant').mockResolvedValue(grant);
    const open = vi
      .spyOn(SandboxStore, 'open')
      .mockResolvedValue({} as Awaited<ReturnType<typeof SandboxStore.open>>);
    const readOnly = await sessionSandboxWorkspace('session', 'owner');
    expect(open).toHaveBeenCalledTimes(1);
    expect(readOnly?.allowWrites).toBe(false);
    expect(readOnly?.allowCommands).toBe(false);
    expect(readOnly?.tools.map((tool) => tool.name)).toEqual([
      'fs_list',
      'fs_read',
      'fs_grep',
      'fs_glob',
    ]);
    expect(readOnly?.createFsTools().map((tool) => tool.name)).toEqual([
      'fs_list',
      'fs_read',
      'fs_grep',
      'fs_glob',
    ]);

    vi.spyOn(SandboxStore, 'findSessionGrant').mockResolvedValue({
      ...grant,
      allow_writes: true,
      allow_commands: true,
    });
    const full = await sessionSandboxWorkspace('session', 'owner');
    expect(full?.allowWrites).toBe(true);
    expect(full?.allowCommands).toBe(true);
    expect(full?.tools.map((tool) => tool.name)).toEqual([
      'fs_list',
      'fs_read',
      'fs_write',
      'fs_edit',
      'fs_grep',
      'fs_glob',
      'sandbox_run',
      'sandbox_command_status',
      'sandbox_cancel_command',
    ]);
    const first = full!.createFsTools();
    const second = full!.createFsTools();
    expect(first).not.toBe(second);
    expect(first[0]).not.toBe(second[0]);
    expect(first[0]).not.toBe(full!.tools[0]);
  });
});
