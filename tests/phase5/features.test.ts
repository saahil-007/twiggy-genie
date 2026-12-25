import { MockLanguageModelV4 } from 'ai/test';
import { beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../src/server/app.ts';
import {
  extractTypedConstraints,
  isPlainYesConfirmation,
} from '../../src/server/agent/constraints.ts';
import { buildGenieSystemPrompt } from '../../src/server/agent/service.ts';
import { loadDatasetRecords } from '../../src/server/db/seed.ts';
import { MemoryAuthStore } from '../../src/server/domain/auth.ts';
import { getMealSlotInIst } from '../../src/server/domain/context.ts';
import { MemoryDomainStore } from '../../src/server/domain/memory-store.ts';
import { SlidingWindowRateLimiter } from '../../src/server/routes/rate-limit.ts';

const { restaurants, dishes } = loadDatasetRecords();

const V4_USAGE = {
  inputTokens: { total: 35, noCache: 35, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 18, text: 18, reasoning: 0 },
};

describe('Phase 5 G1-G3 and Bonus features (streaming, preference memory, SSE tracking, Hinglish, time/weather, group links)', () => {
  let now: Date;
  let domainStore: MemoryDomainStore;
  let authStore: MemoryAuthStore;

  beforeEach(() => {
    now = new Date('2026-12-24T07:30:00Z'); // 13:00 IST (Lunch, Bengaluru kitchens open)
    domainStore = new MemoryDomainStore({ restaurants, dishes });
    authStore = new MemoryAuthStore(domainStore);
  });

  it('parses Hinglish constraints, dietary terms, spice levels, and confirmations', () => {
    const c = extractTypedConstraints(
      'kuch teekha shakahari 300 ke andar 25 min mein, bina moongfali aur kaju nahi',
    );
    expect(c.diet).toBe('veg');
    expect(c.maxPriceRupees).toBe(300);
    expect(c.maxEtaMin).toBe(25);
    expect(c.minSpice).toBe(3);
    expect(c.excludeAllergens).toEqual(['peanut', 'tree_nut']);

    const mild = extractTypedConstraints('kam teekha jain food bina doodh');
    expect(mild.diet).toBe('jain');
    expect(mild.minSpice).toBeUndefined();
    expect(mild.excludeAllergens).toEqual(['dairy']);

    expect(isPlainYesConfirmation('theek hai')).toBe(true);
    expect(isPlainYesConfirmation('haanji!')).toBe(true);
    expect(isPlainYesConfirmation('kar do')).toBe(true);
    expect(isPlainYesConfirmation('theek hai aur ek naan add')).toBe(false);
    expect(isPlainYesConfirmation('haanji par kam teekha')).toBe(false);
  });

  it('streams text deltas and chits over POST /api/chat?stream=1 (G1)', async () => {
    const mockModel = new MockLanguageModelV4({
      provider: 'mock',
      modelId: 'mock-stream-1',
      doGenerate: async () => ({
        content: [{ type: 'text', text: 'Here are spicy veg options under ₹300.' }],
        finishReason: { unified: 'stop', raw: 'stop' },
        usage: V4_USAGE,
        warnings: [],
      }),
    });

    const app = createApp({
      checkDb: async () => ({ status: 'connected' }),
      authStore,
      domainStore,
      clock: () => now,
      genieModels: [{ provider: 'mock', modelId: 'mock-stream-1', model: mockModel }],
    });

    const signup = await app.request('/api/auth/signup', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        email: 'stream@example.com',
        password: 'strong-password-123',
        name: 'Stream Tester',
        addressText: 'MG Road, Bengaluru',
        city: 'Bengaluru',
        diet: 'veg',
        allergens: [],
      }),
    });
    const { token } = await signup.json();

    const res = await app.request('/api/chat?stream=1', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ message: 'spicy veg under ₹300' }),
    });
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/event-stream');
    const bodyText = await res.text();
    expect(bodyText).toContain('event: text');
    expect(bodyText).toContain('Here are spicy veg options under ₹300.');
    expect(bodyText).toContain('event: done');
  });

  it('surfaces non-PII preference memory (G2) and IST time/weather suggestions', async () => {
    expect(getMealSlotInIst(new Date('2026-12-24T03:00:00Z')).mealSlot).toBe('Breakfast'); // 08:30 IST
    expect(getMealSlotInIst(new Date('2026-12-24T07:30:00Z')).mealSlot).toBe('Lunch'); // 13:00 IST
    expect(getMealSlotInIst(new Date('2026-12-24T11:30:00Z')).mealSlot).toBe('Evening snacks'); // 17:00 IST
    expect(getMealSlotInIst(new Date('2026-12-24T14:30:00Z')).mealSlot).toBe('Dinner'); // 20:00 IST

    const weatherMock: typeof fetch = async () =>
      new Response(
        JSON.stringify({ current: { temperature_2m: 22.4, weather_code: 63 } }), // moderate rain
        { status: 200, headers: { 'content-type': 'application/json' } },
      );

    const app = createApp({
      checkDb: async () => ({ status: 'connected' }),
      authStore,
      domainStore,
      clock: () => now,
      weatherFetch: weatherMock,
    });

    const signup = await app.request('/api/auth/signup', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        email: 'usual@example.com',
        password: 'strong-password-123',
        name: 'Private Host Name',
        phone: '9888777666',
        addressText: '12 Private Road, Indiranagar, Bengaluru',
        city: 'Bengaluru',
        diet: 'veg',
        allergens: ['peanut'],
      }),
    });
    const { token, user } = await signup.json();

    // Find a safe veg dish in Bengaluru without peanut and place 1 order
    const searchRes = await app.request('/api/restaurants?limit=3', {
      headers: { authorization: `Bearer ${token}` },
    });
    const { restaurants: found } = await searchRes.json();
    const firstDish = found[0].dishes[0];

    await app.request('/api/cart/items', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify({ dishId: firstDish.id, quantity: 2 }),
    });
    const prev = await (
      await app.request('/api/orders/preview', {
        method: 'POST',
        headers: { authorization: `Bearer ${token}` },
      })
    ).json();
    await app.request('/api/orders', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify({ confirmationId: prev.preview.confirmationId }),
    });

    const suggRes = await app.request('/api/suggestions', {
      headers: { authorization: `Bearer ${token}` },
    });
    expect(suggRes.status).toBe(200);
    const sugg = await suggRes.json();
    expect(sugg.mealSlot).toBe('Lunch');
    expect(sugg.weather.condition).toBe('rainy');
    expect(sugg.favorites).toHaveLength(1);
    expect(sugg.favorites[0].restaurantId).toBe(found[0].restaurant.id);
    expect(sugg.prompts[0]).toContain(`Order my usual from ${sugg.favorites[0].restaurantName}`);

    // Verify Genie prompt contains preference memory and ZERO PII
    const prompt = buildGenieSystemPrompt(user, { excludeAllergens: [] }, null, false, {
      favorites: sugg.favorites,
      mealSlot: sugg.mealSlot,
      weatherSummary: sugg.weather.summary,
    });
    expect(prompt).toContain(sugg.favorites[0].restaurantName);
    expect(prompt).not.toContain('Private Host Name');
    expect(prompt).not.toContain('9888777666');
    expect(prompt).not.toContain('12 Private Road');
    expect(prompt).not.toContain('usual@example.com');
  });

  it('pushes live order lifecycle transitions via GET /api/orders/:id/stream and isolates users (G3)', async () => {
    const app = createApp({
      checkDb: async () => ({ status: 'connected' }),
      authStore,
      domainStore,
      clock: () => now,
      simSpeed: 500, // Fast simulator so PLACED -> ACCEPTED/PREPARING/DELIVERED advances quickly on clock jump
      orderStreamIntervalMs: 250,
    });

    const u1 = await (
      await app.request('/api/auth/signup', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          email: 'stream1@example.com',
          password: 'strong-password-123',
          name: 'U1',
          addressText: 'MG Road, Bengaluru',
          city: 'Bengaluru',
          diet: 'veg',
          allergens: [],
        }),
      })
    ).json();

    const u2 = await (
      await app.request('/api/auth/signup', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          email: 'stream2@example.com',
          password: 'strong-password-123',
          name: 'U2',
          addressText: 'MG Road, Bengaluru',
          city: 'Bengaluru',
          diet: 'veg',
          allergens: [],
        }),
      })
    ).json();

    const search = await (
      await app.request('/api/restaurants?limit=1', {
        headers: { authorization: `Bearer ${u1.token}` },
      })
    ).json();
    const dish = search.restaurants[0].dishes[0];

    await app.request('/api/cart/items', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${u1.token}` },
      body: JSON.stringify({ dishId: dish.id, quantity: 1 }),
    });
    const prev = await (
      await app.request('/api/orders/preview', {
        method: 'POST',
        headers: { authorization: `Bearer ${u1.token}` },
      })
    ).json();
    const created = await (
      await app.request('/api/orders', {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${u1.token}` },
        body: JSON.stringify({ confirmationId: prev.preview.confirmationId }),
      })
    ).json();
    const orderId = created.order.orderId;

    // Cross-user access denied
    const unauthStream = await app.request(`/api/orders/${orderId}/stream`, {
      headers: { authorization: `Bearer ${u2.token}` },
    });
    expect(unauthStream.status).toBe(404);

    // Advance simulated clock past full delivery window and read single SSE frame
    now = new Date(now.getTime() + 60 * 60 * 1000);
    const streamRes = await app.request(`/api/orders/${orderId}/stream`, {
      headers: { authorization: `Bearer ${u1.token}` },
    });
    expect(streamRes.status).toBe(200);
    expect(streamRes.headers.get('content-type')).toContain('text/event-stream');
    const sseBody = await streamRes.text();
    expect(sseBody).toContain('event: status');
    expect(sseBody).toContain('"status":"DELIVERED"');
  });

  it('enforces host diet and allergen guardrails on shared-link group orders and imports cleanly', async () => {
    const app = createApp({
      checkDb: async () => ({ status: 'connected' }),
      authStore,
      domainStore,
      clock: () => now,
      groupRateLimiter: new SlidingWindowRateLimiter({ windowMs: 60_000, maxRequests: 100 }),
    });

    const host = await (
      await app.request('/api/auth/signup', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          email: 'host@example.com',
          password: 'strong-password-123',
          name: 'Asha Host',
          phone: '9990001112',
          addressText: '77 Secret Street, Bengaluru',
          city: 'Bengaluru',
          diet: 'veg',
          allergens: ['peanut'],
        }),
      })
    ).json();

    const stranger = await (
      await app.request('/api/auth/signup', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          email: 'stranger@example.com',
          password: 'strong-password-123',
          name: 'Stranger',
          addressText: 'MG Road, Bengaluru',
          city: 'Bengaluru',
          diet: 'nonveg',
          allergens: [],
        }),
      })
    ).json();

    const createdRes = await app.request('/api/group-orders', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${host.token}` },
      body: JSON.stringify({ title: 'Team Lunch Table' }),
    });
    expect(createdRes.status).toBe(201);
    const { group } = await createdRes.json();
    expect(group.shareCode).toMatch(/^grp_/);
    const rawViewText = JSON.stringify(group);
    expect(rawViewText).not.toContain('host@example.com');
    expect(rawViewText).not.toContain('9990001112');
    expect(rawViewText).not.toContain('77 Secret Street');

    // Find a Bengaluru open restaurant with a safe veg dish, a peanut dish, and another restaurant
    const openRests = restaurants.filter((r) => r.city === 'Bengaluru' && r.isOpen);
    const peanutDish = dishes.find(
      (d) =>
        openRests.some((r) => r.id === d.restaurantId) &&
        d.allergens.includes('peanut'),
    );
    const nonVegDish = dishes.find(
      (d) =>
        openRests.some((r) => r.id === d.restaurantId) &&
        d.vegType === 'nonveg',
    );
    const safeMenuRes = await (await app.request(`/api/group-orders/${group.shareCode}/menu`)).json();
    expect(safeMenuRes.restaurants.length).toBeGreaterThan(0);
    const chosenRestId = safeMenuRes.restaurants[0].restaurant.id;
    const safeDish = safeMenuRes.restaurants[0].dishes[0];
    const otherRest = safeMenuRes.restaurants.find((r: { restaurant: { id: string } }) => r.restaurant.id !== chosenRestId);

    // Friend 1 tries peanut dish -> BLOCKED
    if (peanutDish) {
      const peanutRes = await app.request(`/api/group-orders/${group.shareCode}/items`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ guestName: 'Rohan', dishId: peanutDish.id, quantity: 1 }),
      });
      expect(peanutRes.status).toBe(400);
      const errBody = await peanutRes.json();
      expect(errBody.error.code).toBe('ALLERGEN_BLOCKED');
    }

    // Friend 1 tries non-veg dish -> BLOCKED
    if (nonVegDish) {
      const nvRes = await app.request(`/api/group-orders/${group.shareCode}/items`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ guestName: 'Rohan', dishId: nonVegDish.id, quantity: 1 }),
      });
      expect(nvRes.status).toBe(400);
      const errBody = await nvRes.json();
      expect(errBody.error.code).toBe('DIET_BLOCKED');
    }

    // Friend adds allowed safe dish -> SUCCEEDS & locks kitchen
    const addOk = await app.request(`/api/group-orders/${group.shareCode}/items`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ guestName: 'Rohan', dishId: safeDish.id, quantity: 2 }),
    });
    expect(addOk.status).toBe(200);
    const afterAdd = await addOk.json();
    expect(afterAdd.group.restaurantId).toBe(chosenRestId);
    expect(afterAdd.group.lines).toHaveLength(1);
    expect(afterAdd.group.lines[0].guestName).toBe('Rohan');

    // Cross-kitchen item blocked with CART_CONFLICT
    if (otherRest?.dishes?.[0]) {
      const conflictRes = await app.request(`/api/group-orders/${group.shareCode}/items`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ guestName: 'Meera', dishId: otherRest.dishes[0].id, quantity: 1 }),
      });
      expect(conflictRes.status).toBe(409);
      const conflictBody = await conflictRes.json();
      expect(conflictBody.error.code).toBe('CART_CONFLICT');
    }

    // Non-host cannot import host's group order
    const forbiddenImport = await app.request(`/api/group-orders/${group.shareCode}/import`, {
      method: 'POST',
      headers: { authorization: `Bearer ${stranger.token}` },
    });
    expect(forbiddenImport.status).toBe(403);

    // Host imports into host cart -> verified & ready for preview/checkout
    const importRes = await app.request(`/api/group-orders/${group.shareCode}/import`, {
      method: 'POST',
      headers: { authorization: `Bearer ${host.token}` },
    });
    expect(importRes.status).toBe(200);
    const { cart } = await importRes.json();
    expect(cart.restaurantId).toBe(chosenRestId);
    expect(cart.lines[0].quantity).toBe(2);
  });
});
