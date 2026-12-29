/**
 * Render a Jupyter notebook (.ipynb) JSON document as compact readable text,
 * matching what the workspace fs_read tool exposes to the model. Returns
 * undefined when the text is not a recognizable notebook so callers can fall
 * back to plain text reading.
 */
interface NotebookCell {
  cell_type?: unknown;
  source?: unknown;
  outputs?: unknown;
}

function joinSource(value: unknown): string {
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) {
    return value.filter((part): part is string => typeof part === 'string').join('');
  }
  return '';
}

function pushBlock(lines: string[], heading: string, body: string): void {
  if (!body) return;
  lines.push(heading, ...body.replace(/\r\n/g, '\n').split('\n'));
}

export function formatNotebookJson(text: string): string | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (!parsed || typeof parsed !== 'object') return undefined;
  const cells = (parsed as { cells?: unknown }).cells;
  if (!Array.isArray(cells)) return undefined;
  const lines: string[] = [];
  cells.forEach((raw, index) => {
    if (!raw || typeof raw !== 'object') return;
    const cell = raw as NotebookCell;
    const kind = typeof cell.cell_type === 'string' ? cell.cell_type : 'unknown';
    lines.push(`# %% Cell ${index + 1} [${kind}]`);
    pushBlock(lines, '', joinSource(cell.source));
    const outputs = Array.isArray(cell.outputs) ? cell.outputs : [];
    for (const rawOutput of outputs) {
      if (!rawOutput || typeof rawOutput !== 'object') continue;
      const output = rawOutput as Record<string, unknown>;
      if (output.output_type === 'stream') {
        pushBlock(lines, '# --- output ---', joinSource(output.text));
      } else if (output.output_type === 'error') {
        const name = typeof output.ename === 'string' ? output.ename : 'Error';
        const value = typeof output.evalue === 'string' ? output.evalue : '';
        lines.push('# --- error ---', `${name}: ${value}`);
      } else if (output.output_type === 'execute_result' || output.output_type === 'display_data') {
        const data =
          output.data && typeof output.data === 'object'
            ? (output.data as Record<string, unknown>)
            : {};
        const plain = joinSource(data['text/plain']);
        if (plain) pushBlock(lines, '# --- output ---', plain);
        else if (data['image/png'] || data['image/jpeg'])
          lines.push('# --- image output omitted ---');
      }
    }
    lines.push('');
  });
  return lines.join('\n');
}
