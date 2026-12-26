// Server-only module. Zod schemas for structured AI output.
import { z } from 'zod';

export const EvidenceSchema = z.object({
  id: z.string().min(1).max(80),
  text: z.string().min(1).max(2000),
});
export type Evidence = z.infer<typeof EvidenceSchema>;

export const AiOutputSchema = z.object({
  summary: z.string().min(1).max(700),
  suggestions: z
    .array(
      z.object({
        text: z.string().min(1).max(400),
        evidenceIds: z.array(z.string().min(1).max(80)).min(1).max(5),
      }),
    )
    .max(5),
});
export type AiOutput = z.infer<typeof AiOutputSchema>;
