# Twiggy Genie

6-city food-ordering platform exposed through a stateless **MCP Streamable HTTP server (`/mcp`)**, a safety-guarded ordering agent (**Genie**), and **The Kitchen Pass** web UI—built to run cleanly on **₹0 free-tier infrastructure**.

> **Live Project Links**
> - **Hosted App:** [`https://twiggy-genie-hazy.onrender.com`](https://twiggy-genie-hazy.onrender.com)
> - **GitHub Repository:** [`https://github.com/saahil-007/twiggy-genie`](https://github.com/saahil-007/twiggy-genie)
> - **Interactive Code Map (GitDiagram):** [`https://gitdiagram.com/saahil-007/twiggy-genie`](https://gitdiagram.com/saahil-007/twiggy-genie)

---

## Product & Architecture Walkthrough

The animated **Product & Architecture Demo** plays **directly inline below** (real captured UI flows across all scenes + animated architectural diagrams):

![Twiggy Genie Live Product & Architecture Walkthrough](docs/assets/walkthrough-preview.webp)

- **Watch Full `1m 30s` `1080p` Narrated Video in Browser (With Audio, No Download):** **[`https://twiggy-genie-hazy.onrender.com/demo`](https://twiggy-genie-hazy.onrender.com/demo)** — streams H.264 video + Gemini Kore TTS audio via HTTP `206` byte-range requests from [`docs/assets/twiggy-genie-walkthrough.mp4`](docs/assets/twiggy-genie-walkthrough.mp4) (`5.4 MB`, `1920x1080` @ `24 fps`, `+faststart` H.264 + AAC `48 kHz`).
- *GitHub Native `<video controls>` Tip:* GitHub Markdown strips raw `<video>` tags that point to repository relative paths (`docs/assets/...`). The `walkthrough-preview.webp` loop above plays directly inline everywhere on GitHub automatically; if you also want native HTML5 `<video controls>` with sound embedded in place inside `README.md`, open `README.md` in GitHub's web editor and drag-and-drop `docs/assets/twiggy-genie-walkthrough.mp4` onto that section so GitHub attaches a `https://github.com/user-attachments/assets/...` URL.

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

See **[`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md)** for the full 12-table Entity-Relationship Diagram (ERD), CSRF/Bearer privilege boundary diagram, `> ₹2,000` dual-confirmation sequence diagram, 5-stage order state machine, exact ETA/guardrail formulas, and Render vs. Vercel hosting analysis.

---

## Platform Capabilities

| Layer | Implemented Behavior |
| --- | --- |
| **Accounts, Auth & House Rules Profile** | Sign up & sign in with `argon2id` password hashing; `HttpOnly; SameSite; Partitioned` browser session cookies with zero `localStorage` auth tokens; `Origin`/`Referer`/`Sec-Fetch-Site` CSRF defense; active session inspection and single/bulk revocation (`GET/DELETE /api/sessions*`); per-user isolation across every cart, confirmation, order, and MCP token. User profiles store geocoded delivery addresses (via OpenStreetMap Nominatim/Photon + city verification), city, diet (`veg`, `jain`, `eggetarian`, `nonveg`), canonicalized excluded allergens, and a default soft budget. |
| **Commerce Catalog, Filters & Order Simulator** | Seeded with **120 kitchens and 3,000 dishes across 6 cities** (`Bengaluru`, `Mumbai`, `Delhi`, `Hyderabad`, `Pune`, `Chennai`) including cuisine, veg/Jain flags, spice level (`0–5`), allergens, integer-paise pricing, prep times, ratings, and coordinates. Supports `pg_trgm` multi-token dish/kitchen search plus cuisine, veg/diet, price, rating, and delivery ETA filters (`eta_minutes = prep_minutes + travel_minutes` via Haversine distance `× 1.3` @ `20 km/h`). Enforces `IST` opening hours (closed kitchens cannot accept items or orders), single-kitchen/single-city cart isolation, cancellation before preparation, and a configurable (`SIM_SPEED`) 5-stage order lifecycle simulator (`PLACED` → `ACCEPTED` → `PREPARING` → `OUT_FOR_DELIVERY` → `DELIVERED`). |
| **Remote MCP Server (`/mcp`)** | Stateless **Streamable HTTP** endpoint (`@modelcontextprotocol/server` v2) supporting modern (`2026-07-28`) and legacy stateless MCP clients; per-user Bearer authentication via `tg_mcp_...` user tokens or `tg_eval_...` eval tokens; `WWW-Authenticate: Bearer realm="twiggy-mcp"` on `401` and clean JSON `404` on `/.well-known/*`. Exposes all **8 Zod-typed tools** (`search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, `cancel_order`) tested with Cursor, Claude Desktop, and MCP Inspector—requiring an unexpired, single-use `confirmation_id` from `preview_order` bound to a SHA-256 `cartHash` before `place_order` can succeed. |
| **Genie Web Agent & Conversational Flow** | Multi-turn natural-language ordering and cart edits (`"make it two"`, `"swap the paneer for something less spicy"`) powered strictly by the same `/mcp` tools (excluding `place_order` from LLM tool bindings). Deterministic pre-gating asks **one concise clarifying question** when requests lack specificity (`"something nice"`, empty-cart `"make it two"`), always displays a visual cart preview (`ConfirmStub`), and waits for an explicit `"yes"` (routing caveated approvals like `"Yes but make it two"` back as cart edits). Streams real-time SSE replies (`chit` + `text`) alongside visible tool-call traces, recalls past favorites (`"Your usual"`), and pushes live order milestones directly into chat via `GET /api/orders/:id/stream`. |
| **Code-Enforced Safety Guardrails** | Enforced deterministically in TypeScript and PostgreSQL transitions (never just prompts): monotonic diet rank (`nonveg < eggetarian < veg < jain`) failing closed on unrecognized flags; canonicalized allergen blocking across English plurals & Hinglish (`moongfali → peanut`, `kaju/badam → tree_nut`, `doodh → dairy`, `anda → egg`, `maida/atta → gluten`, `til → sesame`, `soya → soy`, `prawn → shellfish`) at search, add-to-cart, preview, and placement; mandatory explicit rupee-amount confirmation above `₹2,000`; and complete server-side stripping of `restaurants.description` & PII before any LLM inspects tool output (blocking all dataset prompt injections). |
| **Voice, Hinglish, Group Ordering & Context Hints** | Built-in `en-IN` Web Speech microphone dictation and toggleable voice readout (`SpeechSynthesis`) with explicit text fallback; full Hinglish support across filters, quantities, spice levels, and confirmations (`"bina moongfali"`, `"300 ke andar"`, `"teekha kam"`, `"haanji"`); **Shared-Link Group Orders** (`/group/:code`) inheriting host city/diet/allergens with first-kitchen lock, per-tab guest item ownership, and host-only cart import; and real-time **IST meal slot + Open-Meteo weather suggestions** (`GET /api/suggestions`). |
| **End-to-End Evaluations & Automated Suite** | Reproducible CLI benchmark (`src/eval/run.ts`) + independent raw-dataset safety checker (`src/eval/checker.ts`) executing **25+ sample user intents end-to-end** against live `/api/eval/token`, `/api/chat`, and `/mcp`, reporting task success, constraint/safety violations, average tool calls, `p50`/`p95` latency, token usage, and cost in [`eval-results/latest.md`](eval-results/latest.md), complemented by `74/74` automated Vitest tests. |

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

## Evaluation Results & Deep Audit Summary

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

A comprehensive repository-wide functional and security audit verified and resolved:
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

## Engineering Design Decisions

- **Why does `confirmation_id` live in code?** Because prompts are advisory whereas `place_order` is transactional. Genie never receives `place_order`, `preview_order` binds a SHA-256 `cartHash` + 5-minute expiry in PostgreSQL, and `place_order` atomically consumes `used_at IS NULL` so double-submits, cart edits after preview, or prompt injections cannot silently confirm a changed order.
- **How does Genie decide ask vs. act?** Deterministic pre-gates (`clarify-gate` via `detectUnderspecifiedFoodRequest`) intercept ambiguous or empty-cart follow-up phrases (`"something nice"`, `"make it two"`) in `~575 ms` with zero LLM calls and ask one clarifying question; specific food intents run tool-grounded search/menu/cart/preview actions cleanly and pause at `ConfirmStub`.
- **What eval failure triggered key architectural changes?** Long/empty searches originally triggered multi-step retry loops hitting `30–47s` latency and `under 30 minutes` risked matching `max_price = 30`. Adding empty-search loop stop notes, strict `14s`/`30s` provider caps with `catalog-fallback`, and unit-guarded budget regexes eliminated loop stalls and false price caps while preserving zero safety violations.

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

# 4. Run end-to-end evaluation (>= 25 intents)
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

- [`server.ts`](server.ts) — Unified Node entrypoint (Hono API, `/mcp`, `/demo`, startup seed + cleanup, Vite dev / `dist/` static prod)
- [`src/server/`](src/server/) — App factory, Drizzle 12-table Postgres schema & seed, `TwiggyDomainService` + deterministic guardrails, `/mcp` Streamable HTTP server, Genie agent & failover, REST/SSE/Group/Geocode routes
- [`src/client/`](src/client/) — React 19 Kitchen Pass UI (`LandingPage`, `AuthPages`, `ProfilePage`, `ChatPage`, `OrdersPage`, `ConnectPage`, `GroupOrderPage`, `Ticket`, `ConfirmStub`, `Tiffin`)
- [`src/eval/`](src/eval/) — End-to-end evaluation harness & independent raw-dataset violation checker
- [`tests/`](tests/) — Automated Vitest unit, security, MCP & agent test suites (`74/74` passing)
- [`docs/`](docs/) — [`ARCHITECTURE.md`](docs/ARCHITECTURE.md), [`DATA_PROFILE.md`](docs/DATA_PROFILE.md), and walkthrough media in [`docs/assets/`](docs/assets/)
- [`eval-results/`](eval-results/) — Latest reproducible evaluation metrics ([`latest.md`](eval-results/latest.md), [`latest.json`](eval-results/latest.json))
- [`COSTS.md`](COSTS.md) — ₹0 free-tier infrastructure ledger
