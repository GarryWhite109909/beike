/** Return complete lines when possible. A long first line must still advance. */
export function readWorkspacePage(
  lines: string[],
  offset: number,
  limit: number,
  budget: number,
  column = 1,
  hash?: (line: string) => string,
) {
  const rows: string[] = [];
  let nextOffset = offset;
  let nextColumn = 1;
  let remaining = budget;
  // Leave room for the path, paging metadata and sandbox envelope before tool truncation.
  let bytesLeft = budget > 30_000 ? 92_000 : 60_000;
  for (; nextOffset <= lines.length && rows.length < limit; nextOffset++) {
    const line = lines[nextOffset - 1]!;
    const start = rows.length ? 0 : column - 1;
    if (start > line.length || (start > 0 && /[\uDC00-\uDFFF]/.test(line.charAt(start)))) {
      throw new RangeError('Invalid column for this line. Read it again from column 1.');
    }
    const prefix = nextOffset + '|' + (hash ? hash(line) + '|' : '') + ' ';
    const room = Math.min(remaining, bytesLeft) - prefix.length;
    const value = line.slice(start, start + Math.max(0, room));
    const bytes = Buffer.byteLength(value);
    if (line.length - start > room || bytes + prefix.length > bytesLeft) {
      if (rows.length) break;
      let end = start + room;
      if (bytes + prefix.length > bytesLeft) {
        end = start;
        let available = bytesLeft - prefix.length;
        for (const char of value) {
          available -= Buffer.byteLength(char);
          if (available < 0) break;
          end += char.length;
        }
      }
      if (/[\uD800-\uDBFF]/.test(line.charAt(end - 1))) end--;
      rows.push(prefix + line.slice(start, end));
      nextColumn = end + 1;
      break;
    }
    rows.push(prefix + line.slice(start));
    remaining -= prefix.length + line.length - start + 1;
    bytesLeft -= bytes + prefix.length + 1;
  }
  const truncated = nextOffset <= lines.length;
  const cursor = truncated ? { offset: nextOffset, ...(nextColumn > 1 && { column: nextColumn }) } : undefined;
  const resume = truncated
    ? '\n[truncated; continue with offset=' + nextOffset + (nextColumn > 1 ? ', column=' + nextColumn : '') + ']'
    : '';
  return {
    body: rows.join('\n') + resume,
    details: { offset, lines: rows.length, truncated, ...(column > 1 && { column }), ...(cursor && { next: cursor }) },
  };
}
