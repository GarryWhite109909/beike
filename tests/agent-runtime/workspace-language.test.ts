import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { buildWorkspaceLanguageTools } from '@/lib/server/agent-runtime/workspace-language';

let root: string | undefined;

afterEach(() => {
  if (root) rmSync(root, { recursive: true, force: true });
  root = undefined;
});

function executeTool(name: string, params: unknown) {
  const tool = buildWorkspaceLanguageTools(root! as string).find(
    (candidate) => candidate.name === name,
  );
  if (!tool) throw new Error(`Missing tool ${name}`);
  return (tool as unknown as { execute: (id: string, input: unknown) => Promise<unknown> }).execute(
    'test',
    params,
  );
}

function resultItems(result: unknown): Array<Record<string, unknown>> {
  const text = (result as { content: Array<{ text: string }> }).content[0]?.text;
  return JSON.parse(text ?? '[]') as Array<Record<string, unknown>>;
}

describe('workspace language tools', () => {
  it('finds definitions and references across workspace files', async () => {
    root = mkdtempSync(join(tmpdir(), 'zhixu-language-'));
    writeFileSync(
      join(root, 'definitions.ts'),
      'export function greet(name: string) { return name; }\n',
    );
    writeFileSync(
      join(root, 'consumer.ts'),
      "import { greet } from './definitions';\nexport const result = greet('world');\n",
    );

    const symbols = resultItems(await executeTool('code_symbols', { query: 'greet' }));
    expect(symbols.some((item) => item.path === 'definitions.ts')).toBe(true);

    const definitions = resultItems(
      await executeTool('code_definition', { path: 'consumer.ts', line: 2, column: 23 }),
    );
    expect(definitions).toEqual(
      expect.arrayContaining([expect.objectContaining({ path: 'definitions.ts' })]),
    );

    const references = resultItems(
      await executeTool('code_references', { path: 'definitions.ts', line: 1, column: 17 }),
    );
    expect(references).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ path: 'definitions.ts' }),
        expect.objectContaining({ path: 'consumer.ts' }),
      ]),
    );
  });

  it('reports TypeScript diagnostics with positions and severity', async () => {
    root = mkdtempSync(join(tmpdir(), 'zhixu-language-'));
    writeFileSync(join(root, 'bad.ts'), 'const n: number = "oops";\nexport { n };\n');
    const result = (await executeTool('code_diagnostics', { path: 'bad.ts' })) as {
      content: Array<{ text: string }>;
    };
    const parsed = JSON.parse(result.content[0]!.text) as {
      total: number;
      diagnostics: Array<Record<string, unknown>>;
    };
    expect(parsed.total).toBeGreaterThan(0);
    const diagnostic = parsed.diagnostics.find((item) => item.code === 2322);
    expect(diagnostic).toMatchObject({ severity: 'error', start: { line: 1 } });
    expect(String(diagnostic?.message)).toContain('not assignable');
  });

  it('previews and applies a cross-file symbol rename', async () => {
    root = mkdtempSync(join(tmpdir(), 'zhixu-language-'));
    writeFileSync(
      join(root, 'definitions.ts'),
      'export function greet(name: string) { return name; }\n',
    );
    writeFileSync(
      join(root, 'consumer.ts'),
      "import { greet } from './definitions';\nexport const result = greet('world');\n",
    );
    const preview = JSON.parse(
      (
        (await executeTool('code_rename', {
          path: 'definitions.ts',
          line: 1,
          column: 17,
          newName: 'welcome',
        })) as { content: Array<{ text: string }> }
      ).content[0]!.text,
    ) as { applied: boolean; totalFiles: number; totalEdits: number };
    expect(preview).toMatchObject({ applied: false, totalFiles: 2 });
    expect(preview.totalEdits).toBeGreaterThanOrEqual(3);
    expect(readFileSync(join(root, 'definitions.ts'), 'utf8')).toContain('greet');

    const applied = JSON.parse(
      (
        (await executeTool('code_rename', {
          path: 'definitions.ts',
          line: 1,
          column: 17,
          newName: 'welcome',
          apply: true,
        })) as { content: Array<{ text: string }> }
      ).content[0]!.text,
    ) as { applied: boolean; changedFiles: string[] };
    expect(applied.applied).toBe(true);
    expect(applied.changedFiles.sort()).toEqual(['consumer.ts', 'definitions.ts']);
    const definition = readFileSync(join(root, 'definitions.ts'), 'utf8');
    const consumer = readFileSync(join(root, 'consumer.ts'), 'utf8');
    expect(definition).toContain('function welcome');
    expect(definition).not.toContain('greet');
    expect(consumer).toContain("import { welcome } from './definitions'");
    expect(consumer).toContain("welcome('world')");
  });

  it('lists a TypeScript quick fix and applies it', async () => {
    root = mkdtempSync(join(tmpdir(), 'zhixu-language-'));
    writeFileSync(join(root, 'lib.ts'), 'export function greet(name: string) { return name; }\n');
    writeFileSync(join(root, 'main.ts'), "export const result = greet('world');\n");
    const actions = JSON.parse(
      (
        (await executeTool('code_actions', {
          path: 'main.ts',
          line: 1,
          column: 23,
        })) as { content: Array<{ text: string }> }
      ).content[0]!.text,
    ) as {
      actions: Array<{ index: number; description: string }>;
    };
    expect(actions.actions.length).toBeGreaterThan(0);
    const importFix = actions.actions.find((action) => /import/i.test(action.description));
    expect(importFix).toBeDefined();
    const applied = JSON.parse(
      (
        (await executeTool('code_apply_fix', {
          path: 'main.ts',
          line: 1,
          column: 23,
          fixIndex: importFix!.index,
        })) as { content: Array<{ text: string }> }
      ).content[0]!.text,
    ) as { applied: boolean; changedFiles: string[] };
    expect(applied.applied).toBe(true);
    expect(applied.changedFiles).toContain('main.ts');
    const fixed = readFileSync(join(root, 'main.ts'), 'utf8');
    expect(fixed).toMatch(/import \{ greet \} from ['"]\.\/lib['"]/);
    expect(fixed).toContain("greet('world')");
  });
});
