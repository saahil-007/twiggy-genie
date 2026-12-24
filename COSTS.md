# Twiggy Genie — Infrastructure & API Costs

Strict rule (PRD §2.1–2.2): **₹0 total spend.** No paid plan, no trial credit, no card on file, no paid domain.

| Service / Tool | Role | Tier & Cost | Documented Free Limits | Behavior When Exhausted / Fallback |
| --- | --- | --- | --- | --- |
| **Google Gemini API** | Primary LLM (`gemini-3.5-flash-lite` -> `gemini-3-flash-preview`) | Free Tier (₹0, no card) | Dynamic per project (check AI Studio Rate Limits); Flash typically ~10–15 RPM, up to 1M TPM, ~1,500 RPD (resets midnight PT). Prompts may be used for product improvement (no PII sent). | HTTP `429` -> failover immediately to Groq -> OpenRouter `:free` -> Ollama. |
| **Groq** | Secondary LLM (`openai/gpt-oss-120b` / `qwen/qwen3.8-27b`) | Free Tier (₹0, no card) | Per org/model: baseline ~10 RPM, 100 RPD, 8,000 TPM, 200,000 TPD. | HTTP `413`/`429` -> failover to OpenRouter `:free` -> Ollama. |
| **OpenRouter (`:free`)** | Tertiary LLM (`openrouter/free` / `*:free`) | Free Tier (₹0, no card) | **20 RPM**, **50 RPD** without purchase history (do **not** buy $10 credits). | HTTP `429` -> failover to local Ollama or show graceful busy banner (cart UI remains usable). |
| **Ollama** | Local LLM (`qwen3:8b` / `llama3.1:8b`) | OSS Local (₹0) | Hardware-bound only. | Fully offline/local fallback when cloud quotas are exhausted. |
| **Neon Postgres** | Hosted Postgres (`pg_trgm`) | Free Tier (₹0, no card) | 100 projects, 1 GB storage/project, 100 CU-hours/month (up to 2 CU), 5-min scale-to-zero, 5 GB egress. | Storage full blocks writes; CU-hours exhausted suspends compute until next month; local Docker Postgres has zero cloud cap. |
| **Render** | Hosted web container | Free Web Service (₹0, no card) | 750 free instance hours/month per workspace; sleeps after 15 min idle (~1 min cold start); ephemeral disk. | Service sleeps on idle (wakes in ~1 min); suspended if 750 hrs exceeded. (Do not use Render Postgres—expires in 30 days.) |
| **Open-Meteo** | Optional weather suggestions (stretch) | Non-commercial Free (₹0, no key) | 10,000/day, 5,000/hr, 600/min per IP; CC BY 4.0 attribution required. | Cache responses in memory/DB; skip weather hint cleanly if rate-limited. |
| **Hono, Drizzle, Zod, MCP SDK v2, Vercel AI SDK, Vitest, Playwright, Web Speech API** | Runtime & test stack | OSS / Browser-native (₹0) | No external quota. | N/A |
