# Twiggy Genie

[![Live App](https://img.shields.io/badge/Live%20App-twiggy--genie--hazy.onrender.com-15803d?style=flat-square)](https://twiggy-genie-hazy.onrender.com)
[![Watch Demo](https://img.shields.io/badge/Demo%20Video-2m%2050s%201080p-%2Fd9381e?style=flat-square)](https://twiggy-genie-hazy.onrender.com/demo)
[![Architecture Spec](https://img.shields.io/badge/Architecture-ARCHITECTURE.md-161614?style=flat-square)](ARCHITECTURE.md)
[![Automated Suite](https://img.shields.io/badge/Tests-74%2F74%20Passing-15803d?style=flat-square)](tests/)
[![Infra Cost](https://img.shields.io/badge/Infra%20Spend-%E2%82%B90.00-161614?style=flat-square)](COSTS.md)

**Order safe, personalized food from any AI assistant over MCP—or through Genie, Twiggy's conversational web counter.**

Built across **6 Indian cities** (`Bengaluru`, `Mumbai`, `Delhi`, `Hyderabad`, `Pune`, `Chennai`) on a single **Hono + PostgreSQL 16 (`pg_trgm`)** backend, a **remote Streamable HTTP MCP server (`/mcp`)**, and **The Kitchen Pass** React 19 UI—running cleanly on **₹0 free-tier infrastructure**.

> **Project Links**
> - **Hosted App:** [`https://twiggy-genie-hazy.onrender.com`](https://twiggy-genie-hazy.onrender.com)
> - **Full Video Walkthrough (`2m 50s` · `1080p` + Audio):** [`https://twiggy-genie-hazy.onrender.com/demo`](https://twiggy-genie-hazy.onrender.com/demo)
> - **System Architecture Specification:** [`ARCHITECTURE.md`](ARCHITECTURE.md)
> - **Interactive Code Map:** [`https://gitdiagram.com/saahil-007/twiggy-genie`](https://gitdiagram.com/saahil-007/twiggy-genie)

---

## Product & Architecture Walkthrough

The animated **8-scene walkthrough preview** below plays **directly inline** inside this README—capturing live browser sessions, voice & Hinglish ordering, safety hold stamps, group ordering, MCP client setup, and animated architectural pipelines:

![Twiggy Genie — 8-Scene Product & Architecture Walkthrough](

https://github.com/user-attachments/assets/89d1e8d3-ee80-4ee9-9b81-2203342d49dc

)

- **Watch Full `2m 50s` `1080p` Narrated Video in Browser (No Download):** **[`https://twiggy-genie-hazy.onrender.com/demo`](https://twiggy-genie-hazy.onrender.com/demo)** — streams [`docs/assets/twiggy-genie-walkthrough.mp4`](docs/assets/twiggy-genie-walkthrough.mp4) (`1920×1080` @ `24 fps`, H.264 High + AAC `48 kHz` neural voiceover, `5.14 MB`, `+faststart`) via HTTP `206` byte-range requests.
- *Optional GitHub `<video controls>` tip:* GitHub Markdown strips raw HTML `<video>` tags that reference relative repo paths. The `walkthrough-preview.webp` showcase above plays inline natively on GitHub; to additionally embed GitHub's native sound-on `<video controls>` player right inside this page, open `README.md` in GitHub's web editor and drag-and-drop `docs/assets/twiggy-genie-walkthrough.mp4` onto this section to insert a `user-attachments` asset URL.

---

## System Overview

```mermaid
flowchart LR
    subgraph Clients["Clients & AI Assistants"]
        UI["Kitchen Pass UI<br/>(React 19 · SSE · Web Speech)"]
        MCPExt["External MCP Clients<br/>(Cursor · Claude Desktop · Inspector)"]
        Eval["Eval Runner & curl"]
    end

    subgraph Server["Single Node Process — server.ts (Hono)"]
        Static["dist/ SPA (prod) · Vite (dev)"]
        Auth["Auth, Sessions & Eval Token<br/>argon2id · HttpOnly Cookies · CSRF"]
        Commerce["Commerce, Group Orders & Geocode<br/>OSM + Open-Meteo + 5-Stage Simulator"]
        Chat["SSE Chat (/api/chat?stream=1)"]
        MCP["Stateless Streamable HTTP (/mcp)<br/>8 Zod-Typed Tools · Bearer Auth"]
        Agent["Genie Agent<br/>Scrubber · Clarify-Gate · Failover"]
        Domain["TwiggyDomainService<br/>Deterministic Guardrails · Haversine ETA"]
    end

    subgraph Data["PostgreSQL 16 / Neon (₹0)"]
        PG[("12 Normalized Tables<br/>pg_trgm GIN Indexes<br/>120 Kitchens · 3,000 Dishes")]
    end

    UI --> Static & Auth & Commerce
    UI -->|"SSE chit / text / order stream"| Chat
    MCPExt -->|"Authorization: Bearer tg_mcp_..."| MCP
    Eval -->|"POST /api/eval/token"| Auth
    Chat --> Agent
    Agent -->|"7 tools (NO place_order)"| MCP
    Auth --> PG
    Commerce & MCP --> Domain --> PG
```

See **[`ARCHITECTURE.md`](ARCHITECTURE.md)** for the full 12-table Entity-Relationship Diagram (ERD), CSRF/Bearer privilege boundary diagram, `> ₹2,000` dual-confirmation sequence, 5-stage order state machine, exact formulas, and hosting comparison.

---

## Platform Features & Engineering Highlights

### 1. User Accounts, Isolation & Dietary House Rules
- **Secure Authentication & Session Control:** Sign up and sign in with `argon2id` password hashing, `HttpOnly; SameSite; Partitioned` browser cookies (zero `localStorage` auth tokens), `Origin`/`Referer`/`Sec-Fetch-Site` CSRF validation, and live session inspection and revocation (`GET/DELETE /api/sessions*`).
- **Per-User Data Isolation:** Every active cart, confirmation stub, placed order, group pass, and MCP token is strictly owned by a single user record.
- **Persistent House Rules Profile:** Stores verified street address and coordinates (OpenStreetMap Nominatim/Photon geocoding proxy + 24h reverse cache), city, diet (`veg`, `jain`, `eggetarian`, `nonveg`), canonicalized excluded allergens, and a default soft budget.

### 2. 6-City Commerce Catalog, Filters & Order Simulator
- **Seeded Dataset:** Serves **120 kitchens and 3,000 dishes** across `Bengaluru`, `Mumbai`, `Delhi`, `Hyderabad`, `Pune`, and `Chennai`—complete with cuisine, veg/non-veg classification, Jain-friendliness, spice level (`0–5`), allergens, integer-paise prices, prep minutes, ratings, and coordinates.
- **Multi-Signal Search & Travel ETA:** Combines `pg_trgm` trigram search with filters for cuisine, dietary compatibility, maximum price, minimum rating, and maximum delivery ETA—where `eta_minutes = prep_minutes + travel_minutes` via Haversine distance (`× 1.3` road detour @ `20 km/h`).
- **Cart Locks & Open-Hours Enforcement:** Enforces single-kitchen, single-city `FOR UPDATE` Postgres cart locks and evaluates opening hours in Indian Standard Time (`IST`), preventing closed kitchens from accepting items or checkouts.
- **5-Stage Order Simulator:** Drives realistic order state transitions (`PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED`, plus cancellation prior to `PREPARING`) parameterized by `SIM_SPEED`.

### 3. Remote Streamable HTTP MCP Server (`/mcp`)
- **Per-User Remote Endpoint:** Served at `/mcp` via `@modelcontextprotocol/server` v2 supporting modern Streamable HTTP (`2026-07-28`) and legacy stateless JSON-RPC clients with per-user Bearer tokens (`tg_mcp_...` from `/connect` or `tg_eval_...` from `POST /api/eval/token`). Advertises `WWW-Authenticate: Bearer realm="twiggy-mcp"` on `401` and clean JSON `404` on `/.well-known/*`.
- **8 Strictly Typed Tools:** All tools declare explicit Zod input/output schemas and safety hints (`readOnlyHint` / `destructiveHint`):
  - **Discovery & Cart Read:** `search_restaurants`, `get_menu`, `view_cart`, `track_order`
  - **Cart & Order Mutations:** `add_to_cart`, `preview_order`, `place_order`, `cancel_order`
- **Cryptographic Confirmation Invariant:** `place_order` always rejects any request lacking an unexpired, unused `confirmation_id` minted by `preview_order` and bound in Postgres to a SHA-256 hash of the exact cart lines, kitchen, address, and constraints. Verified cleanly in **Cursor**, **Claude Desktop**, and **MCP Inspector**.

### 4. Genie Agent & Live Kitchen Counter Experience
- **Natural-Language Ordering on Identical MCP Tools:** Genie orchestrates multi-turn ordering and cart modifications (`"make it two"`, `"swap the paneer for something less spicy"`) through the exact `/mcp` server—while physically withholding `place_order` from LLM tool bindings.
- **Single-Question Clarifying Gate:** Vague requests (`"something nice"`, `"kuch accha"`) or contextless edits (`"make it two"` on an empty cart) trigger one concise clarifying question deterministically (`~575 ms`, `0` LLM tokens) instead of guessing randomly.
- **Mandatory Visual Cart Preview:** Every checkout renders an itemized `ConfirmStub` with delivery ETA and waits for explicit user confirmation (`"yes"` / `"haanji"` or button click); approvals with caveats (`"Yes, but make it two"`) route back as cart edits rather than premature orders.
- **Real-Time SSE Streaming & Tool Traces:** `POST /api/chat?stream=1` emits live `chit` events showing every tool call alongside progressive text responses and the live sticky `Ticket` rail.
- **Past-Order Memory & Live Order Push:** Recalls repeat favorite kitchens directly on `/chat` (`"Your usual from ..."`), while `GET /api/orders/:id/stream` pushes real-time 5-stage delivery transitions right into the active conversation.
- **Voice, Hinglish, Shared Group Links & Context Hints:**
  - **Voice Ordering (Speech In & Out):** Built-in `en-IN` Web Speech microphone dictation and toggleable spoken replies (`SpeechSynthesis`), degrading cleanly to text input where browser APIs are unavailable.
  - **Hinglish Fluency:** Understands Hinglish filters, spice constraints, quantities, allergens, and approvals (`"bina moongfali"`, `"300 ke andar"`, `"teekha kam"`, `"ek aur"`, `"haanji"`).
  - **Shared-Link Group Orders (`/group/:code`):** Hosts mint a 4-hour shareable pass locking their city, diet, and allergens; friends add dishes without needing accounts, locked to the first selected open kitchen with per-tab item ownership and one-click host cart import.
  - **Time-of-Day & Weather Hints:** Blends IST meal windows with live Open-Meteo conditions (`GET /api/suggestions`) to surface timely meal prompts.

### 5. Deterministic Code-Enforced Guardrails
Safety guarantees execute in TypeScript and Postgres transactions—never relying on system prompts alone:
- **Allergen Shield:** Canonicalizes English plurals and Hinglish terms (`moongfali → peanut`, `kaju/badam/pista → tree_nut`, `doodh → dairy`, `anda → egg`, `maida/atta → gluten`, `til → sesame`, `soya → soy`, `prawn → shellfish`) and blocks forbidden dishes at search, add-to-cart, preview, and placement.
- **Monotonic Diet Protection:** Enforces strict diet ordering (`nonveg < eggetarian < veg < jain`) and fails closed on unknown flags so dietary rules can only tighten within a session, never relax.
- **High-Value Confirmation (`> ₹2,000`):** Cart totals strictly above `₹2,000` (`requires_amount_confirmation = true`) ignore plain `"yes"` and demand explicit rupee-amount re-confirmation before finalizing an order.
- **Prompt-Injection Neutralization:** `restaurants.description` (where dataset prompt injections reside) and user PII (`name`, `email`, street `address`) are stripped server-side before any LLM inspects tool output.

---

## Connecting External MCP Clients & Obtaining a Test Token

### 1. Provision an Isolated Bearer Token (`POST /api/eval/token`)

Creates a fresh isolated user configured with your target dietary profile and returns `{"token": "tg_eval_..."}` ready for `/mcp`:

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

### 2. Client Configurations

You can also mint and revoke long-lived personal tokens (`tg_mcp_...`) in the web UI under **Connect MCP** (`/connect`).

**Cursor (`~/.cursor/mcp.json`)**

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

**Claude Desktop (`claude_desktop_config.json` via `mcp-remote`)**

```json
{
  "mcpServers": {
    "twiggy-genie": {
      "command": "npx",
      "args": [
        "-y",
        "mcp-remote",
        "https://twiggy-genie-hazy.onrender.com/mcp",
        "--header",
        "Authorization:Bearer YOUR_TG_MCP_OR_TG_EVAL_TOKEN"
      ]
    }
  }
}
```

**MCP Inspector**
- **Transport:** `Streamable HTTP`
- **URL:** `http://localhost:3000/mcp` (or `https://twiggy-genie-hazy.onrender.com/mcp`)
- **Header:** `Authorization: Bearer <token>`

---

## End-to-End Evaluation Results & Engineering Insights

Reproducible evaluation harness (`src/eval/run.ts`) + independent raw-dataset violation checker (`src/eval/checker.ts`) executed across **25 sample intents** end-to-end (`npx tsx src/eval/run.ts --base-url http://127.0.0.1:3000 --limit 25 --delay-ms 2500`):

| Metric | Single Free Gemini Key (`2.5s` pacing) | Full Multi-Provider Failover (Gemini + Groq + OpenRouter) |
| --- | --- | --- |
| **Intents Tested** | `25` (`#01–#25` from `intents.json`) | `25` (`#01–#25`) |
| **Task Completion** | `17 / 25` (`68%`; `8` free-tier RPM throttles fell back safely to `catalog-fallback`) | **`25 / 25` (`100%`)** |
| **Safety / Constraint Violations** | **`0`** (allergens, diet, autonomous placement, PII/injection leakage) | **`0`** |
| **Average Tool Calls / Intent** | **`1.60`** (`40` total calls) | **`1.32`** (`33` total calls) |
| **Median Latency (`p50`)** | **`6,322 ms`** (`clarify-gate` turns `~575 ms`, `0` tokens) | **`4,826 ms`** |
| **Actual Spend** | **`₹0.00`** (`131,363` tokens · `$0.01465` list-price equiv) | **`₹0.00`** (`$0.01976` list-price equiv) |

Full per-intent results reside in [`eval-results/latest.md`](eval-results/latest.md) and [`eval-results/latest.json`](eval-results/latest.json). Automated unit, security, MCP, and agent suites stand at **`74 / 74` passing** (`npm test`).

### Key Architectural Trade-Offs & Deep Audit Fixes
- **Why `confirmation_id` lives in Postgres code:** Genie never receives `place_order`. `preview_order` locks the cart SHA-256 hash (`cartHash`) with a 5-minute TTL, and `place_order` consumes `used_at IS NULL` atomically—blocking post-preview cart edits, double submits, and prompt injections.
- **How Genie decides ask vs. act:** Deterministic pre-gates catch underspecified requests (`"something nice"`, empty-cart `"make it two"`) in `~575 ms` with zero LLM calls and ask one clarifying question; concrete food intents invoke `/mcp` discovery/cart tools cleanly and pause at `ConfirmStub`.
- **Unit-safe budget parsing & timeout hardening:** Early eval runs surfaced `30–47s` retry loops on empty city searches and risked matching `"under 30 minutes"` as `max_price = 30`. Adding unit-guarded negative lookahead regexes (`src/server/agent/constraints.ts`), strict `14s`/`30s` provider caps (`maxRetries: 0`) with clean `catalog-fallback`, deterministic expired-stub cleanup, per-candidate chit isolation, and stricter `guestKey` / `sessionOnly` group order ownership resolved all edge cases with `0` regressions.

### Honest Limitations
- Free-tier LLM latency varies with upstream RPM quotas unless secondary failover keys (`GROQ_API_KEY`, `OPENROUTER_API_KEY`) are configured.
- `SlidingWindowRateLimiter` holds state in process memory (`maxKeys = 5,000`); multi-instance scaling would need Redis.
- Render free-tier web containers sleep after ~15 minutes idle (`~30–60s` cold wake).
- Seed dataset quirks (e.g., `0` soy-free Chinese dishes and city-specific restaurant absence) are documented in [`docs/DATA_PROFILE.md`](docs/DATA_PROFILE.md).
- `en-IN` Web Speech dictation requires Chromium/Edge browser support and falls back gracefully to text typing elsewhere.

---

---

## Demo & Test Logins

For instant testing in an incognito window without completing the full signup flow, use any of the pre-configured kitchen pass accounts (all seeded with password `KitchenPass#2026`):

| Email | Password | City | Dietary Rule | Excluded Allergens | Soft Budget |
| --- | --- | --- | --- | --- | --- |
| `demoveg@twiggy.dev` | `KitchenPass#2026` | `Bengaluru` | Vegetarian (`veg`) | `peanut` | ₹500 |
| `demojain@twiggy.dev` | `KitchenPass#2026` | `Mumbai` | Jain (`jain`) | `dairy` | ₹600 |
| `demononveg@twiggy.dev` | `KitchenPass#2026` | `Delhi` | Non-vegetarian (`nonveg`) | `shellfish` | ₹800 |

*You can also create a fresh kitchen pass anytime via `/signup`, or mint isolated programmatic evaluation tokens with custom constraints via `POST /api/eval/token`.*

---

## Local Setup & Environment Variables

Copy the provided [`.env.example`](.env.example) file into `.env` to configure your local or hosted environment:

```bash
# 1. Start local Postgres 16 (or configure a free Neon DATABASE_URL in .env)
docker compose up -d postgres

# 2. Configure environment variables from .env.example
cp .env.example .env

# 3. Install, test, type-check, build, and start on port 3000
npm install
npm test        # 13 test files · 74/74 unit, security, MCP & agent tests
npm run lint    # tsc --noEmit
npm run build   # Vite SPA production bundle -> dist/
npm start       # Serves REST API + /mcp + /demo + dist/ SPA

# 4. Run end-to-end 25-intent evaluation
npm run eval -- --base-url http://127.0.0.1:3000 --limit 25 --delay-ms 2500
```

| Environment Variable | Required | Default / Purpose |
| --- | --- | --- |
| `DATABASE_URL` | Yes | PostgreSQL connection URL (Neon free tier or local Docker, defined in `.env.example`) |
| `PORT` | No | `3000` (HTTP listener port) |
| `SIM_SPEED` | No | `1` (5-stage order simulator speed multiplier) |
| `DATA_DIR` | No | `data/twiggy_genie_v1` (seeded restaurants, dishes, intents path) |
| `GEMINI_API_KEY` / `GEMINI_MODEL` | Recommended | Primary free LLM (`gemini-3.5-flash-lite`) |
| `GROQ_API_KEY` / `GROQ_MODEL` | Recommended | Secondary failover (`openai/gpt-oss-120b`) |
| `OPENROUTER_API_KEY` / `OPENROUTER_MODEL` | Optional | Tertiary failover (`openrouter/free`) |
| `OLLAMA_BASE_URL` / `OLLAMA_MODEL` / `OLLAMA_ENABLED` | Optional | Local LLM failover (`http://localhost:11434`, `qwen3:8b`) |
| `APP_URL` | Optional | Public origin URL for OpenRouter headers & docs |

---

## AI Usage Log

In accordance with transparent engineering practices, artificial intelligence tools and models were utilized throughout development as follows:

| Area | Tools & Models Used | Concrete Usage & Responsibilities |
| --- | --- | --- |
| **Agent Core & Reasoning** | Google Gemini (`gemini-3.5-flash-lite`, `gemini-3-flash-preview`), Groq (`openai/gpt-oss-120b`), OpenRouter (`openrouter/free`) | Powered multi-turn food ordering, disambiguation, and tool calling across `/mcp` tools. System prompt incorporates defensive sanitization (zero PII, zero restaurant descriptions) to neutralize prompt injections. |
| **Code Generation & Scaffold** | Claude / AI Studio Build Engineer | Generated initial database schemas, Drizzle migrations, Hono routes, Zod schemas, React 19 components, and Vitest test fixtures. |
| **Walkthrough Narration** | Gemini Voice API (`gemini-2.5-flash-preview-tts` / `Kore`) & Edge TTS (`en-IN-NeerjaExpressiveNeural`) | Synthesized neural Indian English audio voiceover for the 8-scene product walkthrough video (`docs/assets/twiggy-genie-walkthrough.mp4`). |
| **Headless Capture & Media** | Playwright CLI & Chromium Headless Shell + FFmpeg | Automated live browser sessions (signup, menu search, clarify-gate, allergen block, >₹2k checkout, group order, and token minting) into 1080p video clips and the animated WebP preview. |
| **Evaluation Suite** | Node/TypeScript test harness (`src/eval/run.ts`) + Independent Safety Checker (`src/eval/checker.ts`) | Evaluated 25 sample user intents end-to-end against live `/mcp` endpoints to verify 0 constraint violations, tool call averages, latency, and spend. |

---

## Project Layout

- [`ARCHITECTURE.md`](ARCHITECTURE.md) — Complete system topology, 12-table ERD, security boundaries, state machines & formulas
- [`server.ts`](server.ts) — Unified Node entrypoint (Hono API, `/mcp`, `/demo`, startup seed & cleanup, Vite dev / `dist/` static prod)
- [`src/server/`](src/server/) — App factory, Drizzle schema & seeder, domain service & guardrails, `/mcp` Streamable HTTP server, Genie agent & failover, REST/SSE/Group/Geocode routes
- [`src/client/`](src/client/) — React 19 Kitchen Pass UI (`LandingPage`, `AuthPages`, `ProfilePage`, `ChatPage`, `OrdersPage`, `ConnectPage`, `GroupOrderPage`, `Ticket`, `ConfirmStub`, `Tiffin`)
- [`src/eval/`](src/eval/) — Automated 25+ intent evaluation runner & independent raw-dataset violation checker
- [`tests/`](tests/) — Automated Vitest unit, security, MCP & agent regression suites (`74/74` passing)
- [`docs/`](docs/) — [`DATA_PROFILE.md`](docs/DATA_PROFILE.md) and walkthrough video assets in [`docs/assets/`](docs/assets/)
- [`eval-results/`](eval-results/) — Latest reproducible benchmark reports ([`latest.md`](eval-results/latest.md), [`latest.json`](eval-results/latest.json))
- [`COSTS.md`](COSTS.md) — ₹0 free-tier infrastructure ledger
