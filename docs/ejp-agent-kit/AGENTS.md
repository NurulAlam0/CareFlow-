# Project extension rules

- Read repository tree, README, package.json, lockfile, existing routes, schemas, session middleware, permissions, tests and Git status before proposing edits. Respect existing AGENTS.md. Never overwrite it.
- Start on a feature branch from a clean reviewed commit. Do not reset, migrate, delete or reformat existing code. Do not alter files outside scope. No package upgrades or new framework unless essential and agreed.
- Identify current roles, object-level scopes, exact business invariant, reusable services, UI entry point and existing tests. Write a short plan listing actual paths, risks, additions and acceptance tests before coding; keep the original app intact.
- Use the current database and auth. Never trust role, userId, tenantId or arbitrary record IDs from the request. Derive actor from verified session and check role + ownership on every query/action. Deny by default.
- New AI module is server-only. Only allowlisted fixed providers, free/approved models, bounded calls, timeout, server-side limits and schema-validated output with evidence IDs. No arbitrary tools, SQL, shell, fetch URLs or autonomous action; do not leak environment values. Use synthetic/de-identified facts only for external model requests.
- AI text is untrusted. Never execute or render raw HTML. Unknown evidence IDs or malformed output -> labelled deterministic fallback. No invented facts, no clinical advice, no safety guarantees. AI never controls hard business rules.
- Automate read-only tasks, internal recommendations and draft generation. No extra human approvals for those. For consequential mutation, reuse existing explicit user action and existing transactional authorization; don't introduce new review queues. Never self-approve or bypass required existing workflow.
- Implement one agent end-to-end, run tests, inspect diff, then implement second. Stretch only if all required features pass. Do not claim tests you did not run.
- Never add real keys or personal data to Git, logs, public live demo, screenshots, video, prompts or README. Public demo must use synthetic data and low quotas. Document live vs fallback vs fixture modes truthfully.
