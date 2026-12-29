import { afterEach, expect, it, vi } from 'vitest';
import { POST } from '@/app/api/azure-voices/route';

afterEach(() => vi.unstubAllGlobals());

it('returns migration instructions instead of requesting the voice list', async () => {
  const fetch = vi.fn();
  vi.stubGlobal('fetch', fetch);
  const response = await POST();
  expect(response.status).toBe(400);
  expect(await response.json()).toMatchObject({
    errorCode: 'INVALID_REQUEST',
    error: expect.stringContaining('Use the built-in Azure voice list'),
  });
  expect(fetch).not.toHaveBeenCalled();
});
