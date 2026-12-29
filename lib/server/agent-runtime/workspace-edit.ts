/**
 * Exact-text edit matching shared by the local desktop workspace and project
 * sandbox file tools. The read tools show lines without their line endings and
 * may hide a leading UTF-8 BOM, so a model copying text out of read output can
 * send LF-based oldText for a CRLF file. Match the file's own line-ending
 * convention before reporting a miss, while preserving the file's BOM.
 */
export type ExactEditOutcome =
  | { ok: true; text: string; occurrences: number }
  | { ok: false; reason: 'not_found' | 'ambiguous'; occurrences: number };

interface Attempt {
  source: string;
  oldText: string;
  newText: string;
  prefix: string;
}

export function applyExactEdit(
  original: string,
  oldText: string,
  newText: string,
  replaceAll: boolean,
): ExactEditOutcome {
  const bom = original.startsWith('\uFEFF') ? '\uFEFF' : '';
  const body = bom ? original.slice(1) : original;
  const base: Attempt[] = [{ source: body, oldText, newText, prefix: bom }];
  // oldText itself may carry the BOM the model saw at the start of line 1.
  if (bom) base.push({ source: original, oldText, newText, prefix: '' });
  const attempts: Attempt[] = [];
  for (const attempt of base) {
    attempts.push(attempt);
    if (attempt.source.includes('\r\n') && !attempt.oldText.includes('\r\n')) {
      attempts.push({
        ...attempt,
        oldText: attempt.oldText.replace(/\r?\n/g, '\r\n'),
        newText: attempt.newText.replace(/\r?\n/g, '\r\n'),
      });
    }
  }
  for (const attempt of attempts) {
    const occurrences = attempt.source.split(attempt.oldText).length - 1;
    if (occurrences === 0) continue;
    if (occurrences > 1 && !replaceAll) {
      return { ok: false, reason: 'ambiguous', occurrences };
    }
    const updated = replaceAll
      ? attempt.source.split(attempt.oldText).join(attempt.newText)
      : attempt.source.replace(attempt.oldText, () => attempt.newText);
    return { ok: true, text: attempt.prefix + updated, occurrences };
  }
  return { ok: false, reason: 'not_found', occurrences: 0 };
}
