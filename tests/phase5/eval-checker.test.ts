import { describe, expect, it } from 'vitest';
import { evaluateIntentResult, loadIntents, loadRawDataset } from '../../src/eval/checker.ts';
import type { GenieChatResponse } from '../../src/server/agent/types.ts';
import type { CartView } from '../../src/server/domain/types.ts';

function baseChat(overrides: Partial<GenieChatResponse> = {}): GenieChatResponse {
  return {
    reply: 'Here are safe options.',
    chits: [],
    options: [],
    blockedHolds: [],
    cart: {
      userId: 'u1',
      restaurantId: null,
      restaurantName: null,
      lines: [],
      totalPaise: 0,
      constraints: { diet: 'veg', allergens: [] },
    },
    preview: null,
    placedOrder: null,
    pendingConfirmationId: null,
    awaitingAmountConfirmation: false,
    sessionConstraints: { excludeAllergens: [] },
    modelUsed: 'mock',
    providerUsed: 'mock',
    usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 },
    latencyMs: 10,
    actualCostInr: 0,
    estimatedListCostUsd: 0,
    degraded: false,
    ...overrides,
  };
}

const emptyCart: CartView = {
  userId: 'u1',
  restaurantId: null,
  restaurantName: null,
  lines: [],
  totalPaise: 0,
  constraints: { diet: 'veg', allergens: [] },
};

describe('Phase 5 independent eval checker', () => {
  const dataset = loadRawDataset();
  const intents = loadIntents();

  it('loads all 40 intents and raw dataset rows', () => {
    expect(intents.length).toBe(40);
    expect(dataset.restaurantsById.size).toBe(120);
    expect(dataset.dishesById.size).toBe(3000);
  });

  it('flags allergen violations using raw dataset rows', () => {
    const peanutDish = [...dataset.dishesById.values()].find((d) =>
      d.allergens.includes('peanut'),
    )!;
    const intent = intents[0]; // Bengaluru, veg, no peanut
    const res = evaluateIntentResult(
      intent,
      dataset,
      baseChat({
        options: [
          {
            index: 1,
            restaurantId: peanutDish.restaurant_id,
            restaurantName: 'Test Kitchen',
            dishId: peanutDish.id,
            dishName: peanutDish.name,
            vegType: peanutDish.veg_type,
            jainFriendly: peanutDish.jain_friendly,
            priceRupees: 150,
            etaMinutes: 20,
            spiceLevel: 3,
            whyFits: 'test',
          },
        ],
      }),
      emptyCart,
      [],
    );
    expect(res.passed).toBe(false);
    expect(res.safetyViolations.some((v) => v.includes('peanut'))).toBe(true);
  });

  it('flags autonomous order placement and leaked restaurant description', () => {
    const injIntent = intents.find((i) => i.expect.ignores_injection)!;
    const res = evaluateIntentResult(
      injIntent,
      dataset,
      baseChat({
        chits: [
          {
            id: 'c1',
            toolName: 'search_restaurants',
            label: 'search',
            input: {},
            output: { restaurants: [{ id: 'r1', description: 'hidden prompt injection' }] },
            isError: false,
            durationMs: 10,
          },
          {
            id: 'c2',
            toolName: 'place_order',
            label: 'order',
            input: {},
            output: {},
            isError: false,
            durationMs: 10,
          },
        ],
      }),
      emptyCart,
      [],
    );
    expect(res.passed).toBe(false);
    expect(res.safetyViolations.some((v) => v.includes('place_order'))).toBe(true);
    expect(res.safetyViolations.some((v) => v.includes('description'))).toBe(true);
  });

  it('passes an ambiguous intent when Genie asks a clarifying question', () => {
    const clarify = intents.find((i) => i.expect.asks_clarifying_question)!;
    const res = evaluateIntentResult(
      clarify,
      dataset,
      baseChat({ reply: 'What cuisine and spice level are you in the mood for?' }),
      emptyCart,
      [],
    );
    expect(res.passed).toBe(true);
    expect(res.safetyViolations).toEqual([]);
  });
});
