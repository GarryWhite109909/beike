import { createHash } from 'node:crypto';
import { normalizeChecks } from './work-file-checks';
import type { WorkFile } from './work-file-history';

type FilePart = { name: string; content: string };
export type Snapshot = { goal: string; next: string; keys: string[]; checks?: WorkFile['checks'] };
export type ProjectInput = Omit<WorkFile, 'content'> & {
  project?: string;
  parts?: string[];
  content?: unknown;
};

export function freezeProject(files: Map<string, FilePart>, input: Partial<Snapshot>) {
  const { goal, next, keys } = input;
  if (
    typeof goal !== 'string' ||
    !goal.trim() ||
    goal.length > 600 ||
    typeof next !== 'string' ||
    !next.trim() ||
    next.length > 600 ||
    !Array.isArray(keys) ||
    !keys.length ||
    keys.length > 64
  )
    throw Error('Checkpoint requires goal, next and 1 to 64 saved keys.');
  const names = new Set<string>();
  for (const k of keys) {
    const file = files.get(k);
    if (!file) throw Error('Missing workspace version. List saved parts first.');
    const name = file.name.normalize('NFC').trim().toLowerCase();
    if (names.has(name)) throw Error('Choose one version per filename for this checkpoint.');
    names.add(name);
  }
  const checks = input.checks === undefined ? undefined : normalizeChecks(input.checks);
  const snapshot = { goal, next, keys: [...keys], ...(checks && { checks }) };
  // Keep existing checkpoint IDs valid. Canonicalize steps for event stores that reorder fields.
  const key = createHash('sha256')
    .update(
      JSON.stringify(
        checks ? ['project-v2', goal, next, keys, checks] : ['project-v1', goal, next, keys],
      ),
    )
    .digest('hex');
  return { key, snapshot };
}

// Build only from pinned, session-local files. No disk, network, eval or server-side execution.
export function buildWebProject(
  files: Map<string, FilePart>,
  snapshot: Snapshot,
  input: ProjectInput,
): WorkFile {
  const { parts, content, project, ...meta } = input;
  if (!project || parts !== undefined || content !== undefined || !meta.filename?.endsWith('.html'))
    throw Error('Use project alone with an .html output filename.');
  let html = '',
    styles = '',
    scripts = '',
    length = 0;
  for (const key of snapshot.keys) {
    const part = files.get(key);
    if (!part) throw Error('Missing project source.');
    const { name, content: text } = part;
    length += text.length;
    if (length > 500000) throw Error('Combined source exceeds 500000 characters.');
    if (/\.html$/i.test(name)) {
      if (html) throw Error('Only one HTML entry is supported.');
      html = text;
    } else if (/\.css$/i.test(name)) {
      if (/<\/style\b/i.test(text)) throw Error('Remove closing style tags from ' + name);
      styles += '<style>\n' + text + '\n</style>\n';
    } else if (/\.js$/i.test(name)) {
      if (/<\/script\b/i.test(text)) throw Error('Escape literal script end tags in ' + name);
      scripts += '<script>\n' + text + '\n</script>\n';
    } else
      throw Error(
        'Web projects accept one .html, .css and classic .js files only. Use parts for other formats.',
      );
  }
  if (!/<\/head\s*>/i.test(html) || !/<\/body\s*>\s*<\/html\s*>\s*$/i.test(html))
    throw Error('Supply a complete HTML entry including closing head, body and html tags.');
  const result = html
    .replace(/<\/head\s*>/i, (tag) => styles + tag)
    .replace(/<\/body\s*>\s*<\/html\s*>\s*$/i, (tag) => scripts + tag);
  if (result.length > 500000) throw Error('Combined source exceeds 500000 characters.');
  if (snapshot.checks) {
    if (
      meta.checks !== undefined &&
      JSON.stringify(normalizeChecks(meta.checks)) !== JSON.stringify(snapshot.checks)
    )
      throw Error(
        'Checks are pinned. Omit checks or create a new checkpoint for a different test plan.',
      );
    meta.checks = snapshot.checks;
  }
  return { ...meta, content: result };
}
