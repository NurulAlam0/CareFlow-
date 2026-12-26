# Copy into your coding agent (Antigravity, Cursor, Codex, Claude Code)

You are extending my EXISTING Next.js App Router + TypeScript project (or React/Express/MERN if that is the actual architecture). Read the team's spec and AGENTS.md. The original features, roles, routes, layouts, DB schema and critical invariant must continue working. Deadline December 27, 2026. No rewrite.

Phase 0 (inspect only): Show the actual repo paths for UI, auth, role/ownership checks, domain services, database, tests, package scripts and deployment. Identify current risks and the core project gaps. Propose the smallest additive architecture and file list; do not change code yet. Tell me which verified core agent can be done first in 2–3 focused hours.

Phase 1 (implement first core agent): Reuse current auth and DB functions. Create a server-only gateway using the supplied reference, and a domain-specific scoped read tool that returns only synthetic or approved non-sensitive facts and stable evidence IDs. Use a fixed task contract, a short grounded prompt and strict runtime validation (Zod if already installed, otherwise the provided validator). Return structured results and source evidence, with mode (live/fallback), provider/model if live and timestamp. Add an agent affordance on the EXISTING role dashboard, loading/empty/error/fallback states and accessible result cards. Add persistent server-side user + global quotas using the existing datastore, timeout and safe audit metadata. Do not use a new route structure blindly.

Phase 2: Add the second core agent only if the first and the original workflow pass. Automate read-only collection, matching, drafts and display; never need a separate reviewer for read-only results. Existing action routes handle any requested write, permission, validation, idempotency and concurrency; avoid new confirmation steps beyond existing UX. No autonomous irreversible/external actions.

Phase 3: Run existing lint/typecheck/build/tests plus proposed negative cases. Simulate provider failure, unknown references, role violation and quota exhaustion. Test original core scenarios and feature-off mode. Fix only relevant failures. Provide actual commands/results, list changed files and known limitations. Update README, demo accounts for all roles, architecture and database diagrams, and one 60–90 second demo storyline. Never insert fake API responses into live mode.

Phase 4 (only if time): implement exactly one stretch task from the team's spec. If it threatens the original final submission, skip. Stop when these tasks are complete. Never commit secrets or raw personal records.

After each phase, give me a concise changed-file diff summary and what to verify. If a missing auth/service makes safe integration impossible, ask for the correct file or stop on that change; do not fabricate auth.
