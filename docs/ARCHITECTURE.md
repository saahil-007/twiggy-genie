# Twiggy Genie — System Architecture & Design Specification

> **Live GitDiagram View:** [`https://gitdiagram.com/saahil-007/twiggy-genie`](https://gitdiagram.com/saahil-007/twiggy-genie)  
> **GitHub Repository:** [`https://github.com/saahil-007/twiggy-genie`](https://github.com/saahil-007/twiggy-genie)

Twiggy Genie unifies three components behind one domain engine: a **Hono + PostgreSQL commerce backend**, a **stateless Streamable HTTP MCP server (`/mcp`)**, and **Genie / The Kitchen Pass**, a React 19 web agent that orders strictly through the same `/mcp` interface external assistants use.

---

## 1. High-Level System Architecture

```mermaid
flowchart TB
    subgraph Clients["Client & Assistant Surface"]
        Web["Kitchen Pass Web SPA<br/>(React 19 · Vite · SSE)<br/>/, /chat, /orders, /profile, /connect, /group/:code"]
        ExtMCP["External MCP Assistants<br/>(Cursor · Claude Desktop · MCP Inspector)"]
        Eval["End-to-End Eval & Smoke Harness<br/>(src/eval/run.ts · curl)"]
    end

    subgraph Runtime["Single Node Process — server.ts"]
        direction TB
        HTTP["Hono App Factory (src/server/app.ts)<br/>Security Headers · Redacted Error Boundary · /.well-known 404"]
        SPA["Static dist/ (prod) or Vite Middleware (dev)"]

        subgraph Endpoints["HTTP & Protocol Endpoints"]
            AuthR["Auth, Profile, Sessions & Eval Routes<br/>(/api/auth/*, /api/sessions*, /api/tokens*, /api/eval/token)"]
            CommR["REST Commerce & Contextual Routes<br/>(/api/restaurants*, /api/cart*, /api/orders*, /api/suggestions)"]
            GeoR["Geocoding Proxy (/api/geocode*)<br/>Nominatim OSM -> Photon fallback + 24h reverse cache"]
            GrpR["Group Orders (/api/group-orders*)<br/>Public guest join + host-only cart import"]
            ChatR["Chat Endpoint (/api/chat?stream=1)<br/>SSE events: chit | text | error | done"]
            McpR["MCP Endpoint (POST/GET /mcp)<br/>@modelcontextprotocol/server v2 (legacy: stateless)"]
        end

        subgraph Agent["Genie Ordering Agent (src/server/agent/*)"]
            Gates["Deterministic Pre/Post Gates<br/>clarify-gate · plain-yes vs edit-yes · >₹2k confirm"]
            Scrub["PII & Description Scrubber<br/>Sanitize names · Drop restaurants.description"]
            Loop["MCP Tool Bridge (7 tools ONLY)<br/>Strict exclusion of place_order · 6-call cap"]
            Chain["Free LLM Failover Chain (providers.ts)<br/>14s per candidate · 30s turn budget · catalog-fallback"]
        end

        subgraph Domain["Core Commerce Domain (src/server/domain/*)"]
            Svc["TwiggyDomainService (service.ts)<br/>Transactional cart & order orchestration"]
            Guard["Deterministic Guardrails (guardrails.ts)<br/>Diet rank · Allergens · Closed hours · Cross-city"]
            ETA["ETA & Geo Engine (eta.ts)<br/>Haversine * 1.3 road detour @ 20 km/h"]
            Sim["Order Simulator (orders.ts)<br/>5-stage lifecycle + SHA-256 cartHash"]
            AuthDom["Auth & Token Service (auth.ts)<br/>argon2id · SHA-256 hashed opaque tokens"]
        end
    end

    subgraph External["External & Local Infrastructure (₹0 Tier)"]
        PG[("PostgreSQL 16 / Neon<br/>12 tables · pg_trgm GIN indexes<br/>120 kitchens · 3,000 dishes")]
        LLMs["Google Gemini -> Groq -> OpenRouter -> Ollama"]
        OSM["OpenStreetMap Nominatim / Photon"]
        Meteo["Open-Meteo Weather API (optional, 15m TTL)"]
    end

    Web --> SPA
    Web --> AuthR
    Web --> CommR
    Web --> GeoR
    Web --> GrpR
    Web -->|"SSE stream"| ChatR
    ExtMCP -->|"Authorization: Bearer tg_mcp_..."| McpR
    Eval -->|"POST /api/eval/token"| AuthR
    Eval -->|"POST /api/chat"| ChatR

    HTTP --> AuthR & CommR & GeoR & GrpR & ChatR & McpR
    GeoR -.->|"In-flight dedup"| OSM
    CommR -.->|"Non-blocking hint"| Meteo

    ChatR --> Gates
    Gates --> Scrub --> Loop
    Loop -->|"Loopback Streamable HTTP"| McpR
    Agent --> Chain -.->|"Sanitized context only"| LLMs

    AuthR --> AuthDom
    CommR & GrpR & McpR --> Svc
    Svc --> Guard & ETA & Sim
    AuthDom & Svc --> PG
```

---

## 2. Database Schema & Entity Relationships (`src/server/db/schema.ts`)

All operational state persists across **12 normalized PostgreSQL tables** (plus an `pg_trgm` extension with GIN trigram indexes on `restaurants.name`, `restaurants.cuisine`, and `dishes.name` provisioned idempotently in `src/server/db/migrate.ts`).

```mermaid
erDiagram
    users ||--o{ mcp_tokens : "owns (cascade)"
    users ||--o{ auth_sessions : "authenticates (cascade)"
    users ||--o| carts : "has 1 active cart (cascade)"
    users ||--o{ confirmations : "generates"
    users ||--o{ orders : "places"
    users ||--o{ group_orders : "hosts"

    restaurants ||--o{ dishes : "serves (cascade)"
    restaurants ||--o{ carts : "locks active kitchen"
    restaurants ||--o{ orders : "fulfills"
    restaurants ||--o{ group_orders : "locks first item kitchen"

    carts ||--o{ cart_items : "contains (cascade)"
    dishes ||--o{ cart_items : "references"

    confirmations ||--o| orders : "authorizes 1:1 (unique confirmation_id)"
    orders ||--o{ order_events : "records lifecycle (cascade)"

    group_orders ||--o{ group_order_items : "collects guest dishes (cascade)"
    dishes ||--o{ group_order_items : "references"

    users {
        text id PK
        text email UK
        text password_hash "argon2id"
        text address_text
        text city
        real lat
        real lng
        text diet "veg | jain | eggetarian | nonveg"
        jsonb allergens "canonicalized string[]"
        integer budget_paise "nullable soft cap"
        boolean is_eval "TTL-purged test flag"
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
        boolean requires_amount_confirmation "total >= ₹2,000.01"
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

### Transactional Integrity & Periodic Cleanup
- **Cart Serialization:** Mutating Postgres transactions (`addToCart`, `previewOrder`, `placeOrder`, `importGroupOrderToCart`) lock the caller's cart row (`SELECT ... FROM carts WHERE user_id = $1 FOR UPDATE`) so concurrent item adds or simultaneous confirm clicks never race or lose updates.
- **Single-Use Confirmation Locking:** `placeOrder` atomically updates `confirmations SET used_at = $now, order_id = $ordId WHERE id = $cfmId AND user_id = $uid AND used_at IS NULL AND expires_at >= $now` inside the same database transaction—guaranteeing double-submits can never create duplicate orders even under parallel load.
- **Automatic Cleanup (`src/server/db/cleanup.ts`):** Startup and a `15`-minute unref'd background interval prune expired eval users (`> 2h` old), revoked/expired `auth_sessions`, expired `confirmations`, and stale `group_orders`.

---

## 3. Authentication, CSRF & `/mcp` Security Boundaries

```mermaid
flowchart LR
    subgraph CookieAuth["Browser Session (Kitchen Pass UI)"]
        C1["argon2id Signup / Login"] -->|"Creates tgs_... row"| C2["HttpOnly Cookie: tg_session<br/>HTTPS: SameSite=None; Secure; Partitioned<br/>HTTP: SameSite=Lax"]
        C2 -->|"Mutating POST/PATCH/DELETE"| CSRF["Origin / Referer / Sec-Fetch-Site Check<br/>(403 CSRF_REJECTED if cross-site)"]
        CSRF --> SessionOnly["requireSessionAuth()"]
    end

    subgraph BearerAuth["Programmatic & MCP Clients"]
        B1["Connect UI: tg_mcp_...<br/>Eval API: tg_eval_..."] -->|"Authorization: Bearer <token>"| TokRes["SHA-256 Token Hash Lookup<br/>Checks revokedAt IS NULL"]
        TokRes -->|"Allowed on"| MCP["POST /mcp · /api/chat · Commerce REST"]
        TokRes -.->|"403 FORBIDDEN on"| SessionOnly
    end

    subgraph PrivilegeRoutes["Session-Only Management Endpoints"]
        SessionOnly --> S1["GET/DELETE /api/sessions*"]
        SessionOnly --> S2["GET/POST/DELETE /api/tokens*"]
        SessionOnly --> S3["PATCH /api/profile · POST /api/auth/logout"]
        SessionOnly --> S4["POST /api/group-orders · POST /import"]
    end
```

### MCP Endpoint Details (`/mcp`)
- Served via `@modelcontextprotocol/server` v2 (`createMcpHandler(..., { legacy: 'stateless' })`), supporting both modern Streamable HTTP (`2026-07-28`) and legacy stateless JSON-RPC MCP transports.
- Missing or invalid `Authorization: Bearer` tokens return `401` with `WWW-Authenticate: Bearer realm="twiggy-mcp"`.
- OAuth well-known discovery probes (`/.well-known/*`) return a clean JSON `404` explaining direct Bearer token usage instead of falling through to the frontend HTML SPA fallback.
- Exposes **8 typed tools** with strict Zod `inputSchema`, `outputSchema`, and MCP annotations (`readOnlyHint`, `idempotentHint`, `destructiveHint`):
  - Read-only: `search_restaurants`, `get_menu`, `view_cart`, `track_order`
  - Mutating: `add_to_cart`, `preview_order`, `place_order`, `cancel_order`

---

## 4. Genie Agent Architecture, PII/Injection Scrubbing & Failover

```mermaid
flowchart TB
    Start["User Message + Active Cart Snapshot"] --> ConfirmCheck{"Pending confirmationId?"}
    ConfirmCheck -->|"Yes & plain 'yes'/'haanji'"| DirectPlace["Server calls MCP place_order directly<br/>NO LLM call"]
    ConfirmCheck -->|"Yes & edit caveat ('yes, add naan')"| ClarifyGate
    DirectPlace -->|"CONFIRMATION_INVALID / CLOSED / EMPTY"| ClearStub["Clear stale confirmationId & return reason"]
    DirectPlace -->|"AMOUNT_CONFIRMATION_REQUIRED"| AskAmount["Set awaitingAmountConfirmation=true<br/>Prompt user for exact ₹ total"]
    DirectPlace -->|"Exact ₹ amount entered >= ₹2,000"| FinalOrder["Atomic Order PLACED"]

    ConfirmCheck -->|"No / Edit"| ClarifyGate{"detectUnderspecifiedFoodRequest<br/>('something nice' or empty cart 'make it 2')"}
    ClarifyGate -->|"Match"| ClarifyOut["Instant 1-question clarify-gate<br/>0 LLM tokens · ~500ms"]

    ClarifyGate -->|"Specific food intent"| Constraints["extractTypedConstraints()<br/>Diet · Allergens · ₹ Budget (unit-guarded) · ETA · Spice"]
    Constraints --> PromptBuild["buildGenieSystemPrompt()<br/>ONLY city, diet, allergens, soft budget, active cart, favorite IDs<br/>NO name, email, phone, address, or descriptions"]
    PromptBuild --> CandidateLoop["Provider Failover Loop (max 30s turn deadline)"]

    subgraph Failover["LLM Failover & Safe Fallback"]
        LLM1["1. Gemini 3.5 Flash-Lite (14s, 0 retries)"] -->|"err/timeout"| LLM2["2. Gemini 3 Flash Preview (14s)"]
        LLM2 -->|"err/timeout"| LLM3["3. Groq openai/gpt-oss-120b"]
        LLM3 -->|"err/timeout"| LLM4["4. OpenRouter :free -> Ollama qwen3:8b"]
        LLM4 -->|"all failed"| Degraded["catalog-fallback: direct filtered MCP search"]
    end

    CandidateLoop --> Failover
    Failover -->|"Scrubbed 7-tool loop (no place_order)"| PostTurn["Isolate winning candidate chits<br/>Extract <= 3 matched OptionRows<br/>Clear pending stub if cart edited after preview"]
```

### Walkthrough Defense Answers Built Into Code
1. **Why `confirmation_id` lives in code (not the LLM prompt):** Genie never receives `place_order` (`GENIE_MODEL_TOOL_NAMES` asserts 7 tools only). Any external MCP client or plain-`"yes"` reply must supply an unexpired, unused `cfm_...` UUID from `preview_order`, whose `cartHash` binds `(userId, restaurantId, sorted lines, addressText, effective constraints)` via SHA-256. Any cart edit or mismatch invalidates the stub deterministically in PostgreSQL before an order row can exist.
2. **How Genie decides when to ask vs act:**
   - **Ask (0 LLM tokens):** `detectUnderspecifiedFoodRequest()` catches empty-cart edit phrases (`"make it two"`, `"ek aur"`) and open-ended requests (`"something nice"`, `"kuch accha"`) deterministically via `clarify-gate` with one clarifying question. System instructions reinforce asking once when city/dish constraints conflict or yield zero matches.
   - **Act (tools only):** Concrete queries flow into `search_restaurants` / `get_menu` / `add_to_cart` / `preview_order`, stopping cleanly at the preview stub until the human approves.
3. **Why prompt injections inside `restaurants.description` cannot hijack Genie:** `search_restaurants` and `get_menu` never emit `restaurants.description` in domain summaries, and `scrubToolResultForLlm()` defensively deletes `description` fields and strips control characters from names while masking `address` to `"Delivery address on file"` before serialization into model context.

---

## 5. End-to-End Ordering & High-Value (`> ₹2,000`) Sequence

```mermaid
sequenceDiagram
    actor User
    participant UI as Kitchen Pass UI
    participant SSE as /api/chat?stream=1
    participant Genie as GenieService
    participant LLM as Gemini / Groq / OR
    participant MCP as /mcp (Bearer token)
    participant Domain as TwiggyDomainService
    participant DB as PostgreSQL

    User->>UI: "Order 10 paneer biryanis, no peanuts"
    UI->>SSE: POST /api/chat?stream=1 (HttpOnly cookie)
    SSE->>Genie: runTurn(sessionConstraints={allergens:['peanut']})
    Genie->>LLM: Sanitized prompt + 7 tools (no place_order)
    LLM-->>Genie: search_restaurants(query="paneer biryani", exclude_allergens=["peanut"])
    Genie->>MCP: callTool("search_restaurants")
    MCP->>Domain: Check veg/Jain/egg/allergens + IST openHours + Haversine ETA
    Domain->>DB: Parameterized query with pg_trgm
    DB-->>Domain: Allowed matching dishes
    MCP-->>Genie: Structured result + chit streamed live (`event: chit`)
    LLM-->>Genie: add_to_cart(qty=10) -> preview_order()
    Genie->>MCP: add_to_cart -> preview_order
    MCP->>Domain: Lock cart FOR UPDATE -> compute total ₹2,990 -> mint cfm_...
    Domain->>DB: INSERT INTO confirmations (requires_amount_confirmation=true)
    Genie-->>UI: SSE event: done (preview + pendingConfirmationId)

    Note over User,UI: Cart total ₹2,990 exceeds ₹2,000 threshold
    User->>UI: Types "yes"
    UI->>Genie: Pending stub detected -> MCP place_order(confirmation_id)
    MCP-->>Genie: AMOUNT_CONFIRMATION_REQUIRED (does NOT call LLM)
    Genie-->>UI: "Total is ₹2,990 (above ₹2,000). Reply with 2990 to confirm."

    User->>UI: Types "2990" (or clicks Confirm on stub)
    UI->>Genie: extractConfirmAmountRupees("2990") -> place_order(cfm_..., 2990)
    MCP->>Domain: Atomic UPDATE confirmations SET used_at=NOW -> INSERT orders (PLACED)
    Domain-->>UI: TrackedOrder + live Tiffin SSE /api/orders/:id/stream
```

---

## 6. Group Order Ownership & 5-Stage Tiffin State Machine

### Shared-Link Group Pass (`src/server/routes/group.ts` & `src/server/domain/service.ts`)
- Host creates `/group/:code` (`4h` expiry, requires browser session). The pass snapshots host `city`, `diet`, and `allergens`.
- Friends browse filtered menus (`GET /api/group-orders/:code/menu`) and add dishes **without accounts** (`POST /api/group-orders/:code/items`).
- Domain rules enforce host `allergens`/`diet` (`400 ALLERGEN_BLOCKED` / `DIET_BLOCKED`), host `city` (`400`), open hours (`400 RESTAURANT_CLOSED`), and **single-kitchen lock** once the first item lands (`409 CART_CONFLICT`).
- Each guest browser tab sends a persistent client `guestKey`, stored SHA-256 hashed on `group_order_items.guest_key`; modifying/removing an existing line requires either host session ownership or a matching `guestKey` (`403 FORBIDDEN`). Host import (`POST /api/group-orders/:code/import`) is protected by `sessionOnly` and transitions status atomically (`OPEN` -> `IMPORTED`).

### Deterministic 5-Stage Order Simulator (`src/server/domain/orders.ts`)

```mermaid
stateDiagram-v2
    [*] --> PLACED : Atomic confirm (t = 0)
    PLACED --> CANCELLED : cancel_order allowed (only before PREPARING)
    PLACED --> ACCEPTED : t >= 1 min / SIM_SPEED
    ACCEPTED --> CANCELLED : cancel_order allowed
    ACCEPTED --> PREPARING : t >= 3 min / SIM_SPEED
    PREPARING --> OUT_FOR_DELIVERY : t >= max(4, prepMinutes) / SIM_SPEED
    OUT_FOR_DELIVERY --> DELIVERED : t >= (prepMinutes + travelMinutes) / SIM_SPEED
    DELIVERED --> [*]
    CANCELLED --> [*]
```

Every `trackOrder()` and `GET /api/orders/:id/stream` (2s SSE poll pushing live milestones into chat) advances and backfills `order_events` idempotently from elapsed time since `placed_at`.

---

## 7. Core Formulas & Guardrail Rules

| Mechanism | Source | Exact Rule |
| --- | --- | --- |
| **Delivery ETA** | `src/server/domain/eta.ts` | `etaMinutes = prepMinutes + max(1, round((haversineKm * 1.3 / 20) * 60))` |
| **Diet Monotonicity** | `src/server/domain/guardrails.ts` | Rank: `nonveg (0) < eggetarian (1) < veg (2) < jain (3)`. Session filters can strictly increase rank, never decrease. Unrecognized diet fails closed to `jain`. |
| **Jain Rule** | `src/server/domain/guardrails.ts` | Requires `vegType === 'veg' && jainFriendly === true`. |
| **Allergen Canonicalization** | `src/server/domain/guardrails.ts` | Maps plurals & Hinglish terms (`moongfali -> peanut`, `kaju/badam/pista -> tree_nut`, `doodh -> dairy`, `anda -> egg`, `maida/atta -> gluten`, `til -> sesame`, `soya -> soy`, `prawn/shrimp -> shellfish`). |
| **> ₹2,000 Gate** | `src/server/domain/orders.ts` | Carts strictly exceeding `200,000` paise require `confirm_amount === round(totalPaise / 100)` or explicit ConfirmStub input. |
| **Rate Limiting** | `src/server/routes/rate-limit.ts` | Bounded sliding-window map (`maxKeys = 5,000`) on signup/login, per-account login, eval token issuance, geocode, and group routes. |

---

## 8. Exact Module Map

| Area | Path | Responsibility |
| --- | --- | --- |
| Entrypoint | [`server.ts`](../server.ts) | Boots Hono, bootstraps Postgres seed if empty, runs 15m cleanup loop, serves `dist/` in prod or Vite middleware in dev |
| App Factory | [`src/server/app.ts`](../src/server/app.ts) | Security headers, redacted error handler, `/.well-known/*` 404, health, auth, commerce, geocode, group, `/mcp`, chat |
| Database | [`src/server/db/`](../src/server/db/) | Drizzle 12-table schema, `pg_trgm` migrations, dataset seeder, periodic cleanup |
| Domain & Guardrails | [`src/server/domain/`](../src/server/domain/) | `TwiggyDomainService`, `PgDomainStore`, `MemoryDomainStore`, guardrails, ETA, order simulator, `argon2id` auth & tokens |
| MCP Server | [`src/server/mcp/server.ts`](../src/server/mcp/server.ts) | Stateless Streamable HTTP `/mcp` with `WWW-Authenticate` Bearer 401s and 8 Zod-typed tools |
| Genie Agent | [`src/server/agent/`](../src/server/agent/) | Failover provider chain, PII/injection scrubber, unit-safe constraint parser, ask-vs-act gates, SSE chit/text streaming |
| HTTP Routes | [`src/server/routes/`](../src/server/routes/) | Cookie/CSRF middleware, `sessionOnly` scoping, auth, commerce, group orders, OSM geocode proxy, SSE chat |
| Web Client | [`src/client/`](../src/client/) | Kitchen Pass pages (`Landing`, `Auth`, `Profile`, `Chat`, `Orders`, `Connect`, `GroupOrder`) + `Ticket`, `ConfirmStub`, `Tiffin` |
| Eval & Verification | [`src/eval/`](../src/eval/) · [`tests/`](../tests/) | Raw-dataset safety checker, 25+ intent runner, `74/74` automated Vitest tests |

---

## 9. Deployment Trade-Offs & Known Limitations

### Hosting Comparison (Render vs Vercel vs AI Studio)

| Platform | Fit | Architectural Reality |
| --- | --- | --- |
| **Render Web Service + Neon Postgres** | **Recommended external host** | Runs `npm start` (`NODE_ENV=production tsx server.ts`) natively as one persistent Node process—supporting SSE `/api/chat?stream=1`, `/api/orders/:id/stream`, Streamable HTTP `/mcp`, startup seed bootstrap, and in-memory cleanup intervals. Free tier sleeps after ~15m idle (~30–60s cold wake). |
| **Vercel** | **Requires refactor** | Built for serverless functions and static SPAs—does not run `server.ts`'s persistent listener directly. Long SSE streams and in-memory rate limiters require serverless adaptation and external Redis state. |
| **AI Studio Preview** | **Native fit** | Runs `server.ts` directly on port `3000`. |

### Honest Known Limitations
1. **Free-Tier External LLM Latency & Quotas:** Each LLM candidate enforces a `14s` timeout inside a `30s` turn cap with `0` retries. When free-tier upstream RPM/latency spikes occur without secondary keys (`GROQ_API_KEY`, `OPENROUTER_API_KEY`), Genie degrades safely to `catalog-fallback` rather than timing out or fabricating results.
2. **Single-Process Rate Limiter:** `SlidingWindowRateLimiter` stores keys in process memory (bounded at `5,000` keys); scaling beyond one container instance requires shared Redis state.
3. **Dataset Edge Quirks:** Seed data contains 8 prompt-injection descriptions (stripped in code), `0` soy-free Chinese dishes, and several restaurant names not present in specific target cities (documented honestly in [`DATA_PROFILE.md`](DATA_PROFILE.md)).
4. **Browser Voice Dictation:** `en-IN` Web Speech dictation depends on Chromium/Edge browser SpeechRecognition support and shows an explicit text fallback cue in unsupported browsers.
5. **External Geocode & Weather Mirrors:** Nominatim/Photon OSM lookups (`1–5s`) and Open-Meteo hints degrade cleanly without blocking checkout when upstream mirrors throttle.
