import { describe, expect, it } from 'vitest';
import {
  isWorkspacePathIgnored,
  parseGitignore,
  type WorkspaceIgnoreLayer,
} from '@/lib/server/agent-runtime/workspace-ignore';

function layer(base: string, content: string): WorkspaceIgnoreLayer {
  return { base, rules: parseGitignore(content) };
}

describe('workspace .gitignore matcher', () => {
  it('handles basename patterns, negations, directory rules and anchored paths', () => {
    const root = layer(
      '',
      ['*.log', '!important.log', 'tmp/', '/root-only.txt', '**/cache/', 'build/**'].join('\n'),
    );
    const layers = [root];
    expect(isWorkspacePathIgnored(layers, 'debug.log', false)).toBe(true);
    expect(isWorkspacePathIgnored(layers, 'src/nested/app.log', false)).toBe(true);
    expect(isWorkspacePathIgnored(layers, 'important.log', false)).toBe(false);
    expect(isWorkspacePathIgnored(layers, 'src/important.log', false)).toBe(false);
    expect(isWorkspacePathIgnored(layers, 'tmp', true)).toBe(true);
    expect(isWorkspacePathIgnored(layers, 'nested/tmp', true)).toBe(true);
    expect(isWorkspacePathIgnored(layers, 'tmp', false)).toBe(false);
    expect(isWorkspacePathIgnored(layers, 'root-only.txt', false)).toBe(true);
    expect(isWorkspacePathIgnored(layers, 'sub/root-only.txt', false)).toBe(false);
    expect(isWorkspacePathIgnored(layers, 'cache', true)).toBe(true);
    expect(isWorkspacePathIgnored(layers, 'src/cache', true)).toBe(true);
    expect(isWorkspacePathIgnored(layers, 'build/out/app.js', false)).toBe(true);
    expect(isWorkspacePathIgnored(layers, 'src/build/app.js', false)).toBe(false);
  });

  it('applies nested layers only below their own directory and in order', () => {
    const layers = [
      layer('', '*.generated.ts\nlogs/'),
      layer('packages/app', 'dist/\n!keep.generated.ts\nlocal.log'),
    ];
    expect(isWorkspacePathIgnored(layers, 'packages/app/src/a.generated.ts', false)).toBe(true);
    expect(isWorkspacePathIgnored(layers, 'packages/app/keep.generated.ts', false)).toBe(false);
    expect(isWorkspacePathIgnored(layers, 'keep.generated.ts', false)).toBe(true);
    expect(isWorkspacePathIgnored(layers, 'packages/app/dist', true)).toBe(true);
    expect(isWorkspacePathIgnored(layers, 'packages/other/dist', true)).toBe(false);
    expect(isWorkspacePathIgnored(layers, 'packages/app/local.log', false)).toBe(true);
    expect(isWorkspacePathIgnored(layers, 'packages/app/logs', true)).toBe(true);
    expect(isWorkspacePathIgnored(layers, 'logs', true)).toBe(true);
  });

  it('ignores comments, blank lines and invalid-looking literals without throwing', () => {
    const rules = parseGitignore(
      ['# comment', '', '  ', '\\#literal', 'a?c', '[ab].txt', '['].join('\n'),
    );
    const layers: WorkspaceIgnoreLayer[] = [{ base: '', rules }];
    expect(isWorkspacePathIgnored(layers, '#literal', false)).toBe(true);
    expect(isWorkspacePathIgnored(layers, 'abc', false)).toBe(true);
    expect(isWorkspacePathIgnored(layers, 'abbc', false)).toBe(false);
    expect(isWorkspacePathIgnored(layers, 'a.txt', false)).toBe(true);
    expect(isWorkspacePathIgnored(layers, 'b.txt', false)).toBe(true);
    expect(isWorkspacePathIgnored(layers, 'c.txt', false)).toBe(false);
  });
});
