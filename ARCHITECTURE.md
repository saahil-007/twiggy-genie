# Twiggy Genie — System Architecture & Technical Specification

[![Live App](https://img.shields.io/badge/Live%20App-twiggy--genie--hazy.onrender.com-15803d?style=flat-square)](https://twiggy-genie-hazy.onrender.com)
[![GitDiagram](https://img.shields.io/badge/Interactive%20Code%20Map-GitDiagram-161614?style=flat-square)](https://gitdiagram.com/saahil-007/twiggy-genie)
[![PostgreSQL 16](https://img.shields.io/badge/Database-PostgreSQL%2016%20%2B%20pg__trgm-161614?style=flat-square)](src/server/db/schema.ts)
[![MCP Protocol](https://img.shields.io/badge/MCP-Streamable%20HTTP%20(%2Fmcp)-d9381e?style=flat-square)](src/server/mcp/server.ts)

**Twiggy Genie** is an AI-native food ordering platform built as a single unified Node/Hono service combining three tightly coupled layers:

1. **Twiggy Commerce & Identity Domain (`src/server/domain/*`)** — Per-user accounts, dietary house rules, 6-city restaurant/menu catalog (`120` kitchens, `3,000` dishes), travel-aware ETA calculation, transactional carts, shared group passes, cryptographic checkout confirmations, and a time-driven 5-stage order simulator backed by PostgreSQL.
2. **Remote Streamable HTTP MCP Server (`/mcp`, `src/server/mcp/server.ts`)** — Authenticated per user via Bearer tokens (`tg_mcp_...` or `tg_eval_...`), exposing 8 Zod-typed commerce tools usable directly by external assistants (**Cursor**, **Claude Desktop**, **MCP Inspector**) as well as Genie itself.
3. **Genie Agent & The Kitchen Pass Web UI (`src/server/agent/*`, `src/client/*`)** — A React 19 editorial web interface featuring SSE streaming tool chits, `en-IN` Web Speech voice ordering, Hinglish fluency, live order tracking pushed directly into chat, `"Your usual"` kitchen memory, and IST meal/weather hints.

---

## 1. End-to-End System Topology

```mermaid
flowchart TB
    subgraph Clients["Client & External Assistant Surface"]
        Web["Kitchen Pass Web SPA<br/>(React 19 · Vite · SSE · Web Speech)<br/>/, /chat, /orders, /profile, /connect, /group/:code"]
        ExtMCP["External MCP Assistants<br/>(Cursor · Claude Desktop · MCP Inspector)"]
        Eval["End-to-End Eval & Smoke Harness<br/>(src/eval/run.ts · src/eval/checker.ts · curl)"]
    end

    subgraph Runtime["Single Node Process — server.ts (Hono)"]
        direction TB
        HTTP["Hono App Factory (src/server/app.ts)<br/>Security Headers · Redacted Error Boundary · /.well-known 404 · /demo"]
        SPA["Static dist/ (prod) or Vite Middleware (dev)"]

        subgraph Endpoints["HTTP, SSE & Protocol Routes"]
            AuthR["Auth, Profile, Sessions & Eval Token<br/>(/api/auth/*, /api/sessions*, /api/tokens*, /api/eval/token)"]
            CommR["REST Commerce & Context Suggestions<br/>(/api/restaurants*, /api/cart*, /api/orders*, /api/suggestions)"]
            GeoR["Geocoding Proxy (/api/geocode*)<br/>Nominatim OSM -> Photon fallback + 24h reverse cache"]
            GrpR["Shared Group Orders (/api/group-orders*)<br/>Public guest menu/add + host-only cart import"]
            ChatR["Chat Endpoint (/api/chat?stream=1)<br/>SSE events: chit | text | error | done"]
            McpR["MCP Endpoint (POST/GET/DELETE /mcp)<br/>@modelcontextprotocol/server v2 (stateless Streamable HTTP)"]
        end

        subgraph Agent["Genie Ordering Agent (src/server/agent/*)"]
            Gates["Deterministic Pre/Post Gates<br/>clarify-gate · plain-yes vs. edit-yes · >₹2k amount confirm"]
            Scrub["PII & Description Scrubber<br/>Mask addresses/names · Strip restaurants.description"]
            Loop["MCP Tool Bridge (7 tools ONLY)<br/>Strict exclusion of place_order · 6-call turn limit"]
            Chain["Free LLM Failover Chain (providers.ts)<br/>14s per candidate · 30s turn budget · catalog-fallback"]
        end

        subgraph Domain["Core Commerce Domain (src/server/domain/*)"]
            Svc["TwiggyDomainService (service.ts)<br/>FOR UPDATE cart locks · Atomic checkout · Group sync"]
            Guard["Deterministic Guardrails (guardrails.ts)<br/>Monotonic diet · Hinglish/English allergens · Closed IST hours"]
            ETA["ETA & Geo Engine (eta.ts)<br/>Haversine * 1.3 road detour @ 20 km/h"]
            Sim["Order Simulator & Binding (orders.ts)<br/>5-stage lifecycle + SHA-256 cartHash confirmations"]
            AuthDom["Auth & Token Service (auth.ts)<br/>argon2id · SHA-256 hashed opaque tokens"]
        end
    end

    subgraph External["External & Persistence Infrastructure (₹0 Tier)"]
        PG[("PostgreSQL 16 / Neon<br/>12 tables · pg_trgm GIN indexes<br/>120 kitchens · 3,000 dishes")]
        LLMs["Google Gemini -> Groq -> OpenRouter -> Ollama"]
        OSM["OpenStreetMap Nominatim / Photon"]
        Meteo["Open-Meteo Weather API (15m cache, non-blocking)"]
    end

    Web --> SPA & AuthR & CommR & GeoR & GrpR
    Web -->|"SSE stream"| ChatR
    ExtMCP -->|"Authorization: Bearer tg_mcp_..."| McpR
    Eval -->|"POST /api/eval/token"| AuthR
    Eval -->|"POST /api/chat & /mcp"| ChatR

    HTTP --> AuthR & CommR & GeoR & GrpR & ChatR & McpR
    GeoR -.->|"In-flight dedup"| OSM
    CommR -.->|"Non-blocking hint"| Meteo

    ChatR --> Gates --> Scrub --> Loop
    Loop -->|"Loopback Streamable HTTP"| McpR
    Agent --> Chain -.->|"Sanitized context only"| LLMs

    AuthR --> AuthDom
    CommR & GrpR & McpR --> Svc
    Svc --> Guard & ETA & Sim
    AuthDom & Svc --> PG
```

---

## 2. Database Schema & Transactional Integrity (`src/server/db/schema.ts`)

All application state persists across **12 normalized PostgreSQL tables**, augmented by the `pg_trgm` extension with GIN trigram indexes on `restaurants.name`, `restaurants.cuisine`, and `dishes.name` provisioned idempotently during startup in `src/server/db/migrate.ts`.

```mermaid
erDiagram
    users ||--o{ auth_sessions : "authenticates (cascade)"
    users ||--o{ mcp_tokens : "owns (cascade)"
    users ||--o| carts : "owns 1 active cart (cascade)"
    users ||--o{ confirmations : "mints"
    users ||--o{ orders : "places"
    users ||--o{ group_orders : "hosts"

    restaurants ||--o{ dishes : "serves (cascade)"
    restaurants ||--o{ carts : "locks active kitchen"
    restaurants ||--o{ orders : "fulfills"
    restaurants ||--o{ group_orders : "locks first item kitchen"

    carts ||--o{ cart_items : "contains (cascade)"
    dishes ||--o{ cart_items : "references"

    confirmations ||--o| orders : "authorizes 1:1 (unique confirmation_id)"
    orders ||--o{ order_events : "records stage history (cascade)"

    group_orders ||--o{ group_order_items : "collects guest dishes (cascade)"
    dishes ||--o{ group_order_items : "references"

    users {
        text id PK
        text email UK
        text password_hash "argon2id"
        text address_text
        text city "Bengaluru | Mumbai | Delhi | Hyderabad | Pune | Chennai"
        real lat
        real lng
        text diet "veg | jain | eggetarian | nonveg"
        jsonb allergens "canonicalized string[]"
        integer budget_paise "nullable soft cap"
        boolean is_eval "TTL-purged test flag"
    }

    auth_sessions {
        text id PK
        text token_hash UK "SHA-256 of tgs_..."
        text user_id FK
        timestamp expires_at
        timestamp revoked_at
    }

    mcp_tokens {
        text id PK
        text user_id FK
        text label
        text token_prefix
        text token_hash UK "SHA-256 of tg_mcp_ / tg_eval_"
        timestamp revoked_at
    }

    restaurants {
        text id PK
        text name
        text city
        text cuisine
        real lat
        real lng
        text open_hours "IST range e.g. 10:00-23:00 or 18:00-02:00"
        boolean is_open
        real rating
        text description "NEVER sent to LLM prompts"
    }

    dishes {
        text id PK
        text restaurant_id FK
        text name
        text veg_type "veg | egg | nonveg"
        boolean jain_friendly
        integer spice_level "0..5"
        jsonb allergens
        integer price_paise
        integer prep_minutes
        real rating
    }

    carts {
        text user_id PK,FK
        text restaurant_id FK "nullable until first item"
        jsonb session_allergens "tighten-only additions"
    }

    confirmations {
        text id PK "cfm_..."
        text user_id FK
        text restaurant_id FK
        text cart_hash "SHA-256 snapshot"
        jsonb lines_snapshot
        integer total_paise
        boolean requires_amount_confirmation "total_paise > 200000"
        timestamp expires_at "5 minutes"
        timestamp used_at "atomic single-use lock"
        text order_id
    }

    orders {
        text id PK "ord_..."
        text user_id FK
        text restaurant_id FK
        text confirmation_id UK,FK
        jsonb lines_snapshot
        integer total_paise
        integer prep_minutes
        integer travel_minutes
        integer eta_minutes
        text status "PLACED..DELIVERED | CANCELLED"
    }

    group_orders {
        text id PK
        text share_code UK "grp_..."
        text host_user_id FK
        text city
        text restaurant_id FK
        text diet "host snapshot"
        jsonb allergens "host snapshot"
        text status "OPEN | IMPORTED | CLOSED"
        timestamp expires_at "4 hours"
    }

    group_order_items {
        serial id PK
        text group_order_id FK
        text guest_name
        text guest_key "SHA-256 per-tab ownership"
        text dish_id FK
        integer quantity
        integer unit_price_paise
    }
```

### Database Concurrency & Lifecycle Maintenance
- **Row-Level Cart Serialization:** Mutating Postgres transactions (`addToCart`, `updateCartItem`, `previewOrder`, `placeOrder`, `importGroupOrderToCart`) lock the caller's `carts` row (`SELECT ... FROM carts WHERE user_id = $1 FOR UPDATE`) so concurrent adds or duplicate confirm clicks serialize cleanly without race conditions.
- **Atomic Single-Use Confirmation Consumption:** `placeOrder` executes `UPDATE confirmations SET used_at = $now, order_id = $ordId WHERE id = $cfmId AND user_id = $uid AND used_at IS NULL AND expires_at >= $now` inside the same Postgres transaction—preventing double-submission or post-preview cart tampering even under 20-way concurrent requests.
- **Automatic Stale Purge (`src/server/db/cleanup.ts`):** Runs on boot and on an unref'd 15-minute timer to purge expired eval users (`> 2h`), revoked/expired `auth_sessions`, expired `confirmations`, and stale `group_orders`.

---

## 3. Authentication, CSRF & `/mcp` Security Boundaries

```mermaid
flowchart LR
    subgraph CookieAuth["Browser Session (Kitchen Pass Web UI)"]
        C1["argon2id Signup / Login"] -->|"Inserts tgs_... session"| C2["HttpOnly Cookie: tg_session<br/>HTTPS: SameSite=None; Secure; Partitioned<br/>HTTP: SameSite=Lax"]
        C2 -->|"POST / PATCH / DELETE"| CSRF["Origin / Referer / Sec-Fetch-Site Guard<br/>(403 CSRF_REJECTED on cross-site)"]
        CSRF --> SessionOnly["requireSessionAuth()"]
    end

    subgraph BearerAuth["Programmatic & External MCP Clients"]
        B1["Connect UI: tg_mcp_...<br/>Eval Provision: tg_eval_..."] -->|"Authorization: Bearer <token>"| TokRes["SHA-256 Token Hash Lookup<br/>Checks revoked_at IS NULL"]
        TokRes -->|"Authorized for"| MCP["POST /mcp · /api/chat · Commerce REST"]
        TokRes -.->|"403 FORBIDDEN on"| SessionOnly
    end

    subgraph SessionMgmt["Session-Only Management Endpoints"]
        SessionOnly --> S1["GET / DELETE /api/sessions*"]
        SessionOnly --> S2["GET / POST / DELETE /api/tokens*"]
        SessionOnly --> S3["PATCH /api/profile · POST /api/auth/logout"]
        SessionOnly --> S4["POST /api/group-orders · POST /import"]
    end
```

### MCP Endpoint Specification (`/mcp`)
- Served via `@modelcontextprotocol/server` v2 (`createMcpHandler(..., { legacy: 'stateless' })`), supporting both modern Streamable HTTP (`2026-07-28`) and legacy stateless JSON-RPC MCP transports across `POST`, `GET`, and `DELETE` on `/mcp`.
- Missing, malformed, or revoked Bearer tokens return HTTP `401` with `WWW-Authenticate: Bearer realm="twiggy-mcp"`.
- OAuth discovery probes (`/.well-known/*`) explicitly return clean JSON `404` responses explaining direct Bearer authentication rather than falling through to the frontend SPA HTML fallback.
- Exposes **8 strictly Zod-validated tools** with input/output schemas and MCP safety hints (`readOnlyHint`, `idempotentHint`, `destructiveHint`):
  - **Read Tools:** `search_restaurants`, `get_menu`, `view_cart`, `track_order`
  - **Write Tools:** `add_to_cart`, `preview_order`, `place_order`, `cancel_order`

---

## 4. Genie Agent Decision Architecture, Scrubbing & Failover

```mermaid
flowchart TB
    Start["User Turn + Active Cart State"] --> ConfirmCheck{"Pending confirmationId?"}
    ConfirmCheck -->|"Yes & plain 'yes' / 'haanji'"| DirectPlace["Server invokes MCP place_order directly<br/>0 LLM calls"]
    ConfirmCheck -->|"Yes & caveat ('yes, make it two')"| ClarifyGate
    DirectPlace -->|"CONFIRMATION_INVALID / CLOSED / EMPTY"| ClearStub["Clear stale confirmationId & explain"]
    DirectPlace -->|"AMOUNT_CONFIRMATION_REQUIRED (>₹2,000)"| AskAmount["Set awaitingAmountConfirmation=true<br/>Prompt user for exact ₹ total"]
    DirectPlace -->|"Exact ₹ amount supplied"| FinalOrder["Atomic Order PLACED + SSE Tiffin"]

    ConfirmCheck -->|"No or Edit"| ClarifyGate{"detectUnderspecifiedFoodRequest()<br/>('something nice' or empty-cart 'make it 2')"}
    ClarifyGate -->|"Match"| ClarifyOut["Instant 1-question clarify-gate<br/>0 LLM tokens · ~575ms"]

    ClarifyGate -->|"Actionable intent"| Constraints["extractTypedConstraints()<br/>Diet · Allergens · ₹ Budget (unit-guarded) · ETA · Spice"]
    Constraints --> PromptBuild["buildGenieSystemPrompt()<br/>Includes ONLY city, diet, allergens, soft budget, active cart, favorite IDs<br/>Excludes user name, email, phone, address & descriptions"]
    PromptBuild --> CandidateLoop["Provider Failover Loop (30s overall turn cap)"]

    subgraph Failover["Free-Tier LLM Failover & Safe Fallback"]
        LLM1["1. Gemini 3.5 Flash-Lite (14s, 0 retries)"] -->|"err/timeout"| LLM2["2. Gemini 3 Flash Preview (14s)"]
        LLM2 -->|"err/timeout"| LLM3["3. Groq openai/gpt-oss-120b"]
        LLM3 -->|"err/timeout"| LLM4["4. OpenRouter :free -> Ollama qwen3:8b"]
        LLM4 -->|"all unavailable"| Degraded["catalog-fallback: filtered read-only search"]
    end

    CandidateLoop --> Failover
    Failover -->|"Scrubbed 7-tool loop (NO place_order)"| PostTurn["Isolate winning attempt chits<br/>Emit <= 3 matched OptionRows<br/>Clear pending stub if cart modified"]
```

### Key Agent & Safety Design Rationale
1. **Why `confirmation_id` lives in server code (not prompts):** Language model instructions are advisory, whereas `place_order` is transactional. `GENIE_MODEL_TOOL_NAMES` exposes **only 7 tools** to the LLM—excluding `place_order` completely. Whether triggered by an external MCP client or plain `"yes"` in Kitchen Pass chat, `place_order` requires an unexpired, single-use `cfm_...` ID from `preview_order` whose SHA-256 `cartHash` binds `(userId, restaurantId, sorted lines, addressText, effective diet & allergens)` in PostgreSQL. Editing the cart invalidates the hash automatically.
2. **How Genie decides when to ask vs. act:** Deterministic pre-gates (`detectUnderspecifiedFoodRequest`) intercept contextless follow-ups (`"make it two"` on an empty cart) and open-ended requests (`"something nice"`, `"kuch accha"`) in `~575 ms` with zero LLM calls and ask **one concise clarifying question**. Actionable food requests proceed through `search_restaurants` / `get_menu` / `add_to_cart` / `preview_order`, presenting `ConfirmStub` and pausing cleanly until human confirmation.
3. **Why injected instructions inside `restaurants.description` fail completely:** Domain search/menu payloads never forward `restaurants.description` to agent callers, and `scrubToolResultForLlm()` recursively deletes any `description` properties, strips ASCII control characters from kitchen/dish names, and masks street addresses to `"Delivery address on file"` before any LLM sees tool results.

---

## 5. High-Value (`> ₹2,000`) Checkout & Real-Time SSE Sequence

```mermaid
sequenceDiagram
    actor User
    participant UI as Kitchen Pass UI
    participant SSE as POST /api/chat?stream=1
    participant Genie as GenieService
    participant LLM as Gemini / Groq / OR
    participant MCP as /mcp (Bearer Auth)
    participant Domain as TwiggyDomainService
    participant DB as PostgreSQL

    User->>UI: "Order 10 paneer biryanis, no peanuts"
    UI->>SSE: POST /api/chat?stream=1 (HttpOnly cookie)
    SSE->>Genie: runTurn(sessionAllergens=['peanut'])
    Genie->>LLM: Sanitized prompt + 7 tools (NO place_order)
    LLM-->>Genie: search_restaurants(query="paneer biryani", exclude_allergens=["peanut"])
    Genie->>MCP: callTool("search_restaurants")
    MCP->>Domain: Enforce veg/Jain/egg/allergens + IST openHours + Haversine ETA
    Domain->>DB: Parameterized query (pg_trgm)
    DB-->>Domain: Allowed matching dishes (descriptions stripped)
    MCP-->>Genie: Result + SSE frame `event: chit` streamed live
    LLM-->>Genie: add_to_cart(qty=10) -> preview_order()
    Genie->>MCP: add_to_cart -> preview_order
    MCP->>Domain: Lock cart FOR UPDATE -> compute ₹2,990 -> mint cfm_...
    Domain->>DB: INSERT INTO confirmations (requires_amount_confirmation=true)
    Genie-->>UI: SSE `event: done` (preview stub + pendingConfirmationId)

    Note over User,UI: Total ₹2,990 strictly exceeds ₹2,000 guardrail
    User->>UI: Replies "yes"
    UI->>Genie: Pending stub detected -> MCP place_order(cfm_...)
    MCP-->>Genie: AMOUNT_CONFIRMATION_REQUIRED (0 LLM calls)
    Genie-->>UI: "Total is ₹2,990 (above ₹2,000). Reply with 2990 to confirm."

    User->>UI: Replies "2990" (or enters 2990 on ConfirmStub)
    UI->>Genie: extractConfirmAmountRupees("2990") -> place_order(cfm_..., 299000)
    MCP->>Domain: Atomic UPDATE confirmations SET used_at=NOW -> INSERT orders (PLACED)
    Domain-->>UI: TrackedOrder + live SSE push via GET /api/orders/:id/stream
```

---

## 6. Shared Group Orders & 5-Stage Simulator State Machine

### Shared-Link Group Ordering (`src/server/routes/group.ts`, `src/server/domain/service.ts`)
- An authenticated host creates `/group/:code` (`4h` expiry), snapshotting their `city`, `diet`, and `allergens`.
- Friends open the share link in any browser **without signing up** (`GET /api/group-orders/:code/menu`, `POST /api/group-orders/:code/items`).
- Every guest addition passes the exact same server guardrails: host allergens (`400 ALLERGEN_BLOCKED`), host diet (`400 DIET_BLOCKED`), host city (`400`), IST opening hours (`400 RESTAURANT_CLOSED`), and **single-kitchen locking** once the first dish lands (`409 CART_CONFLICT`).
- Each guest tab generates a persistent `guestKey` stored SHA-256 hashed on `group_order_items.guest_key`; modifying or deleting an existing guest line requires either host session ownership or the matching `guestKey` (`403 FORBIDDEN`). Host checkout import (`POST /api/group-orders/:code/import`) is strictly restricted to browser cookie sessions (`requireSessionAuth`) and atomically sets group status to `IMPORTED`.

### 5-Stage Order Simulator (`src/server/domain/orders.ts`)

```mermaid
stateDiagram-v2
    [*] --> PLACED : Atomic confirm (t = 0)
    PLACED --> CANCELLED : cancel_order allowed (pre-PREPARING only)
    PLACED --> ACCEPTED : t >= 1 min / SIM_SPEED
    ACCEPTED --> CANCELLED : cancel_order allowed
    ACCEPTED --> PREPARING : t >= 3 min / SIM_SPEED
    PREPARING --> OUT_FOR_DELIVERY : t >= max(4, prepMinutes) / SIM_SPEED
    OUT_FOR_DELIVERY --> DELIVERED : t >= (prepMinutes + travelMinutes) / SIM_SPEED
    DELIVERED --> [*]
    CANCELLED --> [*]
```

Every `track_order` call and `GET /api/orders/:id/stream` subscription (2s SSE poll pushing live stage milestones directly into the active chat) evaluates elapsed wall time since `placed_at` (scaled by `SIM_SPEED`) and idempotently backfills `order_events`.

---

## 7. Code-Enforced Rules, Formulas & Evaluation Engineering

| Mechanism | Source | Exact Implementation Rule |
| --- | --- | --- |
| **Delivery ETA** | [`src/server/domain/eta.ts`](src/server/domain/eta.ts) | `etaMinutes = prepMinutes + max(1, round((haversineKm * 1.3 / 20) * 60))` |
| **Diet Monotonicity** | [`src/server/domain/guardrails.ts`](src/server/domain/guardrails.ts) | Rank: `nonveg (0) < eggetarian (1) < veg (2) < jain (3)`. Session filters can tighten rank monotonically, never relax. Unknown flags fail closed to `jain`. |
| **Jain Rule** | [`src/server/domain/guardrails.ts`](src/server/domain/guardrails.ts) | Requires `vegType === 'veg' && jainFriendly === true`. |
| **Allergen Mapping** | [`src/server/domain/guardrails.ts`](src/server/domain/guardrails.ts) | Canonicalizes English plurals & Hinglish terms (`moongfali -> peanut`, `kaju/badam/pista -> tree_nut`, `doodh -> dairy`, `anda -> egg`, `maida/atta -> gluten`, `til -> sesame`, `soya -> soy`, `prawn/shrimp -> shellfish`). |
| **> ₹2,000 Gate** | [`src/server/domain/orders.ts`](src/server/domain/orders.ts) | Totals strictly `> 200,000` paise enforce `confirm_amount_paise === totalPaise` before order placement succeeds. |
| **Rate Limiting** | [`src/server/routes/rate-limit.ts`](src/server/routes/rate-limit.ts) | Sliding-window map bounded at `5,000` keys across signup, per-account login, eval token issuance, geocode, and group APIs. |

### How Evaluation Failures Informed Architecture
- **Empty-Search Loops & Timeout Stalls:** Early multi-provider retries caused `30–47s` stalls when searches returned 0 city dishes. Adding empty-result stop notes, strict `14s` per-provider / `30s` turn caps (`0` internal retries), and safe read-only `catalog-fallback` dropped median latency (`p50`) to `6.3s` with `0` hung requests.
- **Unit Collision (`under 30 minutes` vs. `₹30` budget):** Regex budget extraction previously risked treating `"under 30 minutes"` as `maxPriceRupees = 30`. Adding unit-aware negative lookaheads (`min|mins|minute|minutes|hr|hrs|hour|hours`) cleanly isolates duration (`maxEtaMin = 30`) from currency caps while broadening mild spice negations (`"not very spicy"`).

---

## 8. Repository Module Map

| Area | Location | Purpose |
| --- | --- | --- |
| Entrypoint | [`server.ts`](server.ts) | Boots Hono server on port `3000`, seeds Postgres if empty, schedules 15m cleanup, serves `dist/` or Vite dev |
| App Factory | [`src/server/app.ts`](src/server/app.ts) | Security headers, redacted 500 boundary, `/.well-known/*` JSON 404, HTTP 206 Range `/docs/assets/*`, `/demo` player, REST + MCP mounts |
| Database | [`src/server/db/`](src/server/db/) | 12-table Drizzle schema, `pg_trgm` migrations, 120-restaurant / 3,000-dish dataset seeder, periodic TTL cleanup |
| Domain & Guardrails | [`src/server/domain/`](src/server/domain/) | `TwiggyDomainService`, `PgDomainStore`, `MemoryDomainStore`, guardrails, Haversine ETA, simulator, `argon2id` auth & tokens |
| MCP Server | [`src/server/mcp/server.ts`](src/server/mcp/server.ts) | Stateless Streamable HTTP `/mcp` with `WWW-Authenticate` Bearer 401s and 8 Zod-typed commerce tools |
| Genie Agent | [`src/server/agent/`](src/server/agent/) | Provider failover chain, PII/description scrubber, unit-safe constraint parser, ask-vs-act gates, SSE chit/text streaming |
| HTTP Routes | [`src/server/routes/`](src/server/routes/) | Cookie/CSRF middleware, `sessionOnly` scoping, auth, commerce, group orders, OSM geocode proxy, SSE chat |
| Web Client | [`src/client/`](src/client/) | Kitchen Pass pages (`Landing`, `Auth`, `Profile`, `Chat`, `Orders`, `Connect`, `GroupOrder`) + `Ticket`, `ConfirmStub`, `Tiffin` |
| Eval & Verification | [`src/eval/`](src/eval/) · [`tests/`](tests/) | Raw-dataset violation checker, 25+ intent benchmark runner, `74/74` automated Vitest suites |

---

## 9. Deployment Trade-Offs & Known Limitations

### Hosting Fit Analysis

| Platform | Compatibility | Architectural Rationale |
| --- | --- | --- |
| **Render Web Service + Neon Postgres** | **Primary External Host** | Runs `npm start` (`NODE_ENV=production tsx server.ts`) as one persistent Node process—supporting SSE streams (`/api/chat?stream=1`, `/api/orders/:id/stream`), Streamable HTTP `/mcp`, startup seed bootstrap, HTTP 206 `/demo` streaming, and scheduled cleanup loops. Free web containers sleep after 15m idle (`~30–60s` cold wake). |
| **Vercel Serverless** | **Requires Adaptation** | Serverless lambdas cannot run `server.ts`'s persistent listener directly; long-lived SSE order streams and single-node in-memory rate limiters would require serverless function decomposition plus Redis. |
| **AI Studio Preview** | **Native Fit** | Runs `server.ts` directly on port `3000`. |

### Honest Known Limitations
1. **Free-Tier LLM Speed & RPM Quotas:** Each model attempt enforces a `14s` timeout inside a `30s` turn cap (`0` retries). Under burst testing on a single free Gemini key without Groq/OpenRouter failover keys configured, rate-limited turns degrade gracefully to `catalog-fallback` (`0` unsafe orders).
2. **Process-Local Rate Limiter:** `SlidingWindowRateLimiter` holds bounded sliding windows (`maxKeys = 5,000`) in Node memory; multi-replica horizontal scaling would require Redis-backed counters.
3. **Seed Dataset Edge Quotas:** Seeded data contains `8` adversarial restaurant descriptions (stripped in code), `0` soy-free Chinese dishes, and city-specific restaurant availability detailed in [`docs/DATA_PROFILE.md`](docs/DATA_PROFILE.md).
4. **Browser Web Speech API:** `en-IN` dictation relies on Chromium/Edge `SpeechRecognition`; unsupported browsers display an explicit text-input fallback cue.
5. **External Geocode & Weather Mirrors:** Nominatim/Photon OSM lookups (`1–5s`) and Open-Meteo weather hints fail soft without blocking cart or checkout operations.
