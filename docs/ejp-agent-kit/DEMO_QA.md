# Two-day delivery and QA

25 Dec by 10 PM: finish checkpoint; lead posts GitHub link, screenshot, completed work & blockers.
26 Dec: finish original second-half features first; two people integrate one shared gateway and adapters; split core agents among other teammates. One core agent working end-to-end before attempting second. Integrate with existing UI and role access.
27 Dec: earliest hours core tests and role checks; then automated mock tests, live synthetic smoke tests (quota permitting), deployment and README. No deadline time was stated; finish early. Post final links and roles/logins in submission channel/form designated by mentor.

All teams verify: core workflow with AI disabled; unauthorized actor; tampered record ID; no data; output JSON invalid; unknown evidence ID; network/429 fallback; double clicks; quota; no secret in git/browser/network; sensitive data absent; status-changing action still uses original guard. Confirm each team-specific invariant under concurrent requests where relevant. Document exact pass/fail and no real service tests if not run.
Use `git diff --stat`, existing lint/typecheck/build scripts, and run `node --test tests/*.test.ts` in starter kit. Real repo tests must use its own scripts. Do not claim 100% tests from fixture alone.

## 60–90 second LinkedIn demo
0–10s: business problem; 10–25s: logged in relevant role, show real seeded records and before-workflow; 25–50s: agent reads evidence, produces useful result; show source link, live/fallback badge and action. 50–65s: negative test / critical invariant rejection. 65–80s: architecture (Next.js/Express -> auth -> scoped DB tool -> AI gateway -> validation -> UI) and actual limitations. 80–90s: outcome, links, each team member's role.

Post template:
We built [Project], a [domain] workflow application using [actual stack]. Our AI features aren't just chat: [Agent 1] uses [real scoped records] to [task], while [Agent 2] supports [task]. [Critical rule] is enforced by our backend, not AI. We added [actual tests/feature]. This is a low-volume student prototype with synthetic data, AI provider quotas and labeled graceful fallback.
My contribution: [specific code/feature]. Team: [credit with consent]. Live: [URL] | GitHub: [URL] | Demo: [video URL].
#Nextjs #TypeScript #AIAgents #SoftwareEngineering

Do not say "production-ready", "100% accurate", "unlimited free", or claim savings/impact unless measured on a defined test. For optional timing evidence compare 3 repeatable synthetic tasks before vs after; report method and observed time, not a guaranteed business metric.
Project defense resources: Interview & Project Knowledge Practice with NotebookLM https://drive.google.com/file/d/1FcIV2cXGQiAW3UvVhV0YTLaIY-J8hkBw/view?usp=drivesdk and notebook https://notebook.google.com/notebook/e88afd42-9b3b-4df4-8444-c752ceaa7357. Add only public project README/design/test docs (not keys or sensitive data); ask it to quiz each member on their real role, authentication, API, evidence, fallback and invariants.
