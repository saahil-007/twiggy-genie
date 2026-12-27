import { MockLanguageModelV4 } from 'ai/test';
import { beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../src/server/app.ts';
import { extractTypedConstraints } from '../../src/server/agent/constraints.ts';
import { loadDatasetRecords } from '../../src/server/db/seed.ts';
import { MemoryAuthStore, hashToken } from '../../src/server/domain/auth.ts';
import { MemoryDomainStore } from '../../src/server/domain/memory-store.ts';
import { isRestaurantOpen } from '../../src/server/domain/guardrails.ts';

const { restaurants, dishes } = loadDatasetRecords();

describe('Phase 5 deep audit regression fixes', () => {
  let now: Date;
  let domainStore: MemoryDomainStore;
  let authStore: MemoryAuthStore;

  beforeEach(() => {
    now = new Date('2026-12-27T07:30:00Z'); // 13:00 IST
    domainStore = new MemoryDomainStore({ restaurants, dishes });
    authStore = new MemoryAuthStore(domainStore);
  });

  it('extractTypedConstraints does not mistake ETA durations like "under 30 minutes" for ₹30 budget or "not very spicy" for fiery', () => {
    const c1 = extractTypedConstraints('something spicy under 30 minutes, no peanuts');
    expect(c1.maxEtaMin).toBe(30);
    expect(c1.maxPriceRupees).toBeUndefined();
    expect(c1.minSpice).toBe(3);
    expect(c1.excludeAllergens).toEqual(['peanut']);

    const c2 = extractTypedConstraints('within 25 mins under ₹350, not very spicy');
    expect(c2.maxEtaMin).toBe(25);
    expect(c2.maxPriceRupees).toBe(350);
    expect(c2.minSpice).toBeUndefined();

    const c3 = extractTypedConstraints('30 min ke andar 250 tak kuch pure veg lao');
    expect(c3.maxEtaMin).toBe(30);
    expect(c3.maxPriceRupees).toBe(250);
    expect(c3.diet).toBe('veg');
  });

  it('/mcp returns WWW-Authenticate Bearer on 401 and /.well-known/* returns clean JSON 404', async () => {
    const app = createApp({
      checkDb: async () => ({ status: 'connected' }),
      authStore,
      domainStore,
      clock: () => now,
    });

    const unauthMcp = await app.request('/mcp', { method: 'POST' });
    expect(unauthMcp.status).toBe(401);
    expect(unauthMcp.headers.get('www-authenticate')).toContain('Bearer');

    const badMcp = await app.request('/mcp', {
      method: 'POST',
      headers: { authorization: 'Bearer tg_mcp_invalid' },
    });
    expect(badMcp.status).toBe(401);
    expect(badMcp.headers.get('www-authenticate')).toContain('Bearer');

    const wellKnown = await app.request('/.well-known/oauth-protected-resource');
    expect(wellKnown.status).toBe(404);
    expect(wellKnown.headers.get('content-type')).toContain('application/json');
  });

  it('clears expired pendingConfirmationId deterministically on plain yes without calling LLM and isolates winning candidate chits', async () => {
    let attempt = 0;
    const crashingThenSucceeding = new MockLanguageModelV4({
      provider: 'gemini',
      modelId: 'gemini-3.5-flash-lite',
      doGenerate: async () => {
        attempt += 1;
        if (attempt === 1) {
          return {
            content: [
              {
                type: 'tool-call',
                toolCallId: 'tc_fail_1',
                toolName: 'view_cart',
                input: JSON.stringify({}),
              },
            ],
            finishReason: { unified: 'tool-calls', raw: 'tool_calls' },
            usage: {
              inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 },
              outputTokens: { total: 5, text: 5, reasoning: 0 },
            },
            warnings: [],
          };
        }
        if (attempt === 2) {
          throw new Error('upstream 503 after first tool call');
        }
        return {
          content: [{ type: 'text', text: 'Here are open vegetarian spots in Bengaluru.' }],
          finishReason: { unified: 'stop', raw: 'stop' },
          usage: {
            inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 },
            outputTokens: { total: 10, text: 10, reasoning: 0 },
          },
          warnings: [],
        };
      },
    });

    const app = createApp({
      checkDb: async () => ({ status: 'connected' }),
      authStore,
      domainStore,
      clock: () => now,
      genieModels: [
        { provider: 'mock', modelId: 'cand-1', model: crashingThenSucceeding },
        { provider: 'mock', modelId: 'cand-2', model: crashingThenSucceeding },
      ],
    });

    const signup = await app.request('/api/auth/signup', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        email: 'confirm-expire@example.com',
        password: 'strong-password-123',
        name: 'Audit Tester',
        addressText: 'MG Road, Bengaluru',
        city: 'Bengaluru',
        diet: 'veg',
        allergens: [],
      }),
    });
    const { token } = (await signup.json()) as { token: string };

    // Add + preview, then expire stub by advancing clock 6 minutes
    await app.request('/api/cart/items', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify({ dishId: 'D0001', quantity: 1 }),
    });
    const prev = (await (
      await app.request('/api/orders/preview', {
        method: 'POST',
        headers: { authorization: `Bearer ${token}` },
      })
    ).json()) as { preview: { confirmationId: string } };
    expect(prev.preview.confirmationId).toBeTruthy();

    now = new Date(now.getTime() + 6 * 60 * 1000);

    const beforeCalls = attempt;
    const confirmExpired = await app.request('/api/chat', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify({
        message: 'yes',
        pendingConfirmationId: prev.preview.confirmationId,
      }),
    });
    expect(confirmExpired.status).toBe(200);
    const body = (await confirmExpired.json()) as {
      modelUsed: string;
      pendingConfirmationId: string | null;
      awaitingAmountConfirmation: boolean;
      placedOrder: unknown;
      chits: Array<{ errorCode?: string }>;
    };
    expect(attempt).toBe(beforeCalls); // Never fell through to LLM
    expect(body.modelUsed).toBe('server-confirm');
    expect(body.pendingConfirmationId).toBeNull();
    expect(body.awaitingAmountConfirmation).toBe(false);
    expect(body.placedOrder).toBeNull();
    expect(body.chits[0]?.errorCode).toBe('CONFIRMATION_INVALID');

    // Candidate 1 fails after calling view_cart; Candidate 2 returns cleanly over SSE
    // and done.chits must NOT retain Candidate 1's failed partial view_cart chit.
    const sseRes = await app.request('/api/chat?stream=1', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'text/event-stream',
        authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ message: 'show veg kitchens' }),
    });
    expect(sseRes.status).toBe(200);
    const sseText = await sseRes.text();
    const doneFrame = sseText
      .split('\n\n')
      .find((f) => f.includes('event: done'));
    expect(doneFrame).toBeTruthy();
    const doneJsonLine = doneFrame!
      .split('\n')
      .find((l) => l.startsWith('data:'))!
      .slice(5)
      .trim();
    const donePayload = JSON.parse(doneJsonLine) as { modelUsed: string; chits: unknown[] };
    expect(donePayload.modelUsed).toBe('cand-2');
    expect(donePayload.chits).toHaveLength(0);
  });

  it('blocks anonymous hijack of group-order lines created without guestKey, restricts /import to session tokens, and purges eval sessions/tokens cleanly', async () => {
    const app = createApp({
      checkDb: async () => ({ status: 'connected' }),
      authStore,
      domainStore,
      clock: () => now,
    });

    const signup = await app.request('/api/auth/signup', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        email: 'grp-host@example.com',
        password: 'strong-password-123',
        name: 'Host User',
        addressText: 'MG Road, Bengaluru',
        city: 'Bengaluru',
        diet: 'veg',
        allergens: [],
      }),
    });
    const { token: hostSessionToken } = (await signup.json()) as { token: string };

    // Mint an MCP token for the same host to verify token-scope separation on /import
    const mintRes = await app.request('/api/tokens', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${hostSessionToken}` },
      body: JSON.stringify({ label: 'Scoped MCP' }),
    });
    const { token: hostMcpToken } = (await mintRes.json()) as { token: string };

    const grp = (await (
      await app.request('/api/group-orders', {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${hostSessionToken}` },
        body: JSON.stringify({ title: 'Office Lunch' }),
      })
    ).json()) as { group: { shareCode: string } };

    const openBlrIds = new Set(
      restaurants.filter((r) => r.city === 'Bengaluru' && isRestaurantOpen(r, now)).map((r) => r.id),
    );
    const safeVegDish = dishes.find(
      (d) => openBlrIds.has(d.restaurantId) && d.vegType === 'veg',
    )!;
    expect(safeVegDish).toBeTruthy();

    // Initial guest row created without guestKey succeeds once
    const add1 = await app.request(`/api/group-orders/${grp.group.shareCode}/items`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ guestName: 'GuestOne', dishId: safeVegDish.id, quantity: 1 }),
    });
    expect(add1.status).toBe(200);

    // Subsequent unauthenticated guest attempt cannot hijack/overwrite GuestOne's line
    const hijack = await app.request(`/api/group-orders/${grp.group.shareCode}/items`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        guestName: 'GuestOne',
        dishId: safeVegDish.id,
        quantity: 9,
        guestKey: 'gk_attacker_claim',
      }),
    });
    expect(hijack.status).toBe(403);

    // Scoped MCP token cannot import into browser cart (sessionOnly enforced)
    const mcpImport = await app.request(`/api/group-orders/${grp.group.shareCode}/import`, {
      method: 'POST',
      headers: { authorization: `Bearer ${hostMcpToken}` },
    });
    expect(mcpImport.status).toBe(403);

    // Eval user purge removes associated auth tokens too
    const evalRes = await app.request('/api/eval/token', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ diet: 'veg', allergens: [], city: 'Bengaluru', budget: 500 }),
    });
    const { token: evalTok } = (await evalRes.json()) as { token: string };
    expect(await authStore.resolveToken(hashToken(evalTok), now)).not.toBeNull();

    const purged = await authStore.purgeExpiredEvalUsers(new Date(now.getTime() + 60_000));
    expect(purged).toBe(1);
    expect(await authStore.resolveToken(hashToken(evalTok), now)).toBeNull();
  });
});
