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
- Server Entry: [`server.ts`](server.ts) · Hono App: [`src/server/app.ts`](src/server/app.ts)
- MCP Server: [`src/server/mcp/server.ts`](src/server/mcp/server.ts)
- Genie Agent: [`src/server/agent/service.ts`](src/server/agent/service.ts) · Guardrails: [`src/server/domain/guardrails.ts`](src/server/domain/guardrails.ts)
- Web UI: [`src/App.tsx`](src/App.tsx) · Pages: [`src/client/pages/`](src/client/pages/) · Components: [`src/client/components/`](src/client/components/)
- Tests: [`tests/`](tests/) (`50/50` passing across Phases 0–4)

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
```

Check health:

```bash
curl -s http://localhost:3000/api/health
```

## Deployment Summary (Render vs Vercel)

| Option | Fit for Twiggy Genie | Notes |
| --- | --- | --- |
| **Render Free Web Service + Neon** | **Best external fit** | Runs `npm start` (`NODE_ENV=production tsx server.ts`) as a persistent Node process with zero refactor; supports SSE `/api/chat?stream=1`, `/mcp` Streamable HTTP, startup DB bootstrap, and in-memory rate limiting. Free instances sleep when idle. |
| **Vercel** | **Requires refactor** | Built for serverless functions and static SPAs—does not run a persistent `server.ts` listener directly. `/api/*` and `/mcp` must be refactored to serverless handlers, SSE streaming hits function duration limits, and in-memory rate limiting resets across cold starts. |
| **AI Studio Publish** | **Fastest preview** | Deploys the existing `server.ts` setup directly from this workspace. |

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for the full hosting trade-off breakdown, privacy boundaries, and order lifecycle diagrams.
