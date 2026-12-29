import { it, expect, afterEach } from 'vitest';
import {
  resetPreviewPanel,
  openDeliverablePreview,
  showPreviewPanel,
  removePreviewTab,
  closeDeliverablePreview,
  maximizePreview,
  getDeliverablePreviewSnapshot as snapshot,
} from '@/lib/workbench/deliverable-preview';
afterEach(resetPreviewPanel);
it('keeps tabs on collapse and switches to the nearest tab on close', () => {
  const a = { sessionId: 's', key: 'a' },
    b = { sessionId: 's', key: 'b' };
  openDeliverablePreview(a);
  openDeliverablePreview(b);
  openDeliverablePreview(a);
  expect(snapshot()?.tabs).toEqual([a, b]);
  maximizePreview();
  expect(snapshot()?.expanded).toBe(true);
  closeDeliverablePreview();
  expect(snapshot()).toMatchObject({ visible: false, expanded: false, active: 'a' });
  showPreviewPanel('s');
  expect(snapshot()?.active).toBe('a');
  removePreviewTab('a');
  expect(snapshot()?.active).toBe('b');
  removePreviewTab('b');
  expect(snapshot()).toMatchObject({ tabs: [], active: '', visible: true });
});
it('separates conversations even with identical keys', () => {
  openDeliverablePreview({ sessionId: 'one', key: 'a' });
  showPreviewPanel('two');
  expect(snapshot()?.tabs).toEqual([]);
});
