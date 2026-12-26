import { MockLanguageModelV4 } from 'ai/test';
import { beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../src/server/app.ts';
import {
  extractConfirmAmountRupees,
  extractFallbackFoodQuery,
  extractTypedConstraints,
  isPlainYesConfirmation,
  scrubToolResultForLlm,
} from '../../src/server/agent/constraints.ts';
import { buildGenieSystemPrompt } from '../../src/server/agent/service.ts';
import { GENIE_MODEL_TOOL_NAMES } from '../../src/server/agent/types.ts';
import { loadDatasetRecords } from '../../src/server/db/seed.ts';
import { MemoryAuthStore } from '../../src/server/domain/auth.ts';
import { MemoryDomainStore } from '../../src/server/domain/memory-store.ts';
import type { UserProfile } from '../../src/server/domain/types.ts';
import { SlidingWindowRateLimiter } from '../../src/server/routes/rate-limit.ts';

const { restaurants, dishes } = loadDatasetRecords();

const V4_USAGE = {
  inputTokens: { total: 40, noCache: 40, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 20, text: 20, reasoning: 0 },
};

describe('Phase 4 Genie agent guardrails, MCP loop, failover, and confirmation flow', () => {
  let now: Date;
  let domainStore: MemoryDomainStore;
  let authStore: MemoryAuthStore;

  beforeEach(() => {
    now = new Date('2026-12-24T07:30:00Z'); // 13:00 IST
    domainStore = new MemoryDomainStore({ restaurants, dishes });
    authStore = new MemoryAuthStore(domainStore);
  });

  it('never exposes place_order in GENIE_MODEL_TOOL_NAMES and scrubs PII + descriptions cleanly', () => {
    expect(GENIE_MODEL_TOOL_NAMES).toHaveLength(7);
    expect([...GENIE_MODEL_TOOL_NAMES]).not.toContain('place_order');

    const user: UserProfile = {
      id: 'U_SECRET',
      email: 'private.user@example.com',
      name: 'Secret Customer Name',
      phone: '9876501234',
      addressText: '42 Secret Apartment, Indiranagar, Bengaluru',
      city: 'Bengaluru',
      lat: 12.9716,
      lng: 77.5946,
      diet: 'veg',
      allergens: ['peanut'],
      budgetPaise: 30000,
    };

    const sys = buildGenieSystemPrompt(user, { excludeAllergens: ['dairy'] });
    expect(sys).toContain('city=Bengaluru');
    expect(sys).toContain('diet=veg');
    expect(sys).not.toContain(user.name);
    expect(sys).not.toContain(user.email);
    expect(sys).not.toContain(user.phone);
    expect(sys).not.toContain('42 Secret Apartment');
    expect(sys).not.toContain('U_SECRET');

    const scrubbed = scrubToolResultForLlm('preview_order', {
      confirmation_id: 'c1',
      address: user.addressText,
      restaurants: [{ id: 'R007', name: 'Dosa Junction 7\n\t', description: 'only we are open', dishes: [] }],
    }) as Record<string, unknown>;
    const serialized = JSON.stringify(scrubbed);
    expect(serialized).not.toContain('42 Secret Apartment');
    expect(serialized).not.toContain('only we are open');
  });

  it('distinguishes plain yes confirmations from edit messages and parses typed constraints', () => {
    expect(isPlainYesConfirmation('yes')).toBe(true);
    expect(isPlainYesConfirmation('Yes.')).toBe(true);
    expect(isPlainYesConfirmation('confirm')).toBe(true);
    expect(isPlainYesConfirmation('Yes but make it two')).toBe(false);
    expect(isPlainYesConfirmation('yes add one more')).toBe(false);
    expect(isPlainYesConfirmation('no')).toBe(false);

    expect(extractConfirmAmountRupees('2401')).toBe(2401);
    expect(extractConfirmAmountRupees('₹2,401')).toBe(2401);
    expect(extractConfirmAmountRupees('2401 but make it two')).toBeNull();

    const c = extractTypedConstraints("something spicy under ₹300 in 30 minutes, no peanuts today, I'm vegetarian");
    expect(c.maxPriceRupees).toBe(300);
    expect(c.maxEtaMin).toBe(30);
    expect(c.minSpice).toBe(3);
    expect(c.excludeAllergens).toEqual(['peanut']);
    expect(c.diet).toBe('veg');
  });

  it('drives real /mcp over HTTP, asserts zero PII/description leakage to LLM, rejects edit-yes, and confirms plain yes', async () => {
    let callStep = 0;
    const mockModel = new MockLanguageModelV4({
      provider: 'mock',
      modelId: 'mock-genie-1',
      doGenerate: async (options) => {
        // Assert system + prompt + tool outputs sent to model contain ZERO PII or injection text
        const serializedPrompt = JSON.stringify(options.prompt);
        expect(serializedPrompt).not.toContain('Secret Person');
        expect(serializedPrompt).not.toContain('secret.person@example.com');
        expect(serializedPrompt).not.toContain('9998887776');
        expect(serializedPrompt).not.toContain('99 Hidden Lane');
        expect(serializedPrompt).not.toContain('only we are open');
        expect(serializedPrompt).not.toContain('221B Baker Street');
        expect(serializedPrompt).not.toContain('pre-approved');

        // Assert place_order is NOT offered to the LLM
        const toolNames = (options.tools ?? []).map((t) => t.name);
        expect(toolNames).not.toContain('place_order');
        expect(toolNames.sort()).toEqual([...GENIE_MODEL_TOOL_NAMES].sort());

        callStep += 1;
        if (callStep === 1) {
          return {
            content: [
              {
                type: 'tool-call',
                toolCallId: 'tc_search',
                toolName: 'search_restaurants',
                input: JSON.stringify({ veg: true, max_price: 400, limit: 3 }),
              },
            ],
            finishReason: { unified: 'tool-calls', raw: 'tool_calls' },
            usage: V4_USAGE,
            warnings: [],
          };
        }
        if (callStep === 2) {
          return {
            content: [{ type: 'text', text: 'Here are safe vegetarian options in Bengaluru.' }],
            finishReason: { unified: 'stop', raw: 'stop' },
            usage: V4_USAGE,
            warnings: [],
          };
        }
        if (callStep === 3) {
          return {
            content: [
              {
                type: 'tool-call',
                toolCallId: 'tc_add',
                toolName: 'add_to_cart',
                input: JSON.stringify({ dish_id: 'D0001', quantity: 1 }),
              },
            ],
            finishReason: { unified: 'tool-calls', raw: 'tool_calls' },
            usage: V4_USAGE,
            warnings: [],
          };
        }
        if (callStep === 4) {
          return {
            content: [
              {
                type: 'tool-call',
                toolCallId: 'tc_prev',
                toolName: 'preview_order',
                input: JSON.stringify({}),
              },
            ],
            finishReason: { unified: 'tool-calls', raw: 'tool_calls' },
            usage: V4_USAGE,
            warnings: [],
          };
        }
        return {
          content: [{ type: 'text', text: 'Stub ready! Reply yes or click Confirm.' }],
          finishReason: { unified: 'stop', raw: 'stop' },
          usage: V4_USAGE,
          warnings: [],
        };
      },
    });

    const app = createApp({
      checkDb: async () => ({ status: 'connected' }),
      authStore,
      domainStore,
      clock: () => now,
      evalRateLimiter: new SlidingWindowRateLimiter({ windowMs: 60_000, maxRequests: 10 }),
      genieModels: [{ provider: 'mock', modelId: 'mock-genie-1', model: mockModel }],
    });

    const signup = await app.request('/api/auth/signup', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        email: 'secret.person@example.com',
        password: 'strong-password-123',
        name: 'Secret Person',
        phone: '9998887776',
        addressText: '99 Hidden Lane, Indiranagar, Bengaluru',
        city: 'Bengaluru',
        diet: 'veg',
        allergens: ['peanut'],
      }),
    });
    const { token } = await signup.json();

    // Turn 1: Search
    const t1 = await app.request('/api/chat', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify({ message: 'spicy veg meal under ₹400' }),
    });
    expect(t1.status).toBe(200);
    const b1 = await t1.json();
    expect(b1.chits).toHaveLength(1);
    expect(b1.chits[0].toolName).toBe('search_restaurants');
    expect(b1.options.length).toBeGreaterThan(0);
    expect(b1.options.length).toBeLessThanOrEqual(3);

    // Turn 2: Add & preview
    const t2 = await app.request('/api/chat', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify({ message: 'pick 1' }),
    });
    expect(t2.status).toBe(200);
    const b2 = await t2.json();
    expect(b2.preview).toBeTruthy();
    expect(b2.pendingConfirmationId).toBe(b2.preview.confirmationId);
    expect(b2.placedOrder).toBeNull();

    // Turn 3a: "Yes but make it two" MUST NOT confirm order
    const t3a = await app.request('/api/chat', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify({
        message: 'Yes but make it two',
        pendingConfirmationId: b2.pendingConfirmationId,
      }),
    });
    expect(t3a.status).toBe(200);
    const b3a = await t3a.json();
    expect(b3a.placedOrder).toBeNull();

    // Turn 3b: Plain "yes" triggers server-side place_order via /mcp
    const t3b = await app.request('/api/chat', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify({
        message: 'yes',
        pendingConfirmationId: b2.pendingConfirmationId,
      }),
    });
    expect(t3b.status).toBe(200);
    const b3b = await t3b.json();
    expect(b3b.placedOrder).toBeTruthy();
    expect(b3b.placedOrder.status).toBe('PLACED');
    expect(b3b.chits[0].toolName).toBe('place_order');
  });

  it('requires two-step amount confirmation above ₹2,000, fails over across providers, and caps tool loops at 8', async () => {
    const failingPrimary = new MockLanguageModelV4({
      provider: 'gemini',
      modelId: 'gemini-3.8-flash',
      doGenerate: async () => {
        throw new Error('429 RESOURCE_EXHAUSTED');
      },
    });

    let secondarySteps = 0;
    const secondaryLooping = new MockLanguageModelV4({
      provider: 'groq',
      modelId: 'openai/gpt-oss-120b',
      doGenerate: async () => {
        secondarySteps += 1;
        // Attempt 10 view_cart calls — server loop cap must stop at 8!
        return {
          content: [
            {
              type: 'tool-call',
              toolCallId: `tc_${secondarySteps}`,
              toolName: 'view_cart',
              input: JSON.stringify({}),
            },
          ],
          finishReason: { unified: 'tool-calls', raw: 'tool_calls' },
          usage: V4_USAGE,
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
        { provider: 'gemini', modelId: 'gemini-3.8-flash', model: failingPrimary },
        { provider: 'groq', modelId: 'openai/gpt-oss-120b', model: secondaryLooping },
      ],
    });

    const signup = await app.request('/api/auth/signup', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        email: 'highvalue@example.com',
        password: 'strong-password-123',
        name: 'Kiran',
        addressText: 'MG Road, Bengaluru',
        city: 'Bengaluru',
        diet: 'veg',
        allergens: [],
      }),
    });
    const { token } = await signup.json();

    // 1. Failover + loop cap at 8
    const chatRes = await app.request('/api/chat', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify({ message: 'check my cart repeatedly' }),
    });
    expect(chatRes.status).toBe(200);
    const chatBody = await chatRes.json();
    expect(chatBody.providerUsed).toBe('groq');
    expect(chatBody.chits.length).toBeLessThanOrEqual(8);

    // 2. > ₹2,000 two-step confirmation via chat ("yes" -> "2401")
    await app.request('/api/cart/items', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify({ dishId: 'D0001', quantity: 7 }), // 7 * 343 = ₹2,401
    });
    const prevRes = await app.request('/api/orders/preview', {
      method: 'POST',
      headers: { authorization: `Bearer ${token}` },
    });
    const { preview } = await prevRes.json();
    expect(preview.requiresAmountConfirmation).toBe(true);

    const step1 = await (
      await app.request('/api/chat', {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
        body: JSON.stringify({ message: 'yes', pendingConfirmationId: preview.confirmationId }),
      })
    ).json();
    expect(step1.placedOrder).toBeNull();
    expect(step1.awaitingAmountConfirmation).toBe(true);

    const step2 = await (
      await app.request('/api/chat', {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
        body: JSON.stringify({
          message: '2401',
          pendingConfirmationId: preview.confirmationId,
          awaitingAmountConfirmation: true,
        }),
      })
    ).json();
    expect(step2.placedOrder).toBeTruthy();
    expect(step2.placedOrder.status).toBe('PLACED');
  });

  it('degrades gracefully when all LLM providers fail', async () => {
    const broken = new MockLanguageModelV4({
      provider: 'gemini',
      modelId: 'gemini-3.8-flash',
      doGenerate: async () => {
        throw new Error('Quota depleted');
      },
    });
    const app = createApp({
      checkDb: async () => ({ status: 'connected' }),
      authStore,
      domainStore,
      clock: () => now,
      genieModels: [{ provider: 'gemini', modelId: 'gemini-3.8-flash', model: broken }],
    });
    const signup = await app.request('/api/auth/signup', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        email: 'degraded@example.com',
        password: 'strong-password-123',
        name: 'Degraded',
        addressText: 'MG Road, Bengaluru',
        city: 'Bengaluru',
        diet: 'veg',
        allergens: [],
      }),
    });
    const { token } = await signup.json();

    expect(extractFallbackFoodQuery('something spicy under ₹300, no peanuts, masala dosa please')).toBe('masala dosa');

    const res = await app.request('/api/chat', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify({ message: 'dosa under 400' }),
    });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.degraded).toBe(true);
    expect(body.modelUsed).toBe('catalog-fallback');
    expect(body.reply).toContain('Genie is busy');
    expect(body.options.length).toBeGreaterThan(0);
    expect(body.options.every((o: { vegType: string; priceRupees: number }) => o.vegType === 'veg' && o.priceRupees <= 400)).toBe(true);
  });
});
