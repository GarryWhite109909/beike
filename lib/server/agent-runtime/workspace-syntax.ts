import { parse } from 'acorn';
import { Parser } from 'htmlparser2';

// Parse source only. Keep diagnostics small and avoid echoing arbitrary source text.
function jsIssue(code: string, module: boolean, commonJs = false, html?: string, start = 0): string {
  try {
    parse(code, { ecmaVersion: 'latest', sourceType: module ? 'module' : 'script', allowReturnOutsideFunction: commonJs });
    return '';
  } catch (error) {
    if (!(error instanceof SyntaxError)) return '';
    const loc = (error as SyntaxError & { loc?: { line: number; column: number } }).loc;
    if (!loc) return '';
    const prefix = html?.slice(0, start).split(/\r\n?|\n/);
    const line = (prefix?.length ?? 1) + loc.line - 1;
    const column = loc.column + 1 + (loc.line === 1 ? prefix?.at(-1)?.length ?? 0 : 0);
    const kind = error.message.startsWith('Unexpected token') ? 'Unexpected token' : 'Invalid JavaScript';
    return kind + ' at line ' + line + ', column ' + column + '.';
  }
}

/** The first inline JS syntax error, with coordinates in the original HTML. */
export function inlineScriptIssue(html: string): string {
  if (html.length > 1_000_000) return '';
  let start = -1;
  let module = false;
  let issue = '';
  const parser = new Parser({
    onopentag(tag, attrs) {
      if (tag !== 'script' || issue || attrs.src !== undefined) return;
      const type = (attrs.type ?? '').trim().toLowerCase();
      if (type && !['module', 'text/javascript', 'application/javascript'].includes(type)) return;
      module = type === 'module';
      start = parser.endIndex + 1;
    },
    onclosetag(tag, implied) {
      if (tag !== 'script' || start < 0) return;
      if (!implied) {
        const body = html.slice(start, parser.startIndex);
        issue = jsIssue(body, module, false, html, start);
      }
      start = -1;
    },
  });
  parser.end(html);
  return issue;
}

// This runs after a successful write. A check failure must never retry a mutation.
export function syntaxFeedback(path: string, source: string): string {
  if (source.length > 1_000_000) return '';
  let issue = '';
  try {
    const ext = path.toLowerCase().split('.').pop();
    if (ext === 'html' || ext === 'htm') issue = inlineScriptIssue(source);
    else if (ext === 'mjs') issue = jsIssue(source, true);
    else if (ext === 'cjs') issue = jsIssue(source, false, true);
    else if (ext === 'js') {
      issue = jsIssue(source, true);
      if (issue) issue = jsIssue(source, false, true);
    } else if (ext === 'json' && !/(?:^|[\\/])(?:tsconfig|jsconfig)(?:\..*)?\.json$/i.test(path)) {
      try {
        JSON.parse(source.replace(/^\uFEFF/, ''));
      } catch (error) {
        const position = error instanceof SyntaxError && error.message.match(/line \d+ column \d+/);
        issue = 'Invalid JSON' + (position ? ' at ' + position[0] : '') + '.';
      }
    }
  } catch {
    return '';
  }
  return issue ? '\nSyntax check of saved content: ' + issue + ' Check this location before delivery.' : '';
}
