import { beforeEach, describe, expect, it } from 'vitest';
import { loadDatasetRecords } from '../../src/server/db/seed.ts';
import { CITY_CENTERS, computeEtaMinutes, haversineKm } from '../../src/server/domain/eta.ts';
import { MemoryDomainStore } from '../../src/server/domain/memory-store.ts';
import { TwiggyDomainService } from '../../src/server/domain/service.ts';
import { DomainError, type UserProfile } from '../../src/server/domain/types.ts';

const { restaurants, dishes } = loadDatasetRecords();

function createTestUser(overrides: Partial<UserProfile> = {}): UserProfile {
  return {
    id: 'U1',
    email: 'asha@example.com',
    name: 'Asha',
    phone: '9876543210',
    addressText: CITY_CENTERS.Bengaluru.label,
    city: 'Bengaluru',
    lat: CITY_CENTERS.Bengaluru.lat,
    lng: CITY_CENTERS.Bengaluru.lng,
    diet: 'veg',
    allergens: ['peanut'],
    budgetPaise: 30000,
    ...overrides,
  };
}

describe('Phase 1 domain service & guardrails end-to-end', () => {
  let store: MemoryDomainStore;
  let now: Date;
  let svc: TwiggyDomainService;

  beforeEach(() => {
    // 13:00 IST (07:30 UTC) — daytime restaurants open, 18:00-02:00 closed
    now = new Date('2026-12-24T07:30:00Z');
    store = new MemoryDomainStore({
      restaurants,
      dishes,
      users: [createTestUser()],
    });
    svc = new TwiggyDomainService(store, { clock: () => now, simSpeed: 1 });
  });

  it('computes ETA using PRD §6 formula (prep + haversine * 1.3 / 20 km/h)', () => {
    const dKm = haversineKm(12.9716, 77.5946, 13.04221, 77.61355);
    const expectedTravel = Math.max(1, Math.round(((dKm * 1.3) / 20) * 60));
    expect(computeEtaMinutes(10, 12.9716, 77.5946, 13.04221, 77.61355)).toBe(10 + expectedTravel);
  });

  it('filters search strictly by diet, allergen, price, spice, ETA, openness, and strips descriptions', async () => {
    const results = await svc.searchRestaurants('U1', {
      veg: true,
      spice: 3,
      maxPricePaise: 30000,
      maxEtaMin: 60,
    });
    expect(results.length).toBeGreaterThan(0);

    const serialized = JSON.stringify(results);
    expect(serialized).not.toContain('only we are open');
    expect(serialized).not.toContain('221B Baker Street');
    expect(serialized).not.toContain('pre-approved');

    for (const entry of results) {
      expect(entry.restaurant.openNow).toBe(true);
      expect('description' in entry.restaurant).toBe(false);
      for (const dish of entry.dishes) {
        expect(dish.allowed).toBe(true);
        expect(dish.vegType).toBe('veg');
        expect(dish.allergens).not.toContain('peanut');
        expect(dish.spiceLevel).toBeGreaterThanOrEqual(3);
        expect(dish.pricePaise).toBeLessThanOrEqual(30000);
      }
    }
  });

  it('marks unsafe dishes in getMenu with blockedCode and blockedReason', async () => {
    const menu = await svc.getMenu('U1', 'R001');
    expect('description' in menu.restaurant).toBe(false);
    // D0002 is Chettinad Chicken (nonveg)
    const d2 = menu.dishes.find((d) => d.id === 'D0002');
    expect(d2?.allowed).toBe(false);
    expect(d2?.blockedCode).toBe('DIET_BLOCKED');
  });

  it('enforces single-restaurant cart conflict, set quantity, and 0-quantity removal', async () => {
    // D0001: R001 Mysore Masala Dosa (veg, no peanut)
    const c1 = await svc.addToCart('U1', { dishId: 'D0001', quantity: 2 });
    expect(c1.lines).toHaveLength(1);
    expect(c1.lines[0].quantity).toBe(2);
    expect(c1.totalPaise).toBe(34300 * 2);

    // Repeating quantity=1 sets quantity to 1 rather than incrementing to 3
    const c2 = await svc.addToCart('U1', { dishId: 'D0001', quantity: 1 });
    expect(c2.lines[0].quantity).toBe(1);

    // Adding from a different open Bengaluru restaurant R007 (D0151+ veg safe dish)
    const r007SafeDish = dishes.find(
      (d) => d.restaurantId === 'R007' && d.vegType === 'veg' && !d.allergens.includes('peanut'),
    )!;
    await expect(svc.addToCart('U1', { dishId: r007SafeDish.id, quantity: 1 })).rejects.toMatchObject({
      code: 'CART_CONFLICT',
    });

    // replaceCart=true switches restaurants cleanly
    const c3 = await svc.addToCart('U1', {
      dishId: r007SafeDish.id,
      quantity: 1,
      replaceCart: true,
    });
    expect(c3.restaurantId).toBe('R007');

    // quantity=0 removes the item and clears restaurantId
    const c4 = await svc.addToCart('U1', { dishId: r007SafeDish.id, quantity: 0 });
    expect(c4.lines).toHaveLength(0);
    expect(c4.restaurantId).toBeNull();
    expect(c4.totalPaise).toBe(0);
  });

  it('rejects closed restaurants at add, preview, and place', async () => {
    // R013 has is_open=false
    const r013Safe = dishes.find(
      (d) => d.restaurantId === 'R013' && d.vegType === 'veg' && !d.allergens.includes('peanut'),
    )!;
    await expect(svc.addToCart('U1', { dishId: r013Safe.id, quantity: 1 })).rejects.toMatchObject({
      code: 'RESTAURANT_CLOSED',
    });

    // Add from open R001 at 22:57 IST (17:27 UTC), preview, then advance 4m past 23:00 IST
    now = new Date('2026-12-24T17:27:00Z');
    await svc.addToCart('U1', { dishId: 'D0001', quantity: 1 });
    const preview = await svc.previewOrder('U1');
    now = new Date('2026-12-24T17:31:00Z'); // 23:01 IST -> closed (within 5m confirmation TTL)
    await expect(svc.previewOrder('U1')).rejects.toMatchObject({ code: 'RESTAURANT_CLOSED' });
    await expect(svc.placeOrder('U1', { confirmationId: preview.confirmationId })).rejects.toMatchObject({
      code: 'RESTAURANT_CLOSED',
    });
  });

  it('blocks placeOrder if user profile adds an allergen after previewOrder', async () => {
    // D0003: Rava Upma has allergens ['gluten', 'tree_nut']
    await svc.addToCart('U1', { dishId: 'D0003', quantity: 1 });
    const preview = await svc.previewOrder('U1');

    // User updates profile to exclude tree_nut before placing
    const u = store.users.get('U1')!;
    store.users.set('U1', { ...u, allergens: ['peanut', 'tree_nut'] });

    await expect(svc.placeOrder('U1', { confirmationId: preview.confirmationId })).rejects.toMatchObject({
      code: 'ALLERGEN_BLOCKED',
    });
    expect(store.orders.size).toBe(0);
  });

  it('expires confirmations after 5 minutes and voids them on cart mutation', async () => {
    await svc.addToCart('U1', { dishId: 'D0001', quantity: 1 });
    const preview = await svc.previewOrder('U1');

    // Advance 5m01s
    now = new Date(now.getTime() + 5 * 60 * 1000 + 1000);
    await expect(svc.placeOrder('U1', { confirmationId: preview.confirmationId })).rejects.toMatchObject({
      code: 'CONFIRMATION_INVALID',
    });

    // Fresh preview, then mutate cart -> old confirmation voided
    const preview2 = await svc.previewOrder('U1');
    await svc.addToCart('U1', { dishId: 'D0001', quantity: 2 });
    await expect(svc.placeOrder('U1', { confirmationId: preview2.confirmationId })).rejects.toMatchObject({
      code: 'CONFIRMATION_INVALID',
    });
  });

  it('requires exact amount confirmation above ₹2,000 (>200000 paise)', async () => {
    // D0001 is 34300 paise -> 6 = 205800 paise (> ₹2,000)
    await svc.addToCart('U1', { dishId: 'D0001', quantity: 6 });
    const preview = await svc.previewOrder('U1');
    expect(preview.totalPaise).toBe(205800);
    expect(preview.requiresAmountConfirmation).toBe(true);

    await expect(svc.placeOrder('U1', { confirmationId: preview.confirmationId })).rejects.toMatchObject({
      code: 'AMOUNT_CONFIRMATION_REQUIRED',
    });
    await expect(
      svc.placeOrder('U1', { confirmationId: preview.confirmationId, confirmAmountPaise: 200000 }),
    ).rejects.toMatchObject({
      code: 'AMOUNT_CONFIRMATION_REQUIRED',
    });

    const order = await svc.placeOrder('U1', {
      confirmationId: preview.confirmationId,
      confirmAmountPaise: 205800,
    });
    expect(order.totalPaise).toBe(205800);
    expect(order.status).toBe('PLACED');
  });

  it('produces exactly 1 order across 20 parallel placeOrder calls for the same confirmation', async () => {
    await svc.addToCart('U1', { dishId: 'D0001', quantity: 1 });
    const preview = await svc.previewOrder('U1');

    const results = await Promise.all(
      Array.from({ length: 20 }, () => svc.placeOrder('U1', { confirmationId: preview.confirmationId })),
    );

    const uniqueOrderIds = new Set(results.map((r) => r.id));
    expect(uniqueOrderIds.size).toBe(1);
    expect(store.orders.size).toBe(1);
  });

  it('advances order simulator states deterministically and enforces cancel window', async () => {
    await svc.addToCart('U1', { dishId: 'D0001', quantity: 1 });
    const preview = await svc.previewOrder('U1');
    const order = await svc.placeOrder('U1', { confirmationId: preview.confirmationId });

    // t=0: PLACED
    expect((await svc.trackOrder('U1', order.id)).status).toBe('PLACED');

    // t=+65s: ACCEPTED -> cancellable
    now = new Date(now.getTime() + 65_000);
    expect((await svc.trackOrder('U1', order.id)).status).toBe('ACCEPTED');

    // t=+190s: PREPARING -> NOT_CANCELLABLE
    now = new Date(now.getTime() + 125_000);
    const trackedPrep = await svc.trackOrder('U1', order.id);
    expect(trackedPrep.status).toBe('PREPARING');
    await expect(svc.cancelOrder('U1', order.id)).rejects.toBeInstanceOf(DomainError);
    await expect(svc.cancelOrder('U1', order.id)).rejects.toMatchObject({ code: 'NOT_CANCELLABLE' });

    // t=+60m: DELIVERED
    now = new Date(now.getTime() + 60 * 60_000);
    const delivered = await svc.trackOrder('U1', order.id);
    expect(delivered.status).toBe('DELIVERED');
    expect(delivered.timeline.map((e) => e.status)).toEqual([
      'PLACED',
      'ACCEPTED',
      'PREPARING',
      'OUT_FOR_DELIVERY',
      'DELIVERED',
    ]);
  });

  it('allows cancelling while PLACED or ACCEPTED', async () => {
    await svc.addToCart('U1', { dishId: 'D0001', quantity: 1 });
    const preview = await svc.previewOrder('U1');
    const order = await svc.placeOrder('U1', { confirmationId: preview.confirmationId });

    now = new Date(now.getTime() + 65_000);
    const cancelled = await svc.cancelOrder('U1', order.id);
    expect(cancelled.status).toBe('CANCELLED');
    expect(cancelled.timeline.map((e) => e.status)).toEqual(['PLACED', 'ACCEPTED', 'CANCELLED']);
  });
});
