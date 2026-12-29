/*! Adapted from MiniMax Code compose-system-prompt.ts (composePromptParts and mergeSection).
MIT License

Copyright (c) 2026 MiniMax Code

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
*/
export interface SystemPromptSection {
  kind: string;
  startOffset: number;
  endOffset: number;
}
interface PromptPart {
  text?: string;
  section: string;
}
export interface SectionedSystemPrompt {
  text: string;
  sections: readonly SystemPromptSection[];
}
// Preserve Zhixu's existing separators so provider prompt caches remain stable.
export function composePromptParts(parts: readonly PromptPart[]): SectionedSystemPrompt {
  return parts
    .filter((part): part is Required<PromptPart> => Boolean(part.text))
    .reduce<SectionedSystemPrompt>(
      (composed, part) => {
        const separator = composed.text ? '\n\n' : '';
        const startOffset = composed.text.length + separator.length;
        const text = `${composed.text}${separator}${part.text}`;
        const section = { kind: part.section, startOffset, endOffset: text.length };
        return { text, sections: mergeSection(composed.sections, section) };
      },
      { text: '', sections: [] },
    );
}

function mergeSection(
  sections: readonly SystemPromptSection[],
  next: SystemPromptSection,
): readonly SystemPromptSection[] {
  const last = sections.at(-1);
  if (last?.kind !== next.kind) return [...sections, next];
  return [...sections.slice(0, -1), { ...last, endOffset: next.endOffset }];
}
