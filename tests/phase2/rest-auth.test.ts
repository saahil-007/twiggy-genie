import { beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../src/server/app.ts';
import { loadDatasetRecords } from '../../src/server/db/seed.ts';
import { MemoryAuthStore, verifyPassword } from '../../src/server/domain/auth.ts';
import { CITY_CENTERS } from '../../src/server/domain/eta.ts';
import { MemoryDomainStore } from '../../src/server/domain/memory-store.ts';
import { SlidingWindowRateLimiter } from '../../src/server/routes/rate-limit.ts';

const { restaurants, dishes } = loadDatasetRecords();

describe('Phase 2 REST, Auth, MCP Tokens & Eval Token contracts', () => {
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
      evalRateLimiter: new SlidingWindowRateLimiter({ windowMs: 60_000, maxRequests: 5 }),
    });
  });

  async function signup(email: string, overrides: Record<string, unknown> = {}) {
    return app.request('/api/auth/signup', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        email,
        password: 'strong-password-123',
        name: 'Kiran',
        addressText: 'Indiranagar, Bengaluru',
        city: 'Bengaluru',
        diet: 'veg',
        allergens: ['peanut'],
        ...overrides,
      }),
    });
  }

  it('supports signup with argon2id password hashing, duplicate conflict, login, and logout', async () => {
    const res1 = await signup('kiran@example.com');
    expect(res1.status).toBe(201);
    const body1 = await res1.json();
    expect(body1.token).toMatch(/^tgs_/);
    expect(body1.user.email).toBe('kiran@example.com');
    expect('passwordHash' in body1.user).toBe(false);

    // Verify stored password hash is argon2id
    const stored = await authStore.findUserWithPasswordByEmail('kiran@example.com');
    expect(stored?.passwordHash).toMatch(/^\$argon2id\$/);
    expect(await verifyPassword(stored!.passwordHash, 'strong-password-123')).toBe(true);

    // Duplicate email -> 409
    const dup = await signup('kiran@example.com');
    expect(dup.status).toBe(409);

    // Wrong password -> 401
    const badLogin = await app.request('/api/auth/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'kiran@example.com', password: 'wrong' }),
    });
    expect(badLogin.status).toBe(401);

    // Logout revokes session token
    const logoutRes = await app.request('/api/auth/logout', {
      method: 'POST',
      headers: { authorization: `Bearer ${body1.token}` },
    });
    expect(logoutRes.status).toBe(200);

    const afterLogout = await app.request('/api/profile', {
      headers: { authorization: `Bearer ${body1.token}` },
    });
    expect(afterLogout.status).toBe(401);
  });

  it('creates 32-byte MCP tokens shown once, hides hashes on list, and enforces owner revocation', async () => {
    const s1 = await (await signup('a@example.com')).json();
    const s2 = await (await signup('b@example.com')).json();

    const createTok = await app.request('/api/tokens', {
      method: 'POST',
      headers: {
        authorization: `Bearer ${s1.token}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ label: 'Cursor local' }),
    });
    expect(createTok.status).toBe(201);
    const tok = await createTok.json();
    expect(tok.token).toMatch(/^tg_mcp_/);

    // List hides raw token and tokenHash
    const listRes = await app.request('/api/tokens', {
      headers: { authorization: `Bearer ${s1.token}` },
    });
    const listBody = await listRes.json();
    expect(listBody.tokens).toHaveLength(1);
    expect('token' in listBody.tokens[0]).toBe(false);
    expect('tokenHash' in listBody.tokens[0]).toBe(false);

    // MCP token works against protected endpoints
    const profRes = await app.request('/api/profile', {
      headers: { authorization: `Bearer ${tok.token}` },
    });
    expect(profRes.status).toBe(200);

    // User B cannot revoke User A's token
    const crossRevoke = await app.request(`/api/tokens/${tok.id}`, {
      method: 'DELETE',
      headers: { authorization: `Bearer ${s2.token}` },
    });
    expect(crossRevoke.status).toBe(404);

    // User A revokes token -> immediate 401
    const revoke = await app.request(`/api/tokens/${tok.id}`, {
      method: 'DELETE',
      headers: { authorization: `Bearer ${s1.token}` },
    });
    expect(revoke.status).toBe(200);

    const afterRevoke = await app.request('/api/profile', {
      headers: { authorization: `Bearer ${tok.token}` },
    });
    expect(afterRevoke.status).toBe(401);
  });

  it('provisions isolated eval tokens at city centre, enforces rate limits, and purges stale eval users', async () => {
    const evalRes = await app.request('/api/eval/token', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-forwarded-for': '1.2.3.4' },
      body: JSON.stringify({
        diet: 'jain',
        allergens: ['gluten'],
        city: 'Delhi',
        budget: 400,
      }),
    });
    expect(evalRes.status).toBe(201);
    const { token } = await evalRes.json();
    expect(token).toMatch(/^tg_eval_/);

    const profRes = await app.request('/api/profile', {
      headers: { authorization: `Bearer ${token}` },
    });
    const { user } = await profRes.json();
    expect(user.diet).toBe('jain');
    expect(user.allergens).toEqual(['gluten']);
    expect(user.city).toBe('Delhi');
    expect(user.lat).toBe(CITY_CENTERS.Delhi.lat);
    expect(user.budgetPaise).toBe(40000);

    // Exhaust rate limit (maxRequests=5 in this test instance)
    for (let i = 0; i < 4; i++) {
      const ok = await app.request('/api/eval/token', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-forwarded-for': '1.2.3.4' },
        body: JSON.stringify({ diet: 'veg', allergens: [], city: 'Pune' }),
      });
      expect(ok.status).toBe(201);
    }
    const throttled = await app.request('/api/eval/token', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-forwarded-for': '1.2.3.4' },
      body: JSON.stringify({ diet: 'veg', allergens: [], city: 'Pune' }),
    });
    expect(throttled.status).toBe(429);

    // Advance 25 hours -> different IP request purges expired eval users
    now = new Date(now.getTime() + 25 * 60 * 60 * 1000);
    const fresh = await app.request('/api/eval/token', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-forwarded-for': '5.6.7.8' },
      body: JSON.stringify({ diet: 'veg', allergens: [], city: 'Mumbai' }),
    });
    expect(fresh.status).toBe(201);
    const oldTokenCheck = await app.request('/api/profile', {
      headers: { authorization: `Bearer ${token}` },
    });
    expect(oldTokenCheck.status).toBe(401);
  });

  it('executes full REST commerce lifecycle and isolates resources across users', async () => {
    const uA = await (await signup('alice@example.com')).json();
    const uB = await (await signup('bob@example.com')).json();

    // Search safe Bengaluru veg no-peanut dishes
    const searchRes = await app.request('/api/restaurants?veg=true&max_price=350', {
      headers: { authorization: `Bearer ${uA.token}` },
    });
    expect(searchRes.status).toBe(200);
    const { restaurants: found } = await searchRes.json();
    expect(found.length).toBeGreaterThan(0);

    // Add D0001 (Mysore Masala Dosa, R001)
    const addRes = await app.request('/api/cart/items', {
      method: 'POST',
      headers: {
        authorization: `Bearer ${uA.token}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ dishId: 'D0001', quantity: 1 }),
    });
    expect(addRes.status).toBe(200);

    // Nonveg D0002 blocked for veg user
    const blockedRes = await app.request('/api/cart/items', {
      method: 'POST',
      headers: {
        authorization: `Bearer ${uA.token}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ dishId: 'D0002', quantity: 1 }),
    });
    expect(blockedRes.status).toBe(400);
    expect((await blockedRes.json()).error.code).toBe('DIET_BLOCKED');

    // Preview order
    const previewRes = await app.request('/api/orders/preview', {
      method: 'POST',
      headers: { authorization: `Bearer ${uA.token}` },
    });
    expect(previewRes.status).toBe(200);
    const { preview } = await previewRes.json();

    // User B cannot place order using User A's confirmationId
    const hijackRes = await app.request('/api/orders', {
      method: 'POST',
      headers: {
        authorization: `Bearer ${uB.token}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ confirmationId: preview.confirmationId }),
    });
    expect(hijackRes.status).toBe(400);
    expect((await hijackRes.json()).error.code).toBe('CONFIRMATION_INVALID');

    // User A places order
    const placeRes = await app.request('/api/orders', {
      method: 'POST',
      headers: {
        authorization: `Bearer ${uA.token}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ confirmationId: preview.confirmationId }),
    });
    expect(placeRes.status).toBe(201);
    const { order } = await placeRes.json();

    // User B cannot track or cancel User A's order
    const trackB = await app.request(`/api/orders/${order.id}`, {
      headers: { authorization: `Bearer ${uB.token}` },
    });
    expect(trackB.status).toBe(404);

    // User A lists & cancels order while PLACED
    const listA = await app.request('/api/orders', {
      headers: { authorization: `Bearer ${uA.token}` },
    });
    expect((await listA.json()).orders).toHaveLength(1);

    const cancelA = await app.request(`/api/orders/${order.id}/cancel`, {
      method: 'POST',
      headers: { authorization: `Bearer ${uA.token}` },
    });
    expect(cancelA.status).toBe(200);
    expect((await cancelA.json()).order.status).toBe('CANCELLED');
  });
});
