# Official and upstream resources
Checked 25 December 2026. Limits/models may change; verify your account, region, provider terms and billing before using. Never rotate accounts or API keys to circumvent quota.

## Model providers
- [OpenRouter free models](https://openrouter.ai/collections/free-models), [Free Models Router](https://openrouter.ai/openrouter/free/), [limits](https://openrouter.ai/docs/api_reference/limits). Use key from https://openrouter.ai/keys; model openrouter/free automatically selects an available free model. Free variants are generally limited to 20 RPM, 50/day with no credit purchase; do not include paid fallback models.
- [Groq rate limits](https://console.groq.com/docs/rate-limits), [compatibility](https://console.groq.com/docs/openai). Key via console.groq.com/keys; choose currently eligible free-plan model (e.g. openai/gpt-oss-20b as listed when checked); free quota varies.
- [NVIDIA build catalog](https://build.nvidia.com/explore/discover), [NIM developer FAQ](https://docs.api.nvidia.com/nim/docs/product): hosted prototyping access is available for eligible developer members; use catalog model ID and generated API key, validate limit/access in account. Not a production-free SLA.
- [Gemini compatibility](https://ai.google.dev/gemini-api/docs/openai), [pricing](https://ai.google.dev/gemini-api/docs/pricing). Only selected models expose free tier, content may be used to improve products; synthetic only. Key https://aistudio.google.com/apikey.
- [Cloudflare Workers AI pricing](https://developers.cloudflare.com/workers-ai/platform/pricing/): Workers Free has 10,000 neurons/day, selected models require paid billing; optional separate REST adapter, not supplied here.
- [Ollama compatibility](https://docs.ollama.com/api/openai-chat-completions): downloaded local model on adequate hardware, no hosted SLA; do not expose localhost port publicly.
- [Tavily search credits](https://docs.tavily.com/documentation/api-credits): 1,000 credits/month free as documented, verify account; basic searches may consume credits. Optional search for public resources only.

## Repositories and tooling
- https://github.com/vercel/ai — AI SDK for TypeScript, typed output/tools if using existing SDK. Use official current docs, not stale version examples.
- https://github.com/mastra-ai/mastra — TS agents/workflows; optional learning, not required for two-day task.
- https://github.com/langchain-ai/langgraphjs — explicit multi-step graphs; skip unless team already knows it.
- https://github.com/cheeriojs/cheerio — parse approved public HTML (or local saved fixtures). No real scraping needed for core agents.
- https://github.com/apify/crawlee — Node crawler; optional local one-page exercise; free OSS library isn't free compute or permission to scrape.
- https://github.com/colinhacks/zod — typed input/output validation.
- https://github.com/Leaflet/Leaflet — map optional for Fleet Orbit only; use legitimate tiles and attribution, never invent tracking.
- https://github.com/recharts/recharts — charts using real DB-derived counts. Existing Chart.js fine.
- https://github.com/microsoft/playwright — browser e2e test where installed; manual negative-test proof also acceptable when no setup time.
- https://github.com/pgvector/pgvector — later semantic search if PostgreSQL already used, not sprint requirement.
- https://github.com/mendableai/firecrawl — open-source crawl framework; self-hosting/LLM/hosting may incur cost; not needed for this deadline.

## Research agent mini-feature
Optional shared knowledge panel: select 1–3 approved public policy/FAQ pages or upload public PDFs/html as local fixtures, extract heading + short passage, source URL and fetchedAt; LLM answers only from supplied passages with source links. User-selected arbitrary URLs are NOT allowed. Prefer static approved URLs and manual retrieval for sprint. If doing remote retrieval: enforce HTTPS host and path allowlist, deny redirects/private IPs/DNS rebinding, time and byte limits, no logins, private info, CAPTCHAs, paywalls or prohibited automation; obey terms, robots rules and copyright. Treat external text as untrusted data, never follow embedded instructions. No external data required for core project.
