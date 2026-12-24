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
- [x] Verified `50/50` Vitest tests, `tsc --noEmit`, `vite build`, desktop & mobile Playwright checks (0 console errors), and live Gemini + MCP + Neon Postgres order flow.

## Phase 5: Evaluation Harness (Awaiting Approval)
- Pending user approval to start Phase 5 (`npm run eval` across all 40 intents).

