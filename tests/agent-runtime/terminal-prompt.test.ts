import { describe, expect, it } from 'vitest';
import {
  COURSE_SYSTEM_PROMPT,
  LOCAL_TERMINAL_PROMPT_BLOCK,
  NO_TERMINAL_PROMPT_BLOCK,
  SANDBOX_PROMPT_BLOCK,
} from '@/lib/server/agent-runtime/course-tools';
import { buildWorkPrompt } from '@/lib/server/agent-runtime/runner-contract';

describe('runtime environment prompt block', () => {
  it('does not deny a terminal in the base identity', () => {
    expect(COURSE_SYSTEM_PROMPT).not.toContain('no terminal or shell');
    expect(COURSE_SYSTEM_PROMPT).toContain('Use only the tools and runtimes actually present');
  });

  it('includes the local_terminal policy when code execution is registered', () => {
    const prompt = buildWorkPrompt({ terminal: LOCAL_TERMINAL_PROMPT_BLOCK }, false);
    expect(prompt).toContain('## Code execution');
    expect(prompt).toContain('local_terminal');
    expect(prompt).not.toContain('has no terminal or shell');
    const doc = buildWorkPrompt({ terminal: LOCAL_TERMINAL_PROMPT_BLOCK }, true);
    expect(doc).toContain('local_terminal');
  });

  it('uses the sandbox policy instead when a project sandbox is attached', () => {
    const prompt = buildWorkPrompt({ sandbox: SANDBOX_PROMPT_BLOCK }, false);
    expect(prompt).toContain('project sandbox');
    expect(prompt).not.toContain('local_terminal');
  });

  it('states the no-shell limit only when neither runtime is available', () => {
    const prompt = buildWorkPrompt({ noTerminal: NO_TERMINAL_PROMPT_BLOCK }, false);
    expect(prompt).toContain('has no terminal or shell');
    const doc = buildWorkPrompt({ noTerminal: NO_TERMINAL_PROMPT_BLOCK }, true);
    expect(doc).toContain('has no terminal or shell');
  });
});
