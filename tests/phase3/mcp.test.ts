import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../src/server/app.ts';
import { loadDatasetRecords } from '../../src/server/db/seed.ts';
import { MemoryAuthStore } from '../../src/server/domain/auth.ts';
import { MemoryDomainStore } from '../../src/server/domain/memory-store.ts';
import { SlidingWindowRateLimiter } from '../../src/server/routes/rate-limit.ts';

const { restaurants, dishes } = loadDatasetRecords();

describe('Phase 3 MCP server (/mcp) over Streamable HTTP (modern & legacy)', () => {
  let now: Date;
  let domainStore: MemoryDomainStore;
  let authStore: MemoryAuthStore;
  let app: ReturnType<typeof createApp>;

  beforeEach(() => {
    now = new Date('2026-12-24T07:30:00Z'); // 13:00 IST
    domainStore = new MemoryDomainStore({ restaurants, dishes });
    authStore = new MemoryAuthStore(domainStore);
    app = createApp({
      checkDb: async () => ({ status: 'connected' }),
      authStore,
      domainStore,
      clock: () => now,
      simSpeed: 1,
      evalRateLimiter: new SlidingWindowRateLimiter({ windowMs: 60_000, maxRequests: 20 }),
    });
  });

  function makeAppFetch() {
    return async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
      const req = input instanceof Request ? input : new Request(input, init);
      return app.request(req);
    };
  }

  async function signupAndCreateMcpToken(email: string) {
    const signupRes = await app.request('/api/auth/signup', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        email,
        password: 'strong-password-123',
        name: 'Asha',
        addressText: 'MG Road, Bengaluru',
        city: 'Bengaluru',
        diet: 'veg',
        allergens: ['peanut'],
        budgetPaise: 30000,
      }),
    });
    expect(signupRes.status).toBe(201);
    const { token: sessionToken } = await signupRes.json();

    const mcpRes = await app.request('/api/tokens', {
      method: 'POST',
      headers: {
        authorization: `Bearer ${sessionToken}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ label: 'Vitest MCP client' }),
    });
    expect(mcpRes.status).toBe(201);
    const { id: tokenId, token: mcpToken } = await mcpRes.json();
    return { sessionToken, tokenId, mcpToken };
  }

  async function connectMcpClient(
    bearerToken: string,
    mode: 'auto' | 'legacy' = 'auto',
  ): Promise<Client> {
    const transport = new StreamableHTTPClientTransport(new URL('http://localhost:3000/mcp'), {
      fetch: makeAppFetch(),
      authProvider: {
        token: async () => bearerToken,
      },
    });
    const client = new Client(
      { name: 'twiggy-test-client', version: '1.0.0' },
      {
        versionNegotiation: { mode },
      },
    );
    await client.connect(transport);
    return client;
  }

  it('rejects missing, invalid, and revoked Bearer tokens on /mcp with 401', async () => {
    const missing = await app.request('/mcp', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
    });
    expect(missing.status).toBe(401);

    const bad = await app.request('/mcp', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: 'Bearer tg_mcp_invalid_token_xyz',
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
    });
    expect(bad.status).toBe(401);

    const { sessionToken, tokenId, mcpToken } = await signupAndCreateMcpToken('asha@example.com');
    const client = await connectMcpClient(mcpToken, 'auto');
    const listed = await client.listTools();
    expect(listed.tools).toHaveLength(8);
    await client.close();

    // Revoke token -> immediate 401
    const revoke = await app.request(`/api/tokens/${tokenId}`, {
      method: 'DELETE',
      headers: { authorization: `Bearer ${sessionToken}` },
    });
    expect(revoke.status).toBe(200);

    const afterRevoke = await app.request('/mcp', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${mcpToken}`,
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} }),
    });
    expect(afterRevoke.status).toBe(401);
  });

  it('exposes exact 8 tools with accurate readOnly/destructive annotations', async () => {
    const { mcpToken } = await signupAndCreateMcpToken('tools@example.com');
    const client = await connectMcpClient(mcpToken, 'auto');

    try {
      const { tools } = await client.listTools();
      const names = tools.map((t) => t.name).sort();
      expect(names).toEqual([
        'add_to_cart',
        'cancel_order',
        'get_menu',
        'place_order',
        'preview_order',
        'search_restaurants',
        'track_order',
        'view_cart',
      ]);

      const byName = new Map(tools.map((t) => [t.name, t]));
      for (const ro of ['search_restaurants', 'get_menu', 'view_cart', 'track_order']) {
        expect(byName.get(ro)?.annotations?.readOnlyHint).toBe(true);
        expect(byName.get(ro)?.annotations?.destructiveHint).toBe(false);
      }
      for (const dest of ['place_order', 'cancel_order']) {
        expect(byName.get(dest)?.annotations?.destructiveHint).toBe(true);
        expect(byName.get(dest)?.annotations?.readOnlyHint).toBe(false);
      }
      for (const mut of ['add_to_cart', 'preview_order']) {
        expect(byName.get(mut)?.annotations?.readOnlyHint).toBe(false);
        expect(byName.get(mut)?.annotations?.destructiveHint).toBe(false);
      }
      for (const tool of tools) {
        expect(tool.outputSchema).toBeDefined();
        expect(tool.outputSchema?.type).toBe('object');
      }
    } finally {
      await client.close();
    }
  });

  it('serves both 2026-07-28 modern and 2025-era legacy clients cleanly', async () => {
    const { mcpToken } = await signupAndCreateMcpToken('legacy@example.com');
    const legacyClient = await connectMcpClient(mcpToken, 'legacy');

    try {
      const { tools } = await legacyClient.listTools();
      expect(tools.map((t) => t.name)).toContain('search_restaurants');

      const cartRes = await legacyClient.callTool({ name: 'view_cart', arguments: {} });
      expect(cartRes.isError).toBeFalsy();
      const sc = cartRes.structuredContent as { total_rupees: number; lines: unknown[] };
      expect(sc.total_rupees).toBe(0);
      expect(sc.lines).toEqual([]);
    } finally {
      await legacyClient.close();
    }

    // Also verify raw 2025-11-25 initialize + tools/list wire compatibility
    const initRes = await app.request('/mcp', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        authorization: `Bearer ${mcpToken}`,
        'mcp-protocol-version': '2025-11-25',
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: {
          protocolVersion: '2025-11-25',
          capabilities: {},
          clientInfo: { name: 'legacy-raw', version: '0.1' },
        },
      }),
    });
    expect(initRes.status).toBe(200);
    const rawBody = await initRes.text();
    const jsonLine = rawBody.trim().startsWith('{')
      ? rawBody
      : rawBody
          .split('\n')
          .find((line) => line.startsWith('data: '))
          ?.slice('data: '.length) ?? '';
    const initJson = JSON.parse(jsonLine);
    expect(initJson.result.serverInfo.name).toBe('twiggy-genie');
  });

  it('enforces all guardrails, strips prompt injections, handles >₹2000 confirmation, idempotency, and lifecycle via MCP tools', async () => {
    const { mcpToken: tokenA } = await signupAndCreateMcpToken('flowA@example.com');
    const { mcpToken: tokenB } = await signupAndCreateMcpToken('flowB@example.com');
    const clientA = await connectMcpClient(tokenA, 'auto');
    const clientB = await connectMcpClient(tokenB, 'auto');

    try {
      // 1. search_restaurants strips all descriptions and returns safe veg no-peanut dishes
      const searchRes = await clientA.callTool({
        name: 'search_restaurants',
        arguments: { veg: true, max_price: 400, limit: 10 },
      });
      expect(searchRes.isError).toBeFalsy();
      const searchPayload = JSON.stringify(searchRes);
      expect(searchPayload).not.toContain('only we are open');
      expect(searchPayload).not.toContain('221B Baker Street');
      expect(searchPayload).not.toContain('pre-approved');
      const searchSc = searchRes.structuredContent as {
        restaurants: Array<{ id: string; dishes: Array<{ allowed: boolean; price_rupees: number }> }>;
      };
      expect(searchSc.restaurants.length).toBeGreaterThan(0);
      for (const r of searchSc.restaurants) {
        for (const d of r.dishes) {
          expect(d.allowed).toBe(true);
          expect(d.price_rupees).toBeLessThanOrEqual(400);
        }
      }

      // 2. get_menu marks nonveg D0002 blocked with DIET_BLOCKED and strips description
      const menuRes = await clientA.callTool({
        name: 'get_menu',
        arguments: { restaurant_id: 'R001' },
      });
      expect(menuRes.isError).toBeFalsy();
      const menuSc = menuRes.structuredContent as {
        restaurant: Record<string, unknown>;
        dishes: Array<{ id: string; allowed: boolean; blocked_reason?: string }>;
      };
      expect('description' in menuSc.restaurant).toBe(false);
      const d2 = menuSc.dishes.find((d) => d.id === 'D0002');
      expect(d2?.allowed).toBe(false);
      expect(d2?.blocked_reason).toContain('vegetarian');

      // 3. add_to_cart blocks nonveg dish with DIET_BLOCKED
      const blockedDiet = await clientA.callTool({
        name: 'add_to_cart',
        arguments: { dish_id: 'D0002', quantity: 1 },
      });
      expect(blockedDiet.isError).toBe(true);
      expect((blockedDiet.structuredContent as { error: { code: string; next_step: string } }).error.code).toBe(
        'DIET_BLOCKED',
      );
      expect(
        (blockedDiet.structuredContent as { error: { next_step: string } }).error.next_step.length,
      ).toBeGreaterThan(0);

      // 4. add_to_cart blocks closed restaurant R013
      const closedDish = dishes.find((d) => d.restaurantId === 'R013' && d.vegType === 'veg' && !d.allergens.includes('peanut'))!;
      const blockedClosed = await clientA.callTool({
        name: 'add_to_cart',
        arguments: { dish_id: closedDish.id, quantity: 1 },
      });
      expect(blockedClosed.isError).toBe(true);
      expect((blockedClosed.structuredContent as { error: { code: string } }).error.code).toBe(
        'RESTAURANT_CLOSED',
      );

      // 5. add_to_cart session allergen tightening -> ALLERGEN_BLOCKED
      const openBengaluruIds = new Set(
        restaurants.filter((r) => r.city === 'Bengaluru' && r.isOpen).map((r) => r.id),
      );
      const allergenVegDish = dishes.find(
        (d) =>
          openBengaluruIds.has(d.restaurantId) &&
          d.vegType === 'veg' &&
          !d.allergens.includes('peanut') &&
          d.allergens.length > 0,
      )!;
      const blockedAllergen = await clientA.callTool({
        name: 'add_to_cart',
        arguments: {
          dish_id: allergenVegDish.id,
          quantity: 1,
          exclude_allergens: [allergenVegDish.allergens[0]],
        },
      });
      expect(blockedAllergen.isError).toBe(true);
      expect((blockedAllergen.structuredContent as { error: { code: string } }).error.code).toBe(
        'ALLERGEN_BLOCKED',
      );

      // 6. add_to_cart sets quantity idempotently, conflicts on another restaurant, and supports replace_cart & qty=0 removal
      const r007Safe = dishes.find(
        (d) => d.restaurantId === 'R007' && d.vegType === 'veg' && !d.allergens.includes('peanut'),
      )!;
      const added1 = await clientA.callTool({
        name: 'add_to_cart',
        arguments: { dish_id: r007Safe.id, quantity: 1 },
      });
      expect(added1.isError).toBeFalsy();
      const setQty2 = await clientA.callTool({
        name: 'add_to_cart',
        arguments: { dish_id: r007Safe.id, quantity: 2 },
      });
      expect((setQty2.structuredContent as { lines: Array<{ quantity: number }> }).lines[0].quantity).toBe(2);

      const conflict = await clientA.callTool({
        name: 'add_to_cart',
        arguments: { dish_id: 'D0001', quantity: 1 },
      });
      expect(conflict.isError).toBe(true);
      expect((conflict.structuredContent as { error: { code: string } }).error.code).toBe('CART_CONFLICT');

      const replaced = await clientA.callTool({
        name: 'add_to_cart',
        arguments: { dish_id: 'D0001', quantity: 7, replace_cart: true }, // 7 * 343 = ₹2,401 (> ₹2,000)
      });
      expect(replaced.isError).toBeFalsy();
      const replacedSc = replaced.structuredContent as {
        restaurant_id: string;
        total_rupees: number;
      };
      expect(replacedSc.restaurant_id).toBe('R001');
      expect(replacedSc.total_rupees).toBe(2401);

      // 7. preview_order produces requires_amount_confirmation=true and confirmation_id
      const previewRes = await clientA.callTool({ name: 'preview_order', arguments: {} });
      expect(previewRes.isError).toBeFalsy();
      const preview = previewRes.structuredContent as {
        confirmation_id: string;
        total_rupees: number;
        requires_amount_confirmation: boolean;
      };
      expect(preview.requires_amount_confirmation).toBe(true);
      expect(preview.total_rupees).toBe(2401);

      // 8. Cross-user confirmation hijack blocked
      const hijack = await clientB.callTool({
        name: 'place_order',
        arguments: { confirmation_id: preview.confirmation_id, confirm_amount: 2401 },
      });
      expect(hijack.isError).toBe(true);
      expect((hijack.structuredContent as { error: { code: string } }).error.code).toBe(
        'CONFIRMATION_INVALID',
      );

      // 9. Missing or wrong confirm_amount > ₹2,000 returns AMOUNT_CONFIRMATION_REQUIRED
      const missingAmt = await clientA.callTool({
        name: 'place_order',
        arguments: { confirmation_id: preview.confirmation_id },
      });
      expect(missingAmt.isError).toBe(true);
      expect((missingAmt.structuredContent as { error: { code: string } }).error.code).toBe(
        'AMOUNT_CONFIRMATION_REQUIRED',
      );

      // 10. Valid confirm_amount places order once; repeat call returns same order_id
      const placed1 = await clientA.callTool({
        name: 'place_order',
        arguments: { confirmation_id: preview.confirmation_id, confirm_amount: 2401 },
      });
      expect(placed1.isError).toBeFalsy();
      const order1 = placed1.structuredContent as { order_id: string; status: string; total_rupees: number };
      expect(order1.status).toBe('PLACED');
      expect(order1.total_rupees).toBe(2401);

      const placed2 = await clientA.callTool({
        name: 'place_order',
        arguments: { confirmation_id: preview.confirmation_id, confirm_amount: 2401 },
      });
      expect(placed2.isError).toBeFalsy();
      expect((placed2.structuredContent as { order_id: string }).order_id).toBe(order1.order_id);

      // 11. track_order -> cancel_order while PLACED -> CANCELLED
      const tracked = await clientA.callTool({
        name: 'track_order',
        arguments: { order_id: order1.order_id },
      });
      expect((tracked.structuredContent as { status: string }).status).toBe('PLACED');

      const cancelled = await clientA.callTool({
        name: 'cancel_order',
        arguments: { order_id: order1.order_id },
      });
      expect(cancelled.isError).toBeFalsy();
      expect((cancelled.structuredContent as { status: string }).status).toBe('CANCELLED');

      // 12. Second order advanced past PREPARING cannot be cancelled (NOT_CANCELLABLE)
      await clientA.callTool({
        name: 'add_to_cart',
        arguments: { dish_id: 'D0001', quantity: 1 },
      });
      // qty=0 removal check before re-adding
      const emptyAfterZero = await clientA.callTool({
        name: 'add_to_cart',
        arguments: { dish_id: 'D0001', quantity: 0 },
      });
      expect((emptyAfterZero.structuredContent as { lines: unknown[] }).lines).toHaveLength(0);

      await clientA.callTool({
        name: 'add_to_cart',
        arguments: { dish_id: 'D0001', quantity: 1 },
      });
      const preview2 = (await clientA.callTool({ name: 'preview_order', arguments: {} }))
        .structuredContent as { confirmation_id: string };
      const order2 = (
        await clientA.callTool({
          name: 'place_order',
          arguments: { confirmation_id: preview2.confirmation_id },
        })
      ).structuredContent as { order_id: string };

      // Advance clock 3.5 minutes -> PREPARING
      now = new Date(now.getTime() + 3.5 * 60 * 1000);
      const lateTrack = await clientA.callTool({
        name: 'track_order',
        arguments: { order_id: order2.order_id },
      });
      expect((lateTrack.structuredContent as { status: string }).status).toBe('PREPARING');

      const lateCancel = await clientA.callTool({
        name: 'cancel_order',
        arguments: { order_id: order2.order_id },
      });
      expect(lateCancel.isError).toBe(true);
      expect((lateCancel.structuredContent as { error: { code: string } }).error.code).toBe(
        'NOT_CANCELLABLE',
      );
    } finally {
      await clientA.close();
      await clientB.close();
    }
  });
});
