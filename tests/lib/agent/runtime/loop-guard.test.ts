import { describe, expect, it, vi } from 'vitest';

import { createLoopGuard, type LoopObservation } from '@/lib/agent/runtime/loop-guard';

const ok = (text = 'ok') => ({ content: [{ type: 'text' as const, text }] });

const call = (overrides: Partial<LoopObservation> = {}): LoopObservation => ({
  toolName: 'generate_scene',
  args: { stageId: 's1', order: 3 },
  isError: false,
  result: ok(),
  ...overrides,
});

describe('loop guard', () => {
  it('observes the second identical call and speaks on the third', () => {
    const onObserve = vi.fn();
    const guard = createLoopGuard({ onObserve });
    expect(guard.observe(call())).toBeUndefined();
    expect(guard.observe(call())).toBeUndefined();
    expect(onObserve).toHaveBeenCalledTimes(1);
    const reminder = guard.observe(call());
    expect(reminder?.signal).toBe('unchanged_progress_repeat');
    expect(reminder?.toolName).toBe('generate_scene');
    expect(reminder?.occurrences).toBe(3);
  });

  it('treats key order as irrelevant', () => {
    const guard = createLoopGuard();
    guard.observe(call({ args: { a: 1, b: 2 } }));
    guard.observe(call({ args: { b: 2, a: 1 } }));
    expect(guard.observe(call({ args: { a: 1, b: 2 } }))?.signal).toBe('unchanged_progress_repeat');
  });

  it('calls a repeated action with a moving result a bare repeat', () => {
    const guard = createLoopGuard();
    guard.observe(call({ result: ok('page 3 written') }));
    guard.observe(call({ result: ok('page 3 written again') }));
    expect(guard.observe(call({ result: ok('page 3 written a third time') }))?.signal).toBe(
      'exact_action_repeat',
    );
  });

  it('treats one failure retried with different arguments as one error family', () => {
    const guard = createLoopGuard();
    const failed = (order: number, id: string) =>
      call({
        args: { stageId: 's1', order },
        isError: true,
        result: { content: [{ type: 'text', text: `patch rejected at 12:0${order}: id ${id}` }] },
      });
    // Only volatile tokens differ: the time, the row number and the id.
    guard.observe(failed(3, 'a1b2c3d4e5'));
    guard.observe(failed(4, 'f6a7b8c9d0'));
    const reminder = guard.observe(failed(5, 'c1d2e3f4a5'));
    expect(reminder?.signal).toBe('same_error_family');
  });

  it('keeps two different failures apart', () => {
    const guard = createLoopGuard();
    const timeout = call({ isError: true, result: { content: [{ type: 'text', text: 'timeout' }] } });
    const invalid = call({
      isError: true,
      result: { content: [{ type: 'text', text: 'invalid json' }] },
    });
    guard.observe(timeout);
    guard.observe(invalid);
    guard.observe(timeout);
    expect(guard.observe(invalid)).toBeUndefined();
  });

  it('reminds once per run, then stays silent', () => {
    const guard = createLoopGuard();
    const seen = [1, 2, 3, 4, 5].map(() => guard.observe(call()));
    expect(seen.filter(Boolean)).toHaveLength(1);
    expect(seen[2]).toBeDefined();
    expect(guard.reminded).toBe(true);
  });

  it('re-arms at a run boundary', () => {
    const guard = createLoopGuard();
    for (let i = 0; i < 3; i += 1) guard.observe(call());
    expect(guard.reminded).toBe(true);
    guard.reset();
    expect(guard.reminded).toBe(false);
    guard.observe(call());
    guard.observe(call());
    expect(guard.observe(call())).toBeDefined();
  });

  it('never fires for a polling tool', () => {
    const guard = createLoopGuard();
    for (let i = 0; i < 6; i += 1) {
      expect(guard.observe(call({ toolName: 'wait_for_materials' }))).toBeUndefined();
    }
  });

  it('keeps a huge argument out of the fingerprint and still tells values apart', () => {
    const guard = createLoopGuard();
    const huge = (tail: string) => 'x'.repeat(200_000) + tail;
    guard.observe(call({ args: { html: huge('a') } }));
    guard.observe(call({ args: { html: huge('b') } }));
    expect(guard.observe(call({ args: { html: huge('c') } }))).toBeUndefined();
    const other = createLoopGuard();
    other.observe(call({ args: { html: huge('a') } }));
    other.observe(call({ args: { html: huge('a') } }));
    expect(other.observe(call({ args: { html: huge('a') } }))).toBeDefined();
  });

  it('survives a cyclic argument', () => {
    const guard = createLoopGuard();
    const cyclic: Record<string, unknown> = { order: 1 };
    cyclic.self = cyclic;
    guard.observe(call({ args: cyclic }));
    guard.observe(call({ args: cyclic }));
    expect(guard.observe(call({ args: cyclic }))).toBeDefined();
  });

  it('says the note is neither the user nor something to save', () => {
    const guard = createLoopGuard();
    let reminder;
    for (let i = 0; i < 3; i += 1) reminder = guard.observe(call());
    expect(reminder?.text).toContain('not from the user');
    expect(reminder?.text).toContain('not something to save');
    expect(reminder?.text).toContain('`generate_scene`');
  });
});