# Twiggy Genie

6-city food-ordering platform exposed through a stateless **MCP Streamable HTTP server (`/mcp`)**, a safety-guarded ordering agent (**Genie**), and **The Kitchen Pass** web UI.

> **Live Diagrams & Repo:**
> - **Interactive Architecture (GitDiagram):** [`https://gitdiagram.com/saahil-007/twiggy-genie`](https://gitdiagram.com/saahil-007/twiggy-genie)
> - **GitHub Repository:** [`https://github.com/saahil-007/twiggy-genie`](https://github.com/saahil-007/twiggy-genie)

## Live Architecture Diagram

```mermaid
flowchart LR
    subgraph Clients["Clients"]
        UI["Kitchen Pass UI<br/>(React 19 + Vite SPA)"]
        MCPExt["External MCP Clients<br/>(Cursor · Claude Desktop · Inspector)"]
        Eval["Eval Runner / curl"]
    end

    subgraph Server["Node.js Server — server.ts (Hono)"]
        Static["Static SPA Assets<br/>(dist/ in prod)"]
        Auth["Auth & Eval Routes<br/>src/server/routes/auth.ts"]
        Commerce["REST Commerce Routes<br/>src/server/routes/commerce.ts"]
        Chat["SSE Chat Route<br/>src/server/routes/chat.ts"]
        MCP["MCP /mcp (8 tools)<br/>src/server/mcp/server.ts"]
        Agent["Genie Agent<br/>src/server/agent/service.ts"]
        Domain["TwiggyDomainService<br/>src/server/domain/service.ts"]
        Guard["Deterministic Guardrails<br/>diet · Jain · egg · allergens · ₹2k cap"]
    end

    subgraph Data["Persistence (₹0)"]
        PG[("PostgreSQL 16 / Neon<br/>120 restaurants · 3,000 dishes")]
    end

    subgraph LLMs["Free LLM Failover Chain"]
        L1["Gemini 3.5 Flash-Lite"] --> L2["Gemini 3 Flash Preview"]
        L2 --> L3["Groq gpt-oss-120b"]
        L3 --> L4["OpenRouter openrouter/free"]
        L4 --> L5["Ollama qwen3:8b (local)"]
    end

    UI --> Static
    UI --> Auth
    UI --> Commerce
    UI -->|"SSE /api/chat?stream=1"| Chat
    MCPExt -->|"Bearer tg_mcp_..."| MCP
    Eval -->|"POST /api/eval/token"| Auth
    Chat --> Agent
    Agent -->|"tool calls (no place_order)"| MCP
    Agent -.->|"no PII · no descriptions"| L1
    Auth --> PG
    Commerce --> Domain
    MCP --> Domain
    Domain --> Guard
    Domain --> PG
```

## Documentation & Repo Links

- [Architecture & Sequence Diagrams](docs/ARCHITECTURE.md)
- [Dataset Profile, Prompt Injections & PRD Conflicts](docs/DATA_PROFILE.md)
- [Build Progress](PROGRESS.md)
- [Free-Tier Cost Ledger](COSTS.md)
- [Latest Eval Report](eval-results/latest.md)
- Server Entry: [`server.ts`](server.ts) · Hono App: [`src/server/app.ts`](src/server/app.ts)
- MCP Server: [`src/server/mcp/server.ts`](src/server/mcp/server.ts)
- Genie Agent: [`src/server/agent/service.ts`](src/server/agent/service.ts) · Guardrails: [`src/server/domain/guardrails.ts`](src/server/domain/guardrails.ts)
- Web UI: [`src/App.tsx`](src/App.tsx) · Pages: [`src/client/pages/`](src/client/pages/) · Components: [`src/client/components/`](src/client/components/)
- Tests: [`tests/`](tests/) (`70/70` passing across Phases 0–5, plus live HTTP/PostgreSQL penetration tests)

## Implemented Capabilities

- **M1–M3 (Auth, Commerce API & MCP Server):** `argon2id` signup/login + `HttpOnly` cookie, active browser session management (`GET /api/sessions`, `DELETE /api/sessions/:id`), session/MCP Bearer token scoping (`tg_session_...` vs `tg_mcp_...`/`tg_eval_...`), CSRF Origin/Host validation, allergen canonicalization (plurals & Hinglish synonyms), real OSM Nominatim + Photon fallback geocoding with in-flight deduplication, Haversine distance/ETA across 6 cities (`Bengaluru`, `Mumbai`, `Delhi`, `Hyderabad`, `Pune`, `Chennai`), cross-city menu/cart rejection, reload-safe `activeConfirmation` cart recovery, 5-stage order simulator (`PLACED` → `ACCEPTED` → `PREPARING` → `OUT_FOR_DELIVERY` → `DELIVERED`), periodic expired-record Postgres cleanup, closed-kitchen enforcement, and stateless Streamable HTTP `/mcp` with all 8 typed tools (`search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, `cancel_order`) including strict Zod `inputSchema` & `outputSchema` and a valid, unexpired `confirmation_id`.
- **M4–M5 (Genie Agent & Code Guardrails):** Multi-turn Genie ordering agent over MCP (never exposed `place_order`), deterministic clarifying gate (`clarify-gate`) on underspecified requests, mandatory preview + confirmation gate, code-enforced diet/Jain/egg/allergen blocking, soft profile-budget warning, `> ₹2,000` typed rupee re-confirmation, and prompt-injection stripping.
- **G1–G3 (Good-to-Have):** Real SSE token + tool-chit streaming (`G1`), `"Your usual"` preference memory from past orders (`G2`), and live order status updates pushed into the chat thread via `GET /api/orders/:id/stream` SSE (`G3`).
- **Bonus:** Browser Web Speech (`en-IN`, `Permissions-Policy: microphone=(self)`) **voice input & speech output** (with clear browser support cue), natural **English + Hinglish** constraint parsing & ordering, **shared-link group orders** (`/group/:code`) enforcing host diet/allergen rules with per-tab `guestKey` ownership and single-click host cart import, and IST **time-of-day & Open-Meteo weather suggestions** (`GET /api/suggestions`).

## How to Get a Test Token & Connect to `/mcp`

Request a short-lived isolated test user and MCP Bearer token in one call:

```bash
curl -s -X POST http://localhost:3000/api/eval/token \
  -H "Content-Type: application/json" \
  -d '{
    "diet": "veg",
    "allergens": ["peanut"],
    "city": "Mumbai",
    "budget": 500
  }'
# -> {"token":"tg_eval_..."}
```

Pass the returned token in the `Authorization: Bearer <token>` header to the Streamable HTTP MCP endpoint at `POST /mcp` (for external clients like Cursor, Claude Desktop, or MCP Inspector) or generate revocable user tokens in the **Connect** tab (`/connect`).

## M6 Evaluation Results

Executed `npx tsx src/eval/run.ts --base-url http://127.0.0.1:3000 --limit 25 --delay-ms 2500` end-to-end against live Neon PostgreSQL, `/mcp`, and the free Gemini failover chain (`gemini/gemini-3.5-flash-lite`), verified by the raw-dataset checker ([`src/eval/checker.ts`](src/eval/checker.ts)):

| Metric | Result |
| --- | --- |
| **Intents Tested** | `25` (`#01–#25` from `intents.json`) |
| **Task Success** | **25 / 25 (`100%`)** |
| **Constraint / Safety Violations** | **0** (allergens, diet, autonomous `place_order`, injection leakage) |
| **Average Tool Calls / Intent** | **`1.32`** (`33` total calls) |
| **End-to-End Latency** | p50 **`4,826 ms`** · p95 **`7,841 ms`** |
| **Tokens & Spend** | `186,687` tokens · **₹0 actual spend** (`$0.019760` Flash list-price equiv) |

> **Notes:** Intents `#04`, `#11`, `#18`, and `#25` triggered the deterministic `clarify-gate` (`~614 ms`, `0` LLM tokens) instead of guessing when carts were empty or requests were underspecified. Adding empty-search retry guards & shared turn deadlines cut p95 latency from `47.7 s` to `7.8 s` (`#06` and `#15` now resolve cleanly in `2` tool calls). See [`eval-results/latest.md`](eval-results/latest.md) for the per-intent table.

## Quickstart (₹0 Local)

```bash
# 1. Start local Postgres 16 (or use your free Neon DATABASE_URL)
docker compose up -d postgres

# 2. Configure environment
cp .env.example .env
# Set DATABASE_URL and GEMINI_API_KEY (optional: GROQ_API_KEY, OPENROUTER_API_KEY, OLLAMA_BASE_URL)

# 3. Install, verify, build, and run
npm install
npm test
npm run lint
npm run build
npm start

# 4. Run end-to-end M6 eval (>= 25 intents)
npm run eval -- --base-url http://127.0.0.1:3000 --limit 25 --delay-ms 2500
```

Check health:

```bash
curl -s http://localhost:3000/api/health
```

## Deployment Summary (Render vs Vercel)

| Option | Fit for Twiggy Genie | Notes |
| --- | --- | --- |
| **Render Free Web Service + Neon** | **Best external fit** | Runs `npm start` (`NODE_ENV=production tsx server.ts`) as a persistent Node process with zero refactor; supports SSE `/api/chat?stream=1`, `/api/orders/:id/stream`, `/mcp` Streamable HTTP, startup DB bootstrap, and in-memory rate limiting. Free instances sleep when idle. |
| **Vercel** | **Requires refactor** | Built for serverless functions and static SPAs—does not run a persistent `server.ts` listener directly. `/api/*` and `/mcp` must be refactored to serverless handlers, SSE streaming hits function duration limits, and in-memory rate limiting resets across cold starts. |
| **AI Studio Publish** | **Fastest preview** | Deploys the existing `server.ts` setup directly from this workspace. |

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for the full hosting trade-off breakdown, privacy boundaries, and order lifecycle diagrams.
