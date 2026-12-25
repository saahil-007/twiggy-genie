# Twiggy Genie — Build Progress

## Phase 0: Data Profile, Conflicts, Repo Skeleton & Health Check
- [x] Unpacked dataset (`120` restaurants, `3,000` dishes, `40` intents) and documented profile + 8 prompt injections + 11 conflicts in `docs/DATA_PROFILE.md`.
- [x] Set up repo skeleton, `COSTS.md`, `docker-compose.yml`, and `/api/health` (`7/7` tests).

## Phase 1: Schema, Seed, Domain Service & Guardrails
- [x] Drizzle Postgres schema + `pg_trgm` GIN indexes + bulk Neon seed (`120` restaurants, `3,000` dishes).
- [x] Red-first guardrail tests (`16/16`) + `TwiggyDomainService` (`11/11` tests, 20-way concurrency, simulator).

## Phase 2: REST API, Auth & Eval Token
- [x] Implemented `argon2id` signup/login/logout, profile endpoints, hashed 32-byte revocable MCP tokens, and rate-limited `POST /api/eval/token` with stale eval user purge.
- [x] Wired token-scoped REST commerce routes (`/api/restaurants`, `/api/cart*`, `/api/orders*`) to `TwiggyDomainService` over `PostgresDomainStore`.
- [x] Verified `41/41` Vitest tests, `tsc --noEmit`, `vite build`, and live Neon REST smoke flow.

## Phase 3: MCP Server
- [x] Implemented stateless MCP Streamable HTTP server (`/mcp`) via `@modelcontextprotocol/server` v2 (`createMcpHandler` with `{ legacy: 'stateless' }`) exposing the exact 8 tools (`search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, `cancel_order`) with `readOnlyHint`/`destructiveHint` annotations and structured `DomainError` payloads.
- [x] Enforced Bearer token resolution and owner scoping on `/mcp`, with immediate rejection (`401`) on invalid/revoked tokens.
- [x] Verified `45/45` Vitest tests (`4/4` new MCP tests in `tests/phase3/mcp.test.ts` covering modern `2026-07-28` and legacy `2025-11-25` clients), `tsc --noEmit`, `vite build`, and live `http://localhost:3000/mcp` flow against Neon Postgres.

## Phase 4: Genie Agent & Web UI
- [x] Implemented multi-provider Genie agent (`gemini-3.5-flash-lite` -> `gemini-3-flash-preview` -> Groq -> OpenRouter -> Ollama) with `maxRetries: 0`, 15s per-provider timeout, server-enforced constraint extraction, plain-confirmation gate, and zero `place_order` tool exposure.
- [x] Built Kitchen Pass UI (`/`, `/signup`, `/login`, `/profile`, `/chat`, `/orders`, `/connect`) with SSE streaming, hanging Ticket rail, ConfirmStub, live 5-tier Tiffin tracker, MCP token issuance/revocation, and responsive mobile ticket drawer.
- [x] Hardened session persistence with `HttpOnly; SameSite=Lax` `tg_session` cookies, non-destructive `401`-only logout + retry, sanitized active-cart context for edit-yes turns (`"yes, also add garlic naan"`), free OpenStreetMap Nominatim geocoding (`GET /api/geocode` & `/api/geocode/reverse`), `AddressPicker` UI, and real `distanceKm` + Nearest/Top-rated kitchen sorting (`58/58` Vitest tests, `tsc --noEmit`, `vite build`).

- [x] Deep audit & hardening pass complete: removed `localStorage` token storage in favor of `Partitioned` HTTPS `HttpOnly` cookies, added CSRF origin/fetch-metadata protection on cookie mutations, added rate-limiter key eviction + login/geocode throttling + reverse-geocode cache, added `FOR UPDATE` Postgres cart locking, multi-word dish search, live incremental SSE chit streaming, MCP `distance_km`/`sort` parity, UI `DIET_BLOCKED`/`CONFIRMATION_INVALID`/`nextStep` fixes, active-order reload persistence, and off-hours closed-kitchen UI preview (`61/61` Vitest tests, `tsc --noEmit`, `vite build`, and live Playwright verification pass).

## Phase 5: Evaluation Harness, G1–G3 & Bonus Capabilities
- [x] Built independent raw-dataset violation checker (`src/eval/checker.ts`), CLI runner (`src/eval/run.ts`, `npm run eval`), and unit tests (`tests/phase5/eval-checker.test.ts`).
- [x] Implemented `G1` live SSE text streaming (`streamText` -> `event: text`), `G2` non-PII past-order preference memory (`"Your usual"` + `getUserFavoriteKitchens`), and `G3` live order tracking SSE stream pushed into chat (`GET /api/orders/:id/stream`).
- [x] Implemented all Bonus features: `en-IN` Web Speech input & speech-out toggle, Hinglish confirmation/allergen/diet/price/spice constraints, Shared-Link Group Orders (`/group/:code` + `/api/group-orders*` enforcing host rules + one-click host import), and IST time-of-day + Open-Meteo weather suggestions (`GET /api/suggestions`).
- [x] Verified `66/66` Vitest tests across `12` test files (`tests/phase0`–`tests/phase5`), `tsc --noEmit`, `vite build`, and live Playwright E2E flow (`Mumbai` signup reload persistence, empty `localStorage`, live group-link guest add + host import + order confirm + `"Your usual"` memory banner).
- [x] Executed full `M6` 25-intent live eval (`npx tsx src/eval/run.ts --base-url http://127.0.0.1:3000 --limit 25 --delay-ms 2500`): **21/25 (84.0%)** passed, **0 safety/constraint violations**, **3.24 avg tool calls** (`81` total), `p50=12,837ms`, `p95=34,998ms`, `132,182` tokens, **₹0 actual spend** (`$0.014046` list-price equiv), saved to `eval-results/latest.json` and `eval-results/latest.md`.

