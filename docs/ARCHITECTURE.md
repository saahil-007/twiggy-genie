# Twiggy Genie — Architecture

> **Live GitDiagram View:** [`https://gitdiagram.com/saahil-007/twiggy-genie`](https://gitdiagram.com/saahil-007/twiggy-genie)  
> **GitHub Repository:** [`https://github.com/saahil-007/twiggy-genie`](https://github.com/saahil-007/twiggy-genie)  
> *(GitDiagram auto-generates an interactive diagram directly from the pushed GitHub repository.)*

---

## 1. High-Level System Architecture

```mermaid
flowchart TB
    subgraph ClientLayer["Client Layer"]
        Web["Kitchen Pass Web UI<br/>(src/App.tsx, src/client/pages/*)"]
        ExtMCP["External Assistants<br/>(Cursor, Claude Desktop, MCP Inspector)"]
        EvalClient["Eval / Smoke Scripts<br/>(POST /api/eval/token)"]
    end

    subgraph Runtime["Single Node Process — server.ts"]
        direction TB
        Hono["Hono App Factory<br/>(src/server/app.ts)"]
        Static["dist/ Static SPA<br/>(prod mode) / Vite middleware (dev)"]

        subgraph Routes["HTTP & Protocol Endpoints"]
            Health["GET /api/health"]
            AuthR["Auth, Profile, Tokens & Eval<br/>(src/server/routes/auth.ts)"]
            CommR["REST Commerce Routes<br/>(src/server/routes/commerce.ts)"]
            ChatR["POST /api/chat?stream=1<br/>(src/server/routes/chat.ts)"]
            McpR["POST /mcp — Streamable HTTP<br/>(src/server/mcp/server.ts)"]
        end

        subgraph AgentLayer["Genie Agent (src/server/agent/*)"]
            Genie["GenieService<br/>(service.ts)"]
            Constraints["Constraint Extractor & Option Matcher<br/>(constraints.ts)"]
            Providers["Failover Chain<br/>(providers.ts)"]
        end

        subgraph DomainLayer["Core Domain (src/server/domain/*)"]
            Svc["TwiggyDomainService<br/>(service.ts)"]
            Guard["Guardrails<br/>(guardrails.ts)"]
            Orders["Order State & Simulator<br/>(orders.ts, eta.ts)"]
            AuthDom["argon2id & Token Hash Store<br/>(auth.ts)"]
        end
    end

    subgraph Infra["External & Local Infrastructure (₹0)"]
        DB[("PostgreSQL 16 / Neon<br/>pg_trgm GIN indexes<br/>120 restaurants · 3,000 dishes")]
        LLM["Gemini → Groq → OpenRouter → Ollama"]
    end

    Web --> Static
    Web --> AuthR
    Web --> CommR
    Web -->|"SSE stream"| ChatR
    ExtMCP -->|"Authorization: Bearer tg_mcp_..."| McpR
    EvalClient --> AuthR

    Hono --> Health
    Hono --> AuthR
    Hono --> CommR
    Hono --> ChatR
    Hono --> McpR

    ChatR --> Genie
    Genie --> Constraints
    Genie --> Providers
    Providers -.->|"Sanitized prompt only"| LLM
    Genie -->|"MCP HTTP calls (7 tools, no place_order)"| McpR

    AuthR --> AuthDom
    CommR --> Svc
    McpR --> Svc
    Svc --> Guard
    Svc --> Orders
    AuthDom --> DB
    Svc --> DB
```

---

## 2. Safety & Order Lifecycle Sequence

Genie never receives the `place_order` tool. Order placement requires either an explicit click on **Confirm order** in the UI (`POST /api/orders`) or a plain `"yes"` matching the active `ConfirmStub` preview hash.

```mermaid
sequenceDiagram
    actor User
    participant UI as Kitchen Pass UI
    participant Chat as /api/chat (SSE)
    participant Agent as GenieService
    participant LLM as Free LLM Chain
    participant MCP as /mcp (8 tools)
    participant Domain as TwiggyDomainService
    participant DB as PostgreSQL

    User->>UI: "Spicy veg dinner under ₹300, no peanuts"
    UI->>Chat: POST /api/chat?stream=1
    Chat->>Agent: runTurn(sanitized history, auth token)
    Agent->>LLM: Prompt (NO email, address, phone, or description)
    LLM-->>Agent: Tool call: search_restaurants / get_menu
    Agent->>MCP: POST /mcp (Bearer token)
    MCP->>Domain: Enforce diet, Jain, egg, allergen, open hours
    Domain->>DB: Parameterized query (pg_trgm + geo)
    DB-->>Domain: Safe dishes only
    Domain-->>MCP: Verified results
    MCP-->>Agent: Tool result
    Agent-->>UI: SSE trace chit + Genie reply + matched OptionRows

    User->>UI: Click "Add #1" → "Preview order"
    UI->>Domain: POST /api/cart/items → POST /api/orders/preview
    Domain-->>UI: ConfirmStub (previewId + total + expiry)
    User->>UI: Click "Confirm order"
    UI->>Domain: POST /api/orders (preview integrity check)
    Domain->>DB: Atomic insert (PLACED)
    Domain-->>UI: Live 5-tier Tiffin tracker (polls every 5s)
```

---

## 3. Agent Failover & Privacy Boundary

```mermaid
flowchart LR
    Req["User Turn"] --> Strip["Strip PII & Restaurant Descriptions<br/>Extract Tighten-Only Constraints"]
    Strip --> G1["1. gemini-3.5-flash-lite<br/>(15s timeout, 0 retries)"]
    G1 -->|"error / timeout"| G2["2. gemini-3-flash-preview<br/>(15s timeout, 0 retries)"]
    G2 -->|"error / timeout"| G3["3. Groq: openai/gpt-oss-120b"]
    G3 -->|"error / timeout"| G4["4. OpenRouter: openrouter/free"]
    G4 -->|"error / timeout"| G5["5. Ollama: qwen3:8b (local)"]
    G1 -->|"ok"| Check["Verify Plain Confirmation Gate<br/>& Match OptionRows"]
    G2 -->|"ok"| Check
    G3 -->|"ok"| Check
    G4 -->|"ok"| Check
    G5 -->|"ok"| Check
```

---

## 4. Exact Module Map

| Area | Path | Responsibility |
| --- | --- | --- |
| Entrypoint | [`server.ts`](../server.ts) | Boots Hono, seeds Postgres on startup if empty, schedules periodic expired-state cleanup (`cleanup.ts`), mounts Vite dev middleware or serves `dist/` |
| App factory | [`src/server/app.ts`](../src/server/app.ts) | Wires `/api/health`, auth, commerce, geocode (with Photon failover & dedup), `/mcp`, and `/api/chat` |
| Database | [`src/server/db/`](../src/server/db/) | Drizzle schema, `pg_trgm` indexes, Neon/Docker Postgres connection, dataset seeder, and expired-record cleanup |
| Domain & Guardrails | [`src/server/domain/`](../src/server/domain/) | `TwiggyDomainService`, canonical allergen/diet/Jain/egg/`₹2,000` rules, reload-safe `activeConfirmation` cart recovery, `argon2id` auth, session revocation, prefixed hashed MCP tokens, group-order `guestKey` ownership, order simulator |
| MCP Server | [`src/server/mcp/server.ts`](../src/server/mcp/server.ts) | Stateless Streamable HTTP `/mcp` via `@modelcontextprotocol/server` v2 exposing 8 tools with Zod `inputSchema`, `outputSchema`, and annotations |
| Genie Agent | [`src/server/agent/`](../src/server/agent/) | Provider failover, constraint extraction, deterministic clarifying gate, tool loop cap, `OptionRow` matching |
| Routes | [`src/server/routes/`](../src/server/routes/) | Auth/session/eval token (socket/proxy-aware sliding-window rate limits & CSRF checks), REST commerce (strict Zod query filters), group orders, SSE chat |
| Web UI | [`src/client/`](../src/client/) | Kitchen Pass pages (`/`, `/signup`, `/login`, `/profile` + active sessions, `/chat`, `/orders`, `/connect`, `/group/:code`) & Ticket/ConfirmStub/Tiffin components |
| Tests | [`tests/`](../tests/) | `70/70` Vitest unit, guardrail, concurrency, security hardening, REST, MCP, and Genie agent tests |

---

## 5. Deployment Choice: Render vs Vercel vs AI Studio

- **Render Free Web Service + Neon Postgres (Recommended free external host):**
  - Matches `server.ts` natively (`npm run build` + `npm start`).
  - Handles long-lived **SSE streaming** (`/api/chat?stream=1`) and stateless **Streamable HTTP `/mcp`** cleanly.
  - Runs the startup seed bootstrap and preserves the in-memory sliding-window rate limiter on `/api/eval/token` while the instance is awake.
  - Trade-off: free Render instances spin down after idle time (first request wakes in ~30–60s).
- **Vercel (Not ideal without refactoring):**
  - Vercel expects serverless API routes (`api/*`) or a framework adapter, not a custom persistent `http.createServer` / `@hono/node-server` listener in `server.ts`.
  - Free Hobby serverless timeouts can cut off slow multi-tool LLM SSE turns or cold boots.
  - In-memory rate limiting (`src/server/routes/rate-limit.ts`) will not persist consistently across stateless function instances (would require Redis/Upstash).
  - Workaround if you *must* use Vercel: host the React SPA (`dist/`) on Vercel and point `/api` and `/mcp` rewrites to Render—or deploy everything on Render in one service.
- **Database:** Keep **Neon Free Postgres** (or local `docker compose up -d postgres`).
