# Integration guide — Next.js and MERN
Don't create a new repo or redesign layouts. Use paths suited to the actual repo. Example: existing `src/app` or `app`; `src/lib/ai/gateway.ts`, `src/lib/ai/agent.ts`, `src/lib/ai/tools/<domain>.ts`, `app/api/agents/<name>/route.ts`, existing dashboard component. For React + Express: existing server services / routes / controller, then call from React; never put private keys inside Vite or React.

## Endpoint integration (illustrative; adapt to actual project)
```ts
// app/api/agents/study-plan/route.ts (illustrative)
import { runAgent } from "@/lib/ai/agent";
import { complete } from "@/lib/ai/gateway";
export const runtime = "nodejs";
export async function POST(request: Request) {
  // Replace with EXISTING auth/session, validators, ACL and limiter.
  // If any dependency is unavailable, stop; do not invent permissive stubs.
  const actor = await existingVerifiedSession(request);
  if (!actor) return Response.json({error:"Unauthorized"},{status:401});
  const input = await validateSmallRequest(request); // restrict fields and size
  await assertExistingRoleAndOwnership(actor, input);
  await reservePersistentQuota(actor.id); // per-user + global, atomic; 429 with Retry-After
  const result = await runAgent({
    task: "Create a deadline-based study checklist from records; do not invent deadlines.",
    read: () => getAuthorizedSyntheticStudyFacts(actor, input),
    complete
  });
  await writeSafeAuditMetadata(actor, result); // no prompt, key, real data
  return Response.json(result,{headers:{"Cache-Control":"private, no-store"}});
}
```
The placeholder function names are intentionally not implemented: each project has its own auth, data model and role checks. Do not deploy the sketch directly. Validate inputs (e.g. Zod if installed); build small schema per agent for useful UI cards. For real actions use existing endpoints, authenticated body, CSRF protection for cookie sessions as appropriate, DB transaction, idempotency and re-validation. Never execute an LLM-returned tool or write instruction. Server tools may produce UI-only private IDs separately; do not pass those IDs or real personal facts to external models.

## UI example
```tsx
const [result,setResult] = useState(null);
const [busy,setBusy] = useState(false);
const [error,setError] = useState("");
async function generate() {
  setBusy(true); setError("");
  try {
    const res=await fetch("/api/agents/study-plan", {
      method:"POST", headers:{"Content-Type":"application/json"},
      body:JSON.stringify({range:"next7days"})
    });
    if (!res.ok) throw Error(res.status===429?"Daily demo quota reached":"Could not generate");
    setResult(await res.json());
  } catch(e) { setError(e instanceof Error?e.message:"Try again"); }
  finally {setBusy(false);}
}
// Render in existing dashboard: loading, error, no data, source facts,
// live/fallback label, generatedAt, suggestions; use plain escaped text.
// Real actions use existing normal forms, no arbitrary model output in HTML.
```

## Database invariants
Keep the existing MongoDB/PostgreSQL (no new DB required). Optional audit: agentRuns(id, actorId, name, inputHash, model, mode, status, generatedAt, durationMs). No raw input/output, secrets, patient/student records; set retention and scoped audit access. Use atomic per-user/day and global/day counter with unique keys and a short TTL; serverless memory is not a reliable shared rate limiter. Add cache keyed by user+agent+normalized scope+data version with short TTL, no cross-user reuse. Quota config is not implemented by gateway; integrate persistent limiter before exposing public API. Enable feature flag only after validation.

- School: query by existing class membership/teacher assignment and guardian-child join relation; check ownership server-side every time.
- CareFlow: unique active reservation key (doctor+slot) or atomic compare-and-set on free slot. Handle cancellations with carefully designed active constraint.
- FoodBridge: one guarded update requiring available, verified org and server time earlier than recorded expiry; guard concurrent claims. In multi-record transaction also recheck organization state.
- Fleet: normalize units; atomically update if remaining capacity still enough; rollback trip creation if capacity update fails.
- SafeShift: compare requesterId with session approverId inside authorized existing approval write; reject same and cross-site approval.

PostgreSQL option only for teams already using it: FK/unique/check constraints, transaction and SELECT FOR UPDATE where relevant; Prisma/Drizzle if already installed. For MongoDB use unique/partial indexes or conditional atomic update; multi-document transactions need supported deployment/replica set. Do not switch storage or introduce a separate vector database for 2 days. Optional pgvector only if a later, real semantic-search need emerges.
