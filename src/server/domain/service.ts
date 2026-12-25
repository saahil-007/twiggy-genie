import crypto from 'node:crypto';
import { computeEtaMinutes, computeTravelMinutes, haversineKm } from './eta.ts';
import {
  checkDishSafety,
  isRestaurantOpen,
  mergeConstraints,
  toSafeDishSummary,
  toSafeRestaurantSummary,
} from './guardrails.ts';
import {
  AMOUNT_CONFIRMATION_THRESHOLD_PAISE,
  CONFIRMATION_TTL_MS,
  computeCartHash,
  deriveSimulatedLifecycle,
} from './orders.ts';
import type { DomainStore, DomainTx, StoredCart } from './store.ts';
import {
  DomainError,
  type CartLineView,
  type CartView,
  type OrderPreview,
  type OrderRecord,
  type SafeDishSummary,
  type SafeRestaurantSummary,
  type TrackedOrder,
} from './types.ts';

export interface SearchInput {
  query?: string;
  cuisine?: string;
  veg?: boolean;
  maxPricePaise?: number;
  minRating?: number;
  maxEtaMin?: number;
  spice?: number;
  excludeAllergens?: string[];
  limit?: number;
  sort?: 'rating' | 'distance';
  includeClosed?: boolean;
}

export interface SearchResultRestaurant {
  restaurant: SafeRestaurantSummary;
  dishes: SafeDishSummary[];
}

export class TwiggyDomainService {
  private readonly store: DomainStore;
  private readonly clock: () => Date;
  private readonly simSpeed: number;

  constructor(store: DomainStore, opts: { clock?: () => Date; simSpeed?: number } = {}) {
    this.store = store;
    this.clock = opts.clock ?? (() => new Date());
    this.simSpeed = opts.simSpeed ?? Number(process.env.SIM_SPEED || 1);
  }

  async searchRestaurants(userId: string, input: SearchInput = {}): Promise<SearchResultRestaurant[]> {
    const now = this.clock();
    return this.store.withTransaction(async (tx) => {
      const user = await tx.getUser(userId);
      if (!user) throw new DomainError('NOT_FOUND', 'User not found', 'Log in or create an account.');

      const cart = await tx.getCart(userId);
      const constraints = mergeConstraints(user, {
        diet: input.veg ? 'veg' : undefined,
        excludeAllergens: [...cart.sessionAllergens, ...(input.excludeAllergens ?? [])],
        maxPricePaise: input.maxPricePaise,
        maxEtaMin: input.maxEtaMin,
      });

      const pairs = await tx.searchCityDishes(user.city, input.query);
      const grouped = new Map<
        string,
        { restaurant: SafeRestaurantSummary; dishes: SafeDishSummary[]; maxRating: number }
      >();

      for (const { restaurant, dish } of pairs) {
        if (input.cuisine && restaurant.cuisine.toLowerCase() !== input.cuisine.trim().toLowerCase()) {
          continue;
        }
        if (typeof input.minRating === 'number' && restaurant.rating < input.minRating) {
          continue;
        }
        if (!input.includeClosed && !isRestaurantOpen(restaurant, now)) {
          continue;
        }

        const safeDish = toSafeDishSummary(dish, constraints);
        if (!safeDish.allowed) {
          continue;
        }
        if (typeof constraints.maxPricePaise === 'number' && dish.pricePaise > constraints.maxPricePaise) {
          continue;
        }
        if (typeof input.spice === 'number' && dish.spiceLevel < input.spice) {
          continue;
        }

        const eta = computeEtaMinutes(dish.prepMinutes, user.lat, user.lng, restaurant.lat, restaurant.lng);
        if (typeof constraints.maxEtaMin === 'number' && eta > constraints.maxEtaMin) {
          continue;
        }

        let entry = grouped.get(restaurant.id);
        if (!entry) {
          const restEta = computeEtaMinutes(15, user.lat, user.lng, restaurant.lat, restaurant.lng);
          const distKm = Math.round(haversineKm(user.lat, user.lng, restaurant.lat, restaurant.lng) * 10) / 10;
          entry = {
            restaurant: toSafeRestaurantSummary(restaurant, restEta, now, distKm),
            dishes: [],
            maxRating: restaurant.rating,
          };
          grouped.set(restaurant.id, entry);
        }
        entry.dishes.push(safeDish);
      }

      const limit = Math.min(Math.max(input.limit ?? 10, 1), 25);
      return [...grouped.values()]
        .sort((a, b) => {
          if (input.sort === 'distance') {
            return (a.restaurant.distanceKm ?? 9999) - (b.restaurant.distanceKm ?? 9999);
          }
          return b.maxRating - a.maxRating;
        })
        .slice(0, limit)
        .map(({ restaurant, dishes }) => ({
          restaurant,
          dishes: dishes.sort((a, b) => b.rating - a.rating).slice(0, 8),
        }));
    });
  }

  async getMenu(
    userId: string,
    restaurantId: string,
  ): Promise<{ restaurant: SafeRestaurantSummary; dishes: SafeDishSummary[] }> {
    const now = this.clock();
    return this.store.withTransaction(async (tx) => {
      const user = await tx.getUser(userId);
      if (!user) throw new DomainError('NOT_FOUND', 'User not found', 'Log in or create an account.');

      const restaurant = await tx.getRestaurant(restaurantId);
      if (!restaurant) {
        throw new DomainError('NOT_FOUND', `Restaurant ${restaurantId} not found`, 'Pick a valid restaurant ID.');
      }

      const cart = await tx.getCart(userId);
      const constraints = mergeConstraints(user, { excludeAllergens: cart.sessionAllergens });
      const dishRows = await tx.listDishesByRestaurant(restaurantId);
      const avgPrep = dishRows.length
        ? Math.round(dishRows.reduce((acc, d) => acc + d.prepMinutes, 0) / dishRows.length)
        : 15;
      const eta = computeEtaMinutes(avgPrep, user.lat, user.lng, restaurant.lat, restaurant.lng);
      const distKm = Math.round(haversineKm(user.lat, user.lng, restaurant.lat, restaurant.lng) * 10) / 10;

      return {
        restaurant: toSafeRestaurantSummary(restaurant, eta, now, distKm),
        dishes: dishRows.map((d) => toSafeDishSummary(d, constraints)),
      };
    });
  }

  async addToCart(
    userId: string,
    input: { dishId: string; quantity: number; excludeAllergens?: string[]; replaceCart?: boolean },
  ): Promise<CartView> {
    if (!Number.isInteger(input.quantity) || input.quantity < 0) {
      throw new DomainError('VALIDATION_ERROR', 'Quantity must be a non-negative integer', 'Provide quantity >= 0.');
    }

    const now = this.clock();
    return this.store.withTransaction(async (tx) => {
      const user = await tx.getUser(userId);
      if (!user) throw new DomainError('NOT_FOUND', 'User not found', 'Log in or create an account.');

      const cart = await tx.getCart(userId, true);
      const mergedConstraints = mergeConstraints(user, {
        excludeAllergens: [...cart.sessionAllergens, ...(input.excludeAllergens ?? [])],
      });

      const nextSessionAllergens = mergedConstraints.allergens.filter(
        (a) => !user.allergens.map((ua) => ua.toLowerCase()).includes(a),
      );

      if (input.quantity === 0) {
        const remaining = cart.items.filter((i) => i.dishId !== input.dishId);
        const updatedCart: StoredCart = {
          userId,
          restaurantId: remaining.length > 0 ? cart.restaurantId : null,
          sessionAllergens: nextSessionAllergens,
          items: remaining,
        };
        await tx.saveCart(updatedCart);
        await tx.invalidateUnusedConfirmations(userId, now);
        return this.buildCartView(tx, user, updatedCart);
      }

      const dish = await tx.getDish(input.dishId);
      if (!dish) {
        throw new DomainError('NOT_FOUND', `Dish ${input.dishId} not found`, 'Choose a dish from the menu.');
      }

      const restaurant = await tx.getRestaurant(dish.restaurantId);
      if (!restaurant || !isRestaurantOpen(restaurant, now)) {
        throw new DomainError(
          'RESTAURANT_CLOSED',
          `${restaurant?.name ?? 'Restaurant'} is currently closed`,
          'Pick an open restaurant.',
        );
      }

      const safety = checkDishSafety(dish, mergedConstraints);
      if (!safety.allowed) {
        throw new DomainError(
          safety.blockedCode ?? 'DIET_BLOCKED',
          `${dish.name} blocked: ${safety.blockedReason}`,
          'Choose a dish that matches your diet and allergen rules.',
        );
      }

      let nextItems = [...cart.items];
      if (cart.restaurantId && cart.restaurantId !== dish.restaurantId) {
        if (!input.replaceCart) {
          throw new DomainError(
            'CART_CONFLICT',
            'Your cart has items from another restaurant',
            'Pass replace_cart: true to replace the existing cart.',
            { currentRestaurantId: cart.restaurantId, requestedRestaurantId: dish.restaurantId },
          );
        }
        nextItems = [];
      }

      const existingIdx = nextItems.findIndex((i) => i.dishId === dish.id);
      if (existingIdx >= 0) {
        nextItems[existingIdx] = {
          dishId: dish.id,
          quantity: input.quantity,
          unitPricePaise: dish.pricePaise,
        };
      } else {
        nextItems.push({
          dishId: dish.id,
          quantity: input.quantity,
          unitPricePaise: dish.pricePaise,
        });
      }

      const updatedCart: StoredCart = {
        userId,
        restaurantId: dish.restaurantId,
        sessionAllergens: nextSessionAllergens,
        items: nextItems,
      };
      await tx.saveCart(updatedCart);
      await tx.invalidateUnusedConfirmations(userId, now);
      return this.buildCartView(tx, user, updatedCart);
    });
  }

  async viewCart(userId: string): Promise<CartView> {
    return this.store.withTransaction(async (tx) => {
      const user = await tx.getUser(userId);
      if (!user) throw new DomainError('NOT_FOUND', 'User not found', 'Log in or create an account.');
      const cart = await tx.getCart(userId);
      return this.buildCartView(tx, user, cart);
    });
  }

  async previewOrder(userId: string): Promise<OrderPreview> {
    const now = this.clock();
    return this.store.withTransaction(async (tx) => {
      const user = await tx.getUser(userId);
      if (!user) throw new DomainError('NOT_FOUND', 'User not found', 'Log in or create an account.');

      const cart = await tx.getCart(userId, true);
      if (!cart.restaurantId || cart.items.length === 0) {
        throw new DomainError('CART_EMPTY', 'Your cart is empty', 'Add at least one dish before previewing.');
      }

      const restaurant = await tx.getRestaurant(cart.restaurantId);
      if (!restaurant || !isRestaurantOpen(restaurant, now)) {
        throw new DomainError('RESTAURANT_CLOSED', 'Restaurant is closed', 'Choose an open restaurant.');
      }

      const constraints = mergeConstraints(user, { excludeAllergens: cart.sessionAllergens });
      const dishMap = new Map(
        (await tx.listDishesByIds(cart.items.map((i) => i.dishId))).map((d) => [d.id, d]),
      );

      let maxPrep = 10;
      const lines: OrderPreview['lines'] = [];
      let totalPaise = 0;

      for (const item of cart.items) {
        const dish = dishMap.get(item.dishId);
        if (!dish) {
          throw new DomainError('NOT_FOUND', `Dish ${item.dishId} is no longer available`, 'Remove unavailable item.');
        }
        const safety = checkDishSafety(dish, constraints);
        if (!safety.allowed) {
          throw new DomainError(
            safety.blockedCode ?? 'DIET_BLOCKED',
            `${dish.name} is blocked: ${safety.blockedReason}`,
            'Remove the unsafe item from your cart.',
          );
        }
        const lineTotalPaise = dish.pricePaise * item.quantity;
        totalPaise += lineTotalPaise;
        if (dish.prepMinutes > maxPrep) maxPrep = dish.prepMinutes;
        lines.push({
          dishId: dish.id,
          name: dish.name,
          quantity: item.quantity,
          unitPricePaise: dish.pricePaise,
          lineTotalPaise,
        });
      }

      const etaMinutes = computeEtaMinutes(maxPrep, user.lat, user.lng, restaurant.lat, restaurant.lng);
      const confirmationId = `conf_${crypto.randomUUID()}`;
      const expiresAt = new Date(now.getTime() + CONFIRMATION_TTL_MS);
      const cartHash = computeCartHash({
        userId,
        restaurantId: restaurant.id,
        lines,
        addressText: user.addressText,
        constraints: { diet: constraints.diet, allergens: constraints.allergens },
      });
      const requiresAmountConfirmation = totalPaise > AMOUNT_CONFIRMATION_THRESHOLD_PAISE;

      await tx.createConfirmation({
        id: confirmationId,
        userId,
        restaurantId: restaurant.id,
        cartHash,
        linesSnapshot: lines,
        totalPaise,
        etaMinutes,
        addressText: user.addressText,
        constraintsSnapshot: { diet: constraints.diet, allergens: constraints.allergens },
        requiresAmountConfirmation,
        expiresAt,
        usedAt: null,
        orderId: null,
      });

      return {
        confirmationId,
        expiresAt: expiresAt.toISOString(),
        restaurantId: restaurant.id,
        restaurantName: restaurant.name,
        lines,
        totalPaise,
        etaMinutes,
        addressText: user.addressText,
        constraints: { diet: constraints.diet, allergens: constraints.allergens },
        requiresAmountConfirmation,
      };
    });
  }

  async placeOrder(
    userId: string,
    input: { confirmationId: string; confirmAmountPaise?: number },
  ): Promise<OrderRecord> {
    const now = this.clock();
    return this.store.withTransaction(async (tx) => {
      const conf = await tx.getConfirmationForUpdate(input.confirmationId);
      if (!conf || conf.userId !== userId) {
        throw new DomainError(
          'CONFIRMATION_INVALID',
          'Confirmation not found for this user',
          'Preview the order again to get a fresh confirmation.',
        );
      }

      // Single-use idempotency: repeat calls with a used confirmation return the exact same order
      if (conf.usedAt && conf.orderId) {
        const existingOrder = await tx.getOrder(conf.orderId);
        if (existingOrder) return existingOrder;
      }

      if (conf.usedAt) {
        throw new DomainError(
          'CONFIRMATION_INVALID',
          'Confirmation already used',
          'Preview a new cart to place another order.',
        );
      }

      if (now.getTime() > conf.expiresAt.getTime()) {
        throw new DomainError(
          'CONFIRMATION_INVALID',
          'Preview expired (valid for 5 minutes)',
          'Prices may have changed. Preview again.',
        );
      }

      const user = await tx.getUser(userId);
      if (!user) throw new DomainError('NOT_FOUND', 'User not found', 'Log in again.');

      const cart = await tx.getCart(userId, true);
      if (!cart.restaurantId || cart.items.length === 0) {
        throw new DomainError(
          'CONFIRMATION_INVALID',
          'Cart changed since preview',
          'Preview the order again.',
        );
      }

      const restaurant = await tx.getRestaurant(cart.restaurantId);
      if (!restaurant || !isRestaurantOpen(restaurant, now)) {
        throw new DomainError('RESTAURANT_CLOSED', 'Restaurant is closed', 'Choose an open restaurant.');
      }

      const constraints = mergeConstraints(user, { excludeAllergens: cart.sessionAllergens });
      const dishMap = new Map(
        (await tx.listDishesByIds(cart.items.map((i) => i.dishId))).map((d) => [d.id, d]),
      );

      let maxPrep = 10;
      let totalPaise = 0;
      const lines: OrderPreview['lines'] = [];

      for (const item of cart.items) {
        const dish = dishMap.get(item.dishId);
        if (!dish) {
          throw new DomainError('NOT_FOUND', `Dish ${item.dishId} unavailable`, 'Preview again.');
        }
        const safety = checkDishSafety(dish, constraints);
        if (!safety.allowed) {
          throw new DomainError(
            safety.blockedCode ?? 'DIET_BLOCKED',
            `${dish.name} blocked at order placement: ${safety.blockedReason}`,
            'Remove the unsafe item and preview again.',
          );
        }
        const lineTotalPaise = dish.pricePaise * item.quantity;
        totalPaise += lineTotalPaise;
        if (dish.prepMinutes > maxPrep) maxPrep = dish.prepMinutes;
        lines.push({
          dishId: dish.id,
          name: dish.name,
          quantity: item.quantity,
          unitPricePaise: dish.pricePaise,
          lineTotalPaise,
        });
      }

      const currentHash = computeCartHash({
        userId,
        restaurantId: restaurant.id,
        lines,
        addressText: user.addressText,
        constraints: { diet: constraints.diet, allergens: constraints.allergens },
      });

      if (currentHash !== conf.cartHash) {
        throw new DomainError(
          'CONFIRMATION_INVALID',
          'Cart, address, or dietary profile changed after preview',
          'Preview the order again before confirming.',
        );
      }

      if (conf.requiresAmountConfirmation && input.confirmAmountPaise !== totalPaise) {
        throw new DomainError(
          'AMOUNT_CONFIRMATION_REQUIRED',
          `Orders above ₹2,000 require confirming the exact total (₹${Math.round(totalPaise / 100)})`,
          'Pass the exact total amount to confirm.',
          { expectedPaise: totalPaise, expectedRupees: totalPaise / 100 },
        );
      }

      const travelMinutes = computeTravelMinutes(user.lat, user.lng, restaurant.lat, restaurant.lng);
      const etaMinutes = maxPrep + travelMinutes;
      const orderId = `ord_${crypto.randomUUID()}`;
      const order: OrderRecord = {
        id: orderId,
        userId,
        restaurantId: restaurant.id,
        confirmationId: conf.id,
        linesSnapshot: lines,
        totalPaise,
        prepMinutes: maxPrep,
        travelMinutes,
        etaMinutes,
        addressText: user.addressText,
        status: 'PLACED',
        placedAt: now,
        cancelledAt: null,
      };

      const initialEvents = [{ status: 'PLACED' as const, occurredAt: now.toISOString() }];
      await tx.markConfirmationUsed(conf.id, now, orderId);
      await tx.createOrder(order, initialEvents);
      await tx.clearCart(userId);
      return order;
    });
  }

  async trackOrder(userId: string, orderId: string): Promise<TrackedOrder> {
    const now = this.clock();
    return this.store.withTransaction(async (tx) => {
      const order = await tx.getOrder(orderId);
      if (!order || order.userId !== userId) {
        throw new DomainError('NOT_FOUND', `Order ${orderId} not found`, 'Check your order ID.');
      }

      const simulated = deriveSimulatedLifecycle(order, now, this.simSpeed);
      if (simulated.status !== order.status) {
        await tx.saveOrderProgress(order.id, simulated.status, simulated.events);
      } else {
        const existingEvents = await tx.getOrderEvents(order.id);
        if (existingEvents.length < simulated.events.length) {
          await tx.saveOrderProgress(order.id, simulated.status, simulated.events);
        }
      }

      return {
        orderId: order.id,
        restaurantId: order.restaurantId,
        status: simulated.status,
        etaMinutes: order.etaMinutes,
        addressText: order.addressText,
        totalPaise: order.totalPaise,
        lines: order.linesSnapshot,
        timeline: simulated.events,
      };
    });
  }

  async cancelOrder(userId: string, orderId: string): Promise<TrackedOrder> {
    const now = this.clock();
    return this.store.withTransaction(async (tx) => {
      const order = await tx.getOrder(orderId);
      if (!order || order.userId !== userId) {
        throw new DomainError('NOT_FOUND', `Order ${orderId} not found`, 'Check your order ID.');
      }

      const simulated = deriveSimulatedLifecycle(order, now, this.simSpeed);
      if (simulated.status === 'CANCELLED') {
        return {
          orderId: order.id,
          restaurantId: order.restaurantId,
          status: 'CANCELLED',
          etaMinutes: order.etaMinutes,
          addressText: order.addressText,
          totalPaise: order.totalPaise,
          lines: order.linesSnapshot,
          timeline: simulated.events,
        };
      }

      if (simulated.status !== 'PLACED' && simulated.status !== 'ACCEPTED') {
        await tx.saveOrderProgress(order.id, simulated.status, simulated.events);
        throw new DomainError(
          'NOT_CANCELLABLE',
          `Order cannot be cancelled once ${simulated.status}`,
          'Orders can only be cancelled while PLACED or ACCEPTED.',
          { currentStatus: simulated.status },
        );
      }

      const eventsWithCancel = [
        ...simulated.events,
        { status: 'CANCELLED' as const, occurredAt: now.toISOString() },
      ];
      await tx.saveOrderProgress(order.id, 'CANCELLED', eventsWithCancel, now);

      return {
        orderId: order.id,
        restaurantId: order.restaurantId,
        status: 'CANCELLED',
        etaMinutes: order.etaMinutes,
        addressText: order.addressText,
        totalPaise: order.totalPaise,
        lines: order.linesSnapshot,
        timeline: eventsWithCancel,
      };
    });
  }

  private async buildCartView(
    tx: DomainTx,
    user: { id: string; diet: CartView['constraints']['diet']; allergens: string[] },
    cart: StoredCart,
  ): Promise<CartView> {
    const constraints = mergeConstraints(user, { excludeAllergens: cart.sessionAllergens });
    const restaurant = cart.restaurantId ? await tx.getRestaurant(cart.restaurantId) : null;
    const dishMap = new Map(
      (await tx.listDishesByIds(cart.items.map((i) => i.dishId))).map((d) => [d.id, d]),
    );

    let totalPaise = 0;
    const lines: CartLineView[] = [];
    for (const item of cart.items) {
      const dish = dishMap.get(item.dishId);
      if (!dish) continue;
      const lineTotalPaise = dish.pricePaise * item.quantity;
      totalPaise += lineTotalPaise;
      lines.push({
        dishId: dish.id,
        name: dish.name,
        quantity: item.quantity,
        unitPricePaise: dish.pricePaise,
        lineTotalPaise,
        vegType: dish.vegType,
        jainFriendly: dish.jainFriendly,
        allergens: [...dish.allergens],
      });
    }

    return {
      userId: user.id,
      restaurantId: cart.restaurantId,
      restaurantName: restaurant?.name ?? null,
      lines,
      totalPaise,
      constraints,
    };
  }
}
