import { z } from 'zod';

export const choices = ['A', 'B', 'C'] as const;
const text = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .refine((value) => !value.includes('\0'));
export const checkSchema = z
  .object({
    question: text(600),
    options: z
      .array(text(250))
      .length(3)
      .refine((values) => new Set(values).size === 3),
    answer: z.enum(choices),
    analysis: text(800),
  })
  .strict();

export type TeachingCheck = z.infer<typeof checkSchema>;
export interface AdaptPreview {
  revision: string;
  name: string;
  pages: { id: string; title: string; excerpt: string }[];
}

const target = { revision: text(64), sceneId: text(512) };
export const adaptRequest = z.discriminatedUnion('action', [
  z.object({ ...target, action: z.literal('suggest'), note: text(1000) }).strict(),
  z
    .object({ ...target, action: z.literal('create'), name: text(120), check: checkSchema })
    .strict(),
]);
