import { describe, expect, it } from 'vitest';
import { DEFAULT_BRAND } from '@/lib/brand/brand-config';

describe('DEFAULT_BRAND (single-brand build)', () => {
  it('uses the deployment product identity for full chrome', () => {
    expect(DEFAULT_BRAND.productName).toBe('知序教研');
    expect(DEFAULT_BRAND.shortName).toBe('知序');
    expect(DEFAULT_BRAND.markSrc).toBe('/zhixu-mark.svg');
    expect(DEFAULT_BRAND.themeColor).toBe('#1479A8');
  });

  it('marks its horizontal logo as already containing the wordmark', () => {
    expect(DEFAULT_BRAND.logoHasWordmark).toBe(true);
    expect(DEFAULT_BRAND.logoSrc).toBe('/zhixu-horizontal.svg');
  });
});
