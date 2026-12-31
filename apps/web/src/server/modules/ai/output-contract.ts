// Server-only module. The single output contract shared by every CareFlow agent.
//
// runAI() parses the provider reply with `AiOutputSchema` (JSON.parse + Zod) and
// falls back on anything else, so a system prompt that only asks for prose makes
// the agent permanently fall back. Every agent must append this contract so free
// models know to answer with the exact structured shape.
export const AI_OUTPUT_CONTRACT = [
  'Respond with ONE JSON object and nothing else — no markdown, no tables, no code fences, no commentary before or after.',
  'The JSON object must match exactly:',
  '{"summary": string (1-700 characters, a short plain-language answer),',
  '"suggestions": array of 0-5 items, each {"text": string (1-400 characters), "evidenceIds": array of 1-5 strings}}',
  'Every evidenceId must be copied exactly from the evidence IDs supplied to you; never invent one.',
  'If the supplied facts cannot answer the request, respond with exactly {"summary":"No matching records.","suggestions":[]}.',
].join(' ');
