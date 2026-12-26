# EJP-14 — Two-day AI Agent Integration Kit
Deadline: 27 December 2026. Checkpoint: 25 December, 10 PM (Dhaka).

## Start here
1. Finish the original checkpoint; do not replace working functionality with AI.
2. Extract this kit outside the project, copy AGENTS.md and the appropriate teams/*.md into a temporary folder in the repository (merge instructions if AGENTS.md exists). Open the actual repository in Antigravity/Cursor/Codex/Claude Code. Paste MASTER_PROMPT.md.
3. Choose one core agent first, then implement the second if core features are stable. Stretch only after tests.
4. Reference code in src/ is dependency-free TypeScript. Run the isolated mock tests from this kit with Node 22.18+ or Node 24: `node --test tests/*.test.ts`. No paid account or API needed. This is not a runnable Next.js application; adapters must be integrated with your own repository.
5. Copy the environment variables you actually use into your existing ignored .env.local (Next.js) or .env (Express). Start with OpenRouter; set only one provider to start. For live tests use synthetic data, a quota-restricted free account/key and the actual provider's current eligible model.
6. Use integration/INTEGRATION.md to wire auth, scoped read tools, persistent rate limit, cache and the existing endpoints. Copy the gateway/agent files to your project's server-only folder, preserving conventions and adjusting import paths. In Next.js add `import "server-only"` to production gateway/adapter modules (not the stand-alone test files).
7. Keep the current database, schema and routes; optional audit collection/table only if necessary. No migration to PostgreSQL during this sprint.
8. Run existing lint, typecheck, build, core e2e tests; use DEMO_QA.md to verify negative cases. Submit live URL, repo, source, database design, README, demo logins for every role and demo evidence.

## One shared agent pattern
A button or existing event → authenticated agent endpoint → scope + rate limit → predetermined read tools → validated facts → short bounded LLM call → schema + evidence checks → auto display results → optional reuse of existing action flow. No arbitrary SQL, browser, shell, send-email or write tools. One LLM call per agent run normally, at most a second permitted provider attempt for a transient 5xx/network failure; 429 does NOT trigger cross-provider retries. Report true source and mode. Cached identical results are scoped per user and data-version; fallback is deterministic and labeled. Do not cache private raw prompts.

The reference agent is a grounded, bounded agentic workflow (not a general-purpose autonomous agent). It is safe to give automatic read-only actions and suggestions, while unchanged server logic handles writes and invariants. Don't introduce a new approval step for a draft or internal report. Follow current booking/claim/assignment/approval flows; confirm only consequential operations that existing UX requires.

## Files
- AGENTS.md, MASTER_PROMPT.md — coding-agent working agreement and staged instructions
- teams/ — role-specific agent contracts and acceptance tests
- src/ — model gateway, typed evidence workflow, example deterministic FoodBridge tool
- tests/ — mock unit tests (no live service dependency)
- integration/ — Next.js/MERN wiring, UI contract, database constraints
- SOURCES.md, DEMO_QA.md — free API notes, tools, demo and final checklist

Important: This is an educational prototype guide. Never send real student records, patient data, exact addresses, driver GPS, employee incident details or identifiers to a free external AI provider. Use synthetic records for the public demo; on real deployments use approved data handling/hosting and carefully reviewed security.
