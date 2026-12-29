import { createHash } from 'node:crypto';
import { Type, type Static } from 'typebox';
import { diffLines } from 'diff';

// Inspired by Oh My Pi's snapshot-bound positions. A hit includes its exact
// literal and UTF-16 offset so compact JSON and repeated cells work too.
export const Edits = Type.Array(
  Type.Object({
    before: Type.String({ minLength: 1, maxLength: 500000 }),
    after: Type.String({ maxLength: 500000 }),
    anchor: Type.Optional(
      Type.String({
        pattern: '^[0-9]{1,6}@[0-9a-f]{16}$',
        description:
          'For repeated text, search for the exact before string and copy the desired match anchor from this version. Never guess.',
      }),
    ),
  }),
  {
    minItems: 1,
    maxItems: 32,
    description:
      'Exact non-overlapping replacements in the same source snapshot. Each before must be unique unless anchored. Empty after deletes.',
  },
);
export type EditsInput = Static<typeof Edits>;

function anchor(key: string, start: number, literal: string) {
  return (
    start +
    '@' +
    createHash('sha256')
      .update(JSON.stringify(['hit-v1', key, start, literal]))
      .digest('hex')
      .slice(0, 16)
  );
}
export function inspectSource(content: string, key: string, offset = 0, search?: string) {
  if (!Number.isSafeInteger(offset) || offset < 0) throw Error('Invalid offset.');
  if (search !== undefined && (typeof search !== 'string' || !search.length || search.length > 300))
    throw Error('Search for 1 to 300 characters.');
  const found = search ? content.indexOf(search, offset) : offset;
  if (found < 0) return { key, found: false as const };
  const start = search ? Math.max(0, found - 1200) : offset;
  const source = content.slice(start, start + 8000);
  if (!search)
    return {
      key,
      found,
      start,
      source,
      length: content.length,
      nextOffset: start + source.length < content.length ? start + source.length : undefined,
    };
  const matches = [];
  let cursor = 0,
    line = 1,
    last = -1,
    hit = found;
  while (hit >= 0 && matches.length < 12 && hit + search.length <= start + source.length) {
    for (; cursor < hit; cursor++)
      if (content.charCodeAt(cursor) === 10) {
        line++;
        last = cursor;
      }
    matches.push({
      anchor: anchor(key, hit, search),
      line,
      column: hit - last,
      left: content.slice(Math.max(0, hit - 32), hit),
      right: content.slice(hit + search.length, hit + search.length + 32),
    });
    hit = content.indexOf(search, hit + 1);
  }
  return {
    key,
    found,
    start,
    source,
    length: content.length,
    matches,
    nextOffset: hit < 0 ? undefined : hit,
  };
}

export function editSource(original: string, key: string, edits: EditsInput, limit: number) {
  if (!Array.isArray(edits) || !edits.length || edits.length > 32)
    throw Error('Supply 1 to 32 replacements.');
  const matches = edits
    .map((edit, i) => {
      if (
        !edit ||
        typeof edit.before !== 'string' ||
        !edit.before ||
        edit.before.length > limit ||
        typeof edit.after !== 'string' ||
        edit.after.length > limit
      )
        throw Error('Invalid replacement ' + (i + 1));
      const { before, after, anchor: tag } = edit;
      let start: number;
      if (tag !== undefined) {
        start = typeof tag === 'string' ? Number(tag.split('@')[0]) : NaN;
        if (
          !Number.isSafeInteger(start) ||
          start < 0 ||
          tag !== anchor(key, start, before) ||
          !original.startsWith(before, start)
        )
          throw Error(
            'Replacement ' +
              (i + 1) +
              ' has a stale or mismatched anchor. Search this version for the exact before text again.',
          );
      } else {
        start = original.indexOf(before);
        if (start < 0 || original.indexOf(before, start + 1) >= 0)
          throw Error(
            'Replacement ' +
              (i + 1) +
              (start < 0 ? ' was not found.' : ' is ambiguous.') +
              ' Search the base version and copy a match anchor, or include unique context.',
          );
      }
      return { start, end: start + before.length, after };
    })
    .sort((a, b) => a.start - b.start);
  let offset = 0,
    content = '';
  for (const { start, end, after } of matches) {
    if (start < offset) throw Error('Replacements overlap. Use one replacement for that passage.');
    content += original.slice(offset, start) + after;
    if (content.length > limit) throw Error('Revised file exceeds ' + limit + ' characters.');
    offset = end;
  }
  content += original.slice(offset);
  if (content.length > limit) throw Error('Revised file exceeds ' + limit + ' characters.');
  if (content === original) throw Error('No changes. Reuse the original version.');
  return content;
}

// Compare endpoints directly. Avoid replaying a list of edits as a net diff.
// Bound both computation and the excerpt sent to the model.
export function compareSource(before: string, after: string) {
  if (before === after)
    return { identical: true, added: 0, removed: 0, changes: [], truncated: false };
  const stats = { identical: false, beforeLength: before.length, afterLength: after.length };
  const diff = diffLines(before, after, { timeout: 100, maxEditLength: 1024 });
  if (!diff)
    return {
      ...stats,
      truncated: true,
      reason: 'Diff budget exceeded. Inspect source ranges separately.',
    };
  let oldLine = 1,
    newLine = 1,
    added = 0,
    removed = 0,
    truncated = false;
  const changes = [];
  for (const block of diff) {
    if (block.added || block.removed) {
      if (block.added) added += block.count;
      else removed += block.count;
      if (changes.length < 12)
        changes.push({
          side: block.added ? 'after' : 'before',
          line: block.added ? newLine : oldLine,
          lines: block.count,
          text: block.value.slice(0, 320),
        });
      else truncated = true;
      if (block.value.length > 320) truncated = true;
    }
    if (!block.added) oldLine += block.count;
    if (!block.removed) newLine += block.count;
  }
  return { ...stats, added, removed, changes, truncated };
}
