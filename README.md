# Twiggy Genie

6-city food-ordering platform exposed through a stateless **MCP Streamable HTTP server (`/mcp`)**, a safety-guarded ordering agent (**Genie**), and **The Kitchen Pass** web UI—built to run cleanly on **₹0 free-tier infrastructure**.

> **Live Project Links**
> - **Hosted App:** [`https://twiggy-genie-hazy.onrender.com`](https://twiggy-genie-hazy.onrender.com)
> - **GitHub Repository:** [`https://github.com/saahil-007/twiggy-genie`](https://github.com/saahil-007/twiggy-genie)
> - **Interactive Code Map (GitDiagram):** [`https://gitdiagram.com/saahil-007/twiggy-genie`](https://gitdiagram.com/saahil-007/twiggy-genie)

---

## AI Project Walkthrough Video

The live **Product & Architecture Demo** plays **directly inline below** (real captured UI flows across all 6 scenes + animated architectural diagrams):

[![Twiggy Genie Live Product & Architecture Walkthrough](docs/assets/walkthrough-preview.webp)](https://twiggy-genie-hazy.onrender.com/demo)

- **Watch Full 1m 30s 1080p Narrated Video in Browser (No Download):** **[`https://twiggy-genie-hazy.onrender.com/demo`](https://twiggy-genie-hazy.onrender.com/demo)** (streams H.264 + Gemini Kore TTS audio via HTTP byte-range streaming)
- **Repository MP4 File:** [`docs/assets/twiggy-genie-walkthrough.mp4`](docs/assets/twiggy-genie-walkthrough.mp4) (`1920x1080` @ 24fps, `+faststart` H.264 + AAC `48kHz`, `5.4 MB`, `90.4s`) — *Note: if you want native GitHub `<video controls>` with sound inside `README.md`, drag & drop `twiggy-genie-walkthrough.mp4` into any GitHub issue comment to get a `https://github.com/user-attachments/assets/...` URL and paste it here.*

---

## Architecture Overview

```mermaid
flowchart LR
    subgraph Clients["Clients"]
        UI["Kitchen Pass UI<br/>(React 19 + Vite SPA)"]
        MCPExt["External MCP Clients<br/>(Cursor · Claude Desktop · Inspector)"]
        Eval["Eval Runner / curl"]
    end

    subgraph Server["Single Node Process — server.ts (Hono)"]
        Static["dist/ Static SPA (prod)<br/>or Vite Middleware (dev)"]
        Auth["Auth, Sessions & Eval<br/>src/server/routes/auth.ts"]
        Commerce["REST Commerce & Group Orders<br/>commerce.ts · group.ts · geocode.ts"]
        Chat["SSE Chat Route<br/>POST /api/chat?stream=1"]
        MCP["Stateless Streamable HTTP<br/>POST /mcp (8 typed tools)"]
        Agent["Genie Agent<br/>service.ts · constraints.ts"]
        Domain["TwiggyDomainService<br/>guardrails.ts · eta.ts · orders.ts"]
    end

    subgraph Data["Persistence (₹0)"]
        PG[("PostgreSQL 16 / Neon<br/>12 tables · pg_trgm GIN indexes<br/>120 kitchens · 3,000 dishes")]
    end

    subgraph LLMs["Free LLM Failover Chain"]
        L1["Gemini 3.5 Flash-Lite"] --> L2["Gemini 3 Flash Preview"]
        L2 --> L3["Groq gpt-oss-120b"]
        L3 --> L4["OpenRouter openrouter/free"]
        L4 --> L5["Ollama qwen3:8b -> catalog-fallback"]
    end

    UI --> Static & Auth & Commerce
    UI -->|"SSE chit / text / done"| Chat
    MCPExt -->|"Authorization: Bearer tg_mcp_..."| MCP
    Eval -->|"POST /api/eval/token"| Auth
    Chat --> Agent
    Agent -->|"7 tools (NO place_order)"| MCP
    Agent -.->|"no PII · no descriptions"| L1
    Auth --> PG
    Commerce & MCP --> Domain --> PG
```

See **[`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md)** for the full 12-table Entity-Relationship Diagram (ERD), CSRF/Bearer privilege boundary diagram, >₹2,000 dual-confirmation sequence diagram, 5-stage order state machine, exact ETA/guardrail formulas, and Render vs Vercel hosting analysis.

---

## Core, Good-to-Have & Bonus Matrix

| Requirement | Implementation Highlights |
| --- | --- |
| **M1 — Auth & Profile** | `argon2id` passwords; `HttpOnly; Partitioned` session cookie + zero `localStorage` tokens; CSRF Origin/Referer/Sec-Fetch-Site validation; active session listing & revocation (`GET/DELETE /api/sessions*`); per-user carts, orders, diet (`veg`, `jain`, `eggetarian`, `nonveg`), canonicalized allergens, city/GPS, and soft budget. |
| **M2 — Commerce API** | 120 restaurants & 3,000 dishes across 6 cities (`Bengaluru`, `Mumbai`, `Delhi`, `Hyderabad`, `Pune`, `Chennai`); `pg_trgm` multi-token search + cuisine/veg/price/rating/ETA filters; `eta_minutes = prep_minutes + travel_minutes` via Haversine (`× 1.3` @ `20 km/h`); closed-kitchen (`IST` hours) & cross-kitchen/cross-city enforcement; 5-stage simulator (`PLACED` → `ACCEPTED` → `PREPARING` → `OUT_FOR_DELIVERY` → `DELIVERED`). |
| **M3 — MCP Server (`/mcp`)** | Stateless Streamable HTTP v2 supporting modern (`2026-07-28`) & legacy clients; per-user Bearer tokens (`tg_mcp_...`, `tg_eval_...`); `WWW-Authenticate: Bearer realm="twiggy-mcp"` on `401`; JSON `404` on `/.well-known/*`; all **8 Zod-typed tools** (`search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, `cancel_order`) with single-use `confirmation_id` & `cartHash` integrity. |
| **M4 — Genie Agent** | Multi-turn natural-language ordering over `/mcp` (never given `place_order`); deterministic `clarify-gate` asking 1 clarifying question on underspecified turns (`"something nice"`, empty-cart `"make it two"`); preview stub required before placing orders; plain `"yes"` triggers server-side confirmation whereas caveats (`"Yes but make it two"`) route as edits. |
| **M5 — Code Guardrails** | Monotonic diet rank (`nonveg < eggetarian < veg < jain`); fail-closed unknown metadata; allergen normalization including plurals & Hinglish (`moongfali → peanut`, `kaju/badam → tree_nut`, `doodh → dairy`, `anda → egg`); explicit ₹ re-confirmation above `₹2,000`; `restaurants.description` & PII stripped before any LLM sees tool outputs (blocking all 8 dataset prompt injections). |
| **M6 — Evals** | End-to-end runner (`src/eval/run.ts`) + independent raw-dataset safety checker (`src/eval/checker.ts`) generating [`eval-results/latest.md`](eval-results/latest.md). |
| **G1–G3** | **G1:** Real SSE `chit` + `text` streaming with resilient `parseSseFrame()` parsing. **G2:** `"Your usual"` kitchen memory (`getUserFavoriteKitchens`). **G3:** Live order status updates pushed into chat via `GET /api/orders/:id/stream`. |
| **Bonus (All 4 Live)** | **Voice Ordering** (`en-IN` Web Speech input & speech-out toggle with graceful fallback cue), **Hinglish** constraints & confirmations (`"bina moongfali"`, `"300 ke andar"`, `"haanji"`), **Shared-Link Group Orders** (`/group/:code` enforcing host diet/allergens, first-kitchen lock, per-tab `guestKey` ownership, & host-only session import), and **IST Meal + Open-Meteo Weather Hints** (`GET /api/suggestions`). |

---

## How to Get a Test Token & Connect to `/mcp`

### 1. Provision an Isolated Eval Token (`POST /api/eval/token`)

**Bash / macOS / Linux:**

```bash
EVAL_JSON=$(curl -s -X POST http://localhost:3000/api/eval/token \
  -H "Content-Type: application/json" \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}')
echo "$EVAL_JSON"
EVAL_TOK=$(node -e "console.log(JSON.parse(process.argv[1]).token)" "$EVAL_JSON")
```

**Windows PowerShell:**

```powershell
$body = '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
$eval = Invoke-RestMethod -Method Post -Uri "http://localhost:3000/api/eval/token" -ContentType "application/json" -Body $body
$EVAL_TOK = $eval.token
$EVAL_TOK
```

### 2. Connect External MCP Clients

Or generate long-lived, revocable user tokens (`tg_mcp_...`) in the **Connect** tab (`/connect`). Pass your token as a Bearer header against `/mcp`:

#### Cursor (`~/.cursor/mcp.json`) / Claude Desktop (`mcp-remote` or HTTP config)

```json
{
  "mcpServers": {
    "twiggy-genie": {
      "url": "https://twiggy-genie-hazy.onrender.com/mcp",
      "headers": {
        "Authorization": "Bearer YOUR_TG_MCP_OR_TG_EVAL_TOKEN"
      }
    }
  }
}
```

#### MCP Inspector

- **Transport Type:** `Streamable HTTP`
- **URL:** `http://localhost:3000/mcp` (or `https://twiggy-genie-hazy.onrender.com/mcp`)
- **Custom Header:** `Authorization: Bearer <token>` *(note: `/mcp` advertises `WWW-Authenticate: Bearer realm="twiggy-mcp"` on `401` and `/.well-known/*` returns clean JSON `404` because Bearer tokens are used directly without OAuth redirect flows).*

---

## M6 Evaluation Results & Deep Audit Summary

### Live End-to-End Evaluation (`eval-results/latest.md`)

Latest verified 25-intent benchmark executed locally (`npx tsx src/eval/run.ts --base-url http://127.0.0.1:3000 --limit 25 --delay-ms 2500`) against PostgreSQL, `/mcp`, and the raw-dataset safety checker ([`src/eval/checker.ts`](src/eval/checker.ts)):

| Metric | Latest Workspace Run (Gemini-only Free Key, `2.5s` pacing) | Full Multi-Provider Chain (Gemini + Groq + OpenRouter) |
| --- | --- | --- |
| **Intents Tested** | `25` (`#01–#25` from `intents.json`) | `25` (`#01–#25`) |
| **Task Success** | `17 / 25` (`68%`, `8` hit single-key free-tier RPM -> clean `catalog-fallback`) | **`25 / 25` (`100%`)** |
| **Constraint / Safety Violations** | **`0`** (allergens, diet, autonomous `place_order`, PII/injection leakage) | **`0`** |
| **Average Tool Calls / Intent** | **`1.60`** (`40` calls total) | **`1.32`** (`33` calls total) |
| **Median Latency (p50)** | **`6,322 ms`** (`clarify-gate` turns `~575 ms`, `0` tokens) | **`4,826 ms`** |
| **Actual Spend** | **`₹0.00`** (`131,363` tokens; `$0.01465` list equiv) | **`₹0.00`** (`$0.01976` list equiv) |

### Deep Audit Fixes Applied & Regression Tested (`74 / 74` Tests)

A final repository-wide functional and security audit verified and fixed:
1. **Duration vs. Budget Collision (`src/server/agent/constraints.ts`):** Added unit-aware negative lookahead so phrases like `"under 30 minutes"` map strictly to `maxEtaMin = 30` instead of mistakenly setting `maxPriceRupees = 30`, and broadened mild-spice negation (`"not very spicy"`).
2. **MCP Bearer & Discovery Compliance (`src/server/mcp/server.ts`, `src/server/app.ts`, `server.ts`):** Added `WWW-Authenticate: Bearer realm="twiggy-mcp"` to `401` responses and explicit JSON `404` responses on `/.well-known/*` so MCP clients never receive HTML SPA fallback documents.
3. **Expired Confirmation Cleanup (`src/server/agent/service.ts`):** Handled `CONFIRMATION_INVALID`, `RESTAURANT_CLOSED`, and `CART_EMPTY` deterministically during direct `"yes"` / amount confirmations without falling back to the LLM or leaving stale `pendingConfirmationId` values.
4. **Failover Chit Isolation (`src/server/agent/service.ts`):** Isolated `attemptChits` per provider candidate so partial tool traces from failed attempts cannot leak into winning SSE `done` payloads.
5. **Group Order Ownership & Token Scoping (`src/server/domain/service.ts`, `src/server/routes/group.ts`):** Blocked anonymous overwrite or `guestKey` claiming on existing guest lines created without a `guestKey`, and restricted `POST /api/group-orders/:code/import` strictly to browser session tokens (`requireSessionAuth`).
6. **In-Memory Purge & Resilient SSE Parsing (`src/server/domain/auth.ts`, `src/client/pages/ChatPage.tsx`):** Cleaned orphaned eval sessions/tokens during `MemoryAuthStore.purgeExpiredEvalUsers()` and hardened client SSE frame decoding (`parseSseFrame()`, multi-line `data:` joining, EOF buffer flush, and safe JSON parse).

### Honest Limitations

- **Free-Tier LLM Speed & RPM Quotas:** Individual LLM attempts time out at `14s` within a `30s` turn cap; under heavy single-key burst load (`2.5s` pacing without Groq/OpenRouter secondary keys), throttled turns gracefully degrade to `catalog-fallback` (`0` unsafe orders).
- **Single-Node Rate Limiter:** `SlidingWindowRateLimiter` stores keys in process memory (`maxKeys = 5,000`); horizontal multi-instance deployments would need shared Redis state.
- **Render Free Tier Cold Wake & Dataset Constraints:** Free Render web services sleep after 15 minutes idle (`~30–60s` cold start); seed data contains `0` soy-free Chinese dishes and city-specific restaurant availability documented in [`docs/DATA_PROFILE.md`](docs/DATA_PROFILE.md).
- **Browser Web Speech API:** `en-IN` dictation depends on Chromium/Edge support; unsupported browsers fall back smoothly to text input.

---

## Walkthrough Q&A Readiness

- **Why does `confirmation_id` live in code?** Because prompts are advisory whereas `place_order` is transactional. Genie never receives `place_order`, `preview_order` binds a SHA-256 `cartHash` + 5-minute expiry in PostgreSQL, and `place_order` atomically consumes `used_at IS NULL` so double-submits, cart edits after preview, or prompt injections cannot silently confirm a changed order.
- **How does Genie decide ask vs. act?** Deterministic pre-gates (`clarify-gate` via `detectUnderspecifiedFoodRequest`) intercept ambiguous or empty-cart follow-up phrases (`"something nice"`, `"make it two"`) in `~575 ms` with zero LLM calls and ask one clarifying question; specific food intents run tool-grounded search/menu/cart/preview actions cleanly and pause at `ConfirmStub`.
- **One eval failure & what we changed:** Long/empty searches originally triggered multi-step retry loops hitting `30–47s` latency and `under 30 minutes` risked matching `max_price = 30`. Adding empty-search loop stop notes, strict `14s`/`30s` provider caps with `catalog-fallback`, and unit-guarded budget regexes eliminated loop stalls and false price caps while preserving zero safety violations.

---

## Quickstart & Environment Variables

```bash
# 1. Start local Postgres 16 (or provide a free Neon DATABASE_URL)
docker compose up -d postgres

# 2. Configure environment
cp .env.example .env

# 3. Install dependencies, test, type-check, build, and launch
npm install
npm test        # 13 test files · 74/74 automated unit, security, MCP & agent tests
npm run lint    # tsc --noEmit
npm run build   # Vite SPA production bundle -> dist/
npm start       # Serves API + /mcp + dist/ on PORT (default 3000)

# 4. Run end-to-end M6 evaluation (>= 25 intents)
npm run eval -- --base-url http://127.0.0.1:3000 --limit 25 --delay-ms 2500
```

| Variable | Required | Default / Purpose |
| --- | --- | --- |
| `DATABASE_URL` | Yes | PostgreSQL connection string (Neon free tier or local Docker) |
| `PORT` | No | `3000` (`server.ts` HTTP listener) |
| `SIM_SPEED` | No | `1` (order lifecycle simulator speed multiplier) |
| `DATA_DIR` | No | `data/twiggy_genie_v1` (dataset path) |
| `GEMINI_API_KEY` / `GEMINI_MODEL` | Recommended | Primary free LLM (`gemini-3.5-flash-lite`) |
| `GROQ_API_KEY` / `GROQ_MODEL` | Recommended | Secondary failover (`openai/gpt-oss-120b`) |
| `OPENROUTER_API_KEY` / `OPENROUTER_MODEL` | Optional | Tertiary failover (`openrouter/free`) |
| `OLLAMA_BASE_URL` / `OLLAMA_MODEL` / `OLLAMA_ENABLED` | Optional | Local LLM failover (`http://localhost:11434`, `qwen3:8b`) |
| `APP_URL` | Optional | Public origin URL used in OpenRouter headers & docs |

---

## Project Structure

- [`server.ts`](server.ts) — Unified Node entrypoint (Hono API, `/mcp`, startup seed + cleanup, Vite dev / `dist/` static prod)
- [`src/server/`](src/server/) — App factory, Drizzle 12-table Postgres schema & seed, `TwiggyDomainService` + deterministic guardrails, `/mcp` Streamable HTTP server, Genie agent & failover, REST/SSE/Group/Geocode routes
- [`src/client/`](src/client/) — React 19 Kitchen Pass UI (`LandingPage`, `AuthPages`, `ProfilePage`, `ChatPage`, `OrdersPage`, `ConnectPage`, `GroupOrderPage`, `Ticket`, `ConfirmStub`, `Tiffin`)
- [`src/eval/`](src/eval/) — M6 evaluation harness & independent raw-dataset violation checker
- [`tests/`](tests/) — Phases 0–5 Vitest suites (`74/74` passing)
- [`docs/`](docs/) — [`ARCHITECTURE.md`](docs/ARCHITECTURE.md), [`DATA_PROFILE.md`](docs/DATA_PROFILE.md), and walkthrough media in [`docs/assets/`](docs/assets/)
- [`eval-results/`](eval-results/) — Latest reproducible M6 eval metrics ([`latest.md`](eval-results/latest.md), [`latest.json`](eval-results/latest.json))
- [`PROGRESS.md`](PROGRESS.md) · [`COSTS.md`](COSTS.md) — Milestone tracker and ₹0 infrastructure ledger
