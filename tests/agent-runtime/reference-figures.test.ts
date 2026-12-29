import sharp from 'sharp';
import { fetch } from 'undici';
import { afterEach, it, expect, vi } from 'vitest';
import { referenceFigures } from '@/lib/server/agent-runtime/reference-figures';

vi.mock('undici', async (importOriginal) => ({
  ...(await importOriginal<typeof import('undici')>()),
  fetch: vi.fn(),
}));
afterEach(() => {
  vi.resetAllMocks();
});
const article = {
  finalUrl: 'https://example.com/book/page',
  markdown:
    '![侧面](../side.png) ![重复](/side.png) ![附件](https://images.example.com/x.jpg) ![无效](data:image/png,a) ![正面](/front.webp)',
};
it('returns text evidence only without vision or after refusal by the session URL gate', async () => {
  const gate = vi.fn(async () => false);
  const result = await referenceFigures(article, false, gate);
  expect(result.images).toEqual([]);
  expect(result.figures.map((x) => x.alt)).toEqual(['侧面', '附件', '正面']);
  expect(gate).not.toHaveBeenCalled();
  await referenceFigures(article, true, gate);
  expect(gate).toHaveBeenCalledTimes(2);
  expect(fetch).not.toHaveBeenCalled();
});
it('keeps captions in order and attaches only decoded, same-origin pictures', async () => {
  const buffer = await sharp({
    create: { width: 1300, height: 700, channels: 3, background: 'grey' },
  })
    .png()
    .toBuffer();
  vi.mocked(fetch)
    .mockResolvedValueOnce(
      new Response('invalid', { headers: { 'content-type': 'image/png' } }) as never,
    )
    .mockResolvedValueOnce(
      new Response(new Uint8Array(buffer), { headers: { 'content-type': 'image/png' } }) as never,
    );
  const result = await referenceFigures(article, true, async () => true);
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(fetch).toHaveBeenCalledWith(
    new URL('https://example.com/front.webp'),
    expect.objectContaining({ redirect: 'error', dispatcher: expect.anything() }),
  );
  expect(result.figures.map((x) => x.image)).toEqual([undefined, undefined, 1]);
  expect(result.images).toHaveLength(1);
  expect(await sharp(Buffer.from(result.images[0]!.data, 'base64')).metadata()).toMatchObject({
    format: 'jpeg',
    width: 960,
  });
});
