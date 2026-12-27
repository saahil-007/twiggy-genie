import crypto from 'node:crypto';
import { hashToken } from './auth.ts';
import {
  buildContextualPrompts,
  getCityWeather,
  getMealSlotInIst,
} from './context.ts';
import { CITY_CENTERS, computeEtaMinutes, computeTravelMinutes, haversineKm } from './eta.ts';
import {
  checkDishSafety,
  isRestaurantOpen,
  mergeConstraints,
  sanitizeTextForModel,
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
  type ContextualSuggestionResponse,
  type FavoriteKitchenSuggestion,
  type GroupOrderLineView,
  type GroupOrderView,
  type OrderPreview,
  type OrderRecord,
  type SafeDishSummary,
  type SafeRestaurantSummary,
  type StoredGroupOrder,
  type StoredGroupOrderItem,
  type TrackedOrder,
  type UserProfile,
} from './types.ts';

const GROUP_ORDER_TTL_MS = 4 * 60 * 60 * 1000; // 4 hours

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
      const qLower = input.query?.trim().toLowerCase() ?? '';
      const grouped = new Map<
        string,
        {
          restaurant: SafeRestaurantSummary;
          dishes: SafeDishSummary[];
          maxRating: number;
          minEta: number;
          relevance: number;
        }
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

        const dishWithEta: SafeDishSummary = { ...safeDish, etaMinutes: eta };

        let dishRelevance = 0;
        if (qLower) {
          const rName = restaurant.name.toLowerCase();
          const dName = dish.name.toLowerCase();
          const rCuisine = restaurant.cuisine.toLowerCase();
          if (rName === qLower || dName === qLower) {
            dishRelevance = 4;
          } else if (rName.includes(qLower) || dName.includes(qLower)) {
            dishRelevance = 3;
          } else if (rCuisine.includes(qLower)) {
            dishRelevance = 2;
          } else {
            dishRelevance = 1;
          }
        }

        let entry = grouped.get(restaurant.id);
        if (!entry) {
          const distKm = Math.round(haversineKm(user.lat, user.lng, restaurant.lat, restaurant.lng) * 10) / 10;
          entry = {
            restaurant: toSafeRestaurantSummary(restaurant, eta, now, distKm),
            dishes: [],
            maxRating: restaurant.rating,
            minEta: eta,
            relevance: dishRelevance,
          };
          grouped.set(restaurant.id, entry);
        } else {
          if (eta < entry.minEta) {
            entry.minEta = eta;
            entry.restaurant.etaMinutes = eta;
          }
          if (dishRelevance > entry.relevance) {
            entry.relevance = dishRelevance;
          }
        }
        entry.dishes.push(dishWithEta);
      }

      const limit = Math.min(Math.max(input.limit ?? 10, 1), 25);
      return [...grouped.values()]
        .sort((a, b) => {
          if (input.sort === 'distance') {
            return (
              (a.restaurant.distanceKm ?? 9999) - (b.restaurant.distanceKm ?? 9999) ||
              b.relevance - a.relevance ||
              b.maxRating - a.maxRating
            );
          }
          if (qLower) {
            return b.relevance - a.relevance || b.maxRating - a.maxRating;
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
      if (restaurant.city.toLowerCase() !== user.city.toLowerCase()) {
        throw new DomainError(
          'VALIDATION_ERROR',
          `${restaurant.name} is in ${restaurant.city}, outside your delivery city ${user.city}`,
          `Pick a restaurant in ${user.city} or update your delivery city in Profile.`,
        );
      }

      const cart = await tx.getCart(userId);
      const constraints = mergeConstraints(user, { excludeAllergens: cart.sessionAllergens });
      const dishRows = await tx.listDishesByRestaurant(restaurantId);
      const dishesWithEta = dishRows.map((d) => ({
        ...toSafeDishSummary(d, constraints),
        etaMinutes: computeEtaMinutes(d.prepMinutes, user.lat, user.lng, restaurant.lat, restaurant.lng),
      }));
      const avgPrep = dishRows.length
        ? Math.round(dishRows.reduce((acc, d) => acc + d.prepMinutes, 0) / dishRows.length)
        : 15;
      const eta = computeEtaMinutes(avgPrep, user.lat, user.lng, restaurant.lat, restaurant.lng);
      const distKm = Math.round(haversineKm(user.lat, user.lng, restaurant.lat, restaurant.lng) * 10) / 10;

      return {
        restaurant: toSafeRestaurantSummary(restaurant, eta, now, distKm),
        dishes: dishesWithEta,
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
      if (restaurant.city.toLowerCase() !== user.city.toLowerCase()) {
        throw new DomainError(
          'VALIDATION_ERROR',
          `${restaurant.name} is in ${restaurant.city}, outside your delivery city ${user.city}`,
          `Pick a dish from a kitchen in ${user.city}.`,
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

      const profileBudgetPaise = user.budgetPaise ?? null;
      const exceedsProfileBudget =
        typeof profileBudgetPaise === 'number' &&
        profileBudgetPaise > 0 &&
        totalPaise > profileBudgetPaise;
      const budgetWarning = exceedsProfileBudget
        ? `Order total (₹${Math.round(totalPaise / 100)}) exceeds your saved default budget of ₹${Math.round(profileBudgetPaise / 100)}.`
        : null;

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
        profileBudgetPaise,
        exceedsProfileBudget,
        budgetWarning,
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
    user: UserProfile,
    cart: StoredCart,
  ): Promise<CartView> {
    const now = this.clock();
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

    const profileBudgetPaise = user.budgetPaise ?? null;
    const exceedsProfileBudget =
      typeof profileBudgetPaise === 'number' &&
      profileBudgetPaise > 0 &&
      totalPaise > profileBudgetPaise;
    const budgetWarning = exceedsProfileBudget
      ? `Cart total (₹${Math.round(totalPaise / 100)}) exceeds your saved default budget of ₹${Math.round(profileBudgetPaise / 100)}.`
      : null;

    let activeConfirmation: OrderPreview | null = null;
    if (cart.restaurantId && lines.length > 0 && restaurant) {
      const latest = await tx.getLatestValidConfirmation(user.id, now);
      if (latest && latest.restaurantId === cart.restaurantId) {
        const expectedHash = computeCartHash({
          userId: user.id,
          restaurantId: restaurant.id,
          lines: lines.map((l) => ({
            dishId: l.dishId,
            name: l.name,
            quantity: l.quantity,
            unitPricePaise: l.unitPricePaise,
            lineTotalPaise: l.lineTotalPaise,
          })),
          addressText: user.addressText,
          constraints: { diet: constraints.diet, allergens: constraints.allergens },
        });
        if (latest.cartHash === expectedHash) {
          activeConfirmation = {
            confirmationId: latest.id,
            expiresAt: latest.expiresAt.toISOString(),
            restaurantId: restaurant.id,
            restaurantName: restaurant.name,
            lines: latest.linesSnapshot,
            totalPaise: latest.totalPaise,
            etaMinutes: latest.etaMinutes,
            addressText: latest.addressText,
            constraints: latest.constraintsSnapshot,
            requiresAmountConfirmation: latest.requiresAmountConfirmation,
            profileBudgetPaise,
            exceedsProfileBudget,
            budgetWarning,
          };
        }
      }
    }

    return {
      userId: user.id,
      restaurantId: cart.restaurantId,
      restaurantName: restaurant?.name ?? null,
      lines,
      totalPaise,
      constraints,
      profileBudgetPaise,
      exceedsProfileBudget,
      budgetWarning,
      activeConfirmation,
    };
  }

  async getUserFavoriteKitchens(userId: string): Promise<FavoriteKitchenSuggestion[]> {
    const now = this.clock();
    return this.store.withTransaction(async (tx) => {
      const user = await tx.getUser(userId);
      if (!user) throw new DomainError('NOT_FOUND', 'User not found', 'Log in or create an account.');

      const pastOrders = (await tx.listUserOrders(userId, 20)).filter(
        (o) => o.status !== 'CANCELLED',
      );
      if (pastOrders.length === 0) return [];

      const constraints = mergeConstraints(user);
      const byRest = new Map<
        string,
        {
          count: number;
          lastOrderedAt: Date;
          dishCounts: Map<string, { count: number; lastQuantity: number; name: string }>;
        }
      >();

      for (const order of pastOrders) {
        let entry = byRest.get(order.restaurantId);
        if (!entry) {
          entry = {
            count: 0,
            lastOrderedAt: order.placedAt,
            dishCounts: new Map(),
          };
          byRest.set(order.restaurantId, entry);
        }
        entry.count += 1;
        if (order.placedAt > entry.lastOrderedAt) {
          entry.lastOrderedAt = order.placedAt;
        }
        for (const line of order.linesSnapshot) {
          const prev = entry.dishCounts.get(line.dishId);
          if (prev) {
            prev.count += 1;
          } else {
            entry.dishCounts.set(line.dishId, {
              count: 1,
              lastQuantity: line.quantity,
              name: line.name,
            });
          }
        }
      }

      const ranked = [...byRest.entries()]
        .sort((a, b) => b[1].count - a[1].count || b[1].lastOrderedAt.getTime() - a[1].lastOrderedAt.getTime())
        .slice(0, 3);

      const favorites: FavoriteKitchenSuggestion[] = [];
      for (const [restaurantId, stats] of ranked) {
        const restaurant = await tx.getRestaurant(restaurantId);
        if (!restaurant) continue;
        const dishIds = [...stats.dishCounts.keys()];
        const dishMap = new Map((await tx.listDishesByIds(dishIds)).map((d) => [d.id, d]));

        const topDishes = [...stats.dishCounts.entries()]
          .sort((a, b) => b[1].count - a[1].count)
          .slice(0, 3)
          .map(([dishId, info]) => {
            const dish = dishMap.get(dishId);
            const safety = dish ? checkDishSafety(dish, constraints) : { allowed: false };
            return {
              dishId,
              dishName: sanitizeTextForModel(dish?.name ?? info.name, 80),
              count: info.count,
              lastQuantity: info.lastQuantity,
              pricePaise: dish?.pricePaise ?? 0,
              allowed: Boolean(dish && safety.allowed),
            };
          });

        favorites.push({
          restaurantId: restaurant.id,
          restaurantName: sanitizeTextForModel(restaurant.name, 80),
          openNow: isRestaurantOpen(restaurant, now),
          orderCount: stats.count,
          lastOrderedAt: stats.lastOrderedAt.toISOString(),
          topDishes,
        });
      }

      return favorites;
    });
  }

  async getContextualSuggestions(
    userId: string,
    opts?: { weatherFetch?: typeof fetch; disableWeatherNetwork?: boolean },
  ): Promise<ContextualSuggestionResponse> {
    const now = this.clock();
    const user = await this.store.withTransaction((tx) => tx.getUser(userId));
    if (!user) throw new DomainError('NOT_FOUND', 'User not found', 'Log in or create an account.');

    const [{ mealSlot, istTimeLabel }, weather, favorites] = await Promise.all([
      Promise.resolve(getMealSlotInIst(now)),
      getCityWeather(user.city, {
        now,
        fetchImpl: opts?.weatherFetch,
        disableNetwork: opts?.disableWeatherNetwork,
      }),
      this.getUserFavoriteKitchens(userId),
    ]);

    const prompts = buildContextualPrompts({
      mealSlot,
      weather,
      diet: user.diet,
      allergens: user.allergens,
      city: user.city,
    });

    if (favorites.length > 0 && favorites[0].topDishes.some((d) => d.allowed)) {
      const fav = favorites[0];
      prompts.unshift(`Order my usual from ${fav.restaurantName}`);
    }

    return {
      mealSlot,
      istTimeLabel,
      weather,
      favorites,
      prompts: prompts.slice(0, 4),
    };
  }

  async createGroupOrder(
    userId: string,
    opts: { title?: string } = {},
  ): Promise<GroupOrderView> {
    const now = this.clock();
    return this.store.withTransaction(async (tx) => {
      const user = await tx.getUser(userId);
      if (!user) throw new DomainError('NOT_FOUND', 'User not found', 'Log in or create an account.');

      const cart = await tx.getCart(userId);
      const constraints = mergeConstraints(user, { excludeAllergens: cart.sessionAllergens });

      let startingRestaurantId = cart.restaurantId;
      if (startingRestaurantId) {
        const r = await tx.getRestaurant(startingRestaurantId);
        if (!r || !isRestaurantOpen(r, now)) {
          startingRestaurantId = null;
        }
      }

      const id = `grp_id_${crypto.randomUUID()}`;
      const shareCode = `grp_${crypto.randomBytes(12).toString('base64url')}`;
      const group: StoredGroupOrder = {
        id,
        shareCode,
        hostUserId: user.id,
        title: sanitizeTextForModel(opts.title?.trim() || `${user.city} Group Order`, 60),
        city: user.city,
        restaurantId: startingRestaurantId,
        diet: constraints.diet,
        allergens: [...constraints.allergens],
        status: 'OPEN',
        expiresAt: new Date(now.getTime() + GROUP_ORDER_TTL_MS),
        createdAt: now,
      };

      const initialItems: StoredGroupOrderItem[] = [];
      if (startingRestaurantId && cart.items.length > 0) {
        const hostGuest = sanitizeTextForModel(user.name || 'Host', 30) || 'Host';
        for (const item of cart.items) {
          initialItems.push({
            groupOrderId: id,
            guestName: hostGuest,
            dishId: item.dishId,
            quantity: item.quantity,
            unitPricePaise: item.unitPricePaise,
          });
        }
      }

      await tx.createGroupOrder(group, initialItems);
      return this.buildGroupOrderView(tx, group, initialItems, now);
    });
  }

  async getGroupOrderView(shareCode: string): Promise<GroupOrderView> {
    const now = this.clock();
    return this.store.withTransaction(async (tx) => {
      const record = await tx.getGroupOrder(shareCode);
      if (!record) {
        throw new DomainError('NOT_FOUND', 'Group order link not found', 'Ask the host for a fresh share link.');
      }
      return this.buildGroupOrderView(tx, record.group, record.items, now);
    });
  }

  async getGroupOrderMenu(
    shareCode: string,
    opts: { query?: string; restaurantId?: string } = {},
  ): Promise<{ group: GroupOrderView; restaurants: SearchResultRestaurant[] }> {
    const now = this.clock();
    return this.store.withTransaction(async (tx) => {
      const record = await tx.getGroupOrder(shareCode);
      if (!record) {
        throw new DomainError('NOT_FOUND', 'Group order link not found', 'Ask the host for a fresh share link.');
      }
      const { group, items } = record;
      const view = await this.buildGroupOrderView(tx, group, items, now);
      if (view.status !== 'OPEN') {
        return { group: view, restaurants: [] };
      }

      const host = await tx.getUser(group.hostUserId);
      const cityCenter = CITY_CENTERS[group.city] ?? CITY_CENTERS.Bengaluru;
      const baseLat = host?.lat ?? cityCenter.lat;
      const baseLng = host?.lng ?? cityCenter.lng;
      const constraints = { diet: group.diet, allergens: group.allergens };

      const targetRestId = group.restaurantId ?? opts.restaurantId ?? null;
      if (targetRestId) {
        const r = await tx.getRestaurant(targetRestId);
        if (!r || !isRestaurantOpen(r, now)) {
          return { group: view, restaurants: [] };
        }
        const rawDishes = await tx.listDishesByRestaurant(r.id);
        const safeDishes = rawDishes
          .filter((d) => !opts.query || d.name.toLowerCase().includes(opts.query.trim().toLowerCase()))
          .map((d) => ({
            ...toSafeDishSummary(d, constraints),
            etaMinutes: computeEtaMinutes(d.prepMinutes, baseLat, baseLng, r.lat, r.lng),
          }))
          .filter((d) => d.allowed);
        const eta = safeDishes.length
          ? Math.min(...safeDishes.map((d) => d.etaMinutes ?? 30))
          : computeEtaMinutes(15, baseLat, baseLng, r.lat, r.lng);
        const distKm = Math.round(haversineKm(baseLat, baseLng, r.lat, r.lng) * 10) / 10;
        return {
          group: view,
          restaurants: [
            {
              restaurant: toSafeRestaurantSummary(r, eta, now, distKm),
              dishes: safeDishes,
            },
          ],
        };
      }

      const pairs = await tx.searchCityDishes(group.city, opts.query);
      const grouped = new Map<
        string,
        { restaurant: SafeRestaurantSummary; dishes: SafeDishSummary[]; rating: number; minEta: number }
      >();
      for (const { restaurant, dish } of pairs) {
        if (!isRestaurantOpen(restaurant, now)) continue;
        const safeDish = toSafeDishSummary(dish, constraints);
        if (!safeDish.allowed) continue;
        const eta = computeEtaMinutes(dish.prepMinutes, baseLat, baseLng, restaurant.lat, restaurant.lng);
        const dishWithEta: SafeDishSummary = { ...safeDish, etaMinutes: eta };
        let entry = grouped.get(restaurant.id);
        if (!entry) {
          const distKm = Math.round(haversineKm(baseLat, baseLng, restaurant.lat, restaurant.lng) * 10) / 10;
          entry = {
            restaurant: toSafeRestaurantSummary(restaurant, eta, now, distKm),
            dishes: [],
            rating: restaurant.rating,
            minEta: eta,
          };
          grouped.set(restaurant.id, entry);
        } else if (eta < entry.minEta) {
          entry.minEta = eta;
          entry.restaurant.etaMinutes = eta;
        }
        if (entry.dishes.length < 10) {
          entry.dishes.push(dishWithEta);
        }
      }

      return {
        group: view,
        restaurants: [...grouped.values()]
          .sort((a, b) => b.rating - a.rating)
          .slice(0, 10)
          .map(({ restaurant, dishes }) => ({ restaurant, dishes })),
      };
    });
  }

  async addGroupOrderItem(
    shareCode: string,
    input: {
      guestName: string;
      dishId: string;
      quantity: number;
      guestKey?: string;
      actorUserId?: string | null;
    },
  ): Promise<GroupOrderView> {
    if (!Number.isInteger(input.quantity) || input.quantity < 0 || input.quantity > 50) {
      throw new DomainError('VALIDATION_ERROR', 'Quantity must be between 0 and 50', 'Choose a valid quantity.');
    }
    const cleanGuest = sanitizeTextForModel(input.guestName, 40);
    if (!cleanGuest) {
      throw new DomainError('VALIDATION_ERROR', 'Enter your name before adding dishes', 'Provide your name.');
    }

    const now = this.clock();
    const guestKeyHash = input.guestKey ? hashToken(input.guestKey) : undefined;
    return this.store.withTransaction(async (tx) => {
      const record = await tx.getGroupOrder(shareCode, true);
      if (!record) {
        throw new DomainError('NOT_FOUND', 'Group order link not found', 'Ask the host for a fresh share link.');
      }
      const { group, items } = record;
      if (group.status !== 'OPEN' || now.getTime() > group.expiresAt.getTime()) {
        throw new DomainError(
          'VALIDATION_ERROR',
          'This group order link is closed or expired',
          'Ask the host to share a new group link.',
        );
      }

      const isHost = Boolean(input.actorUserId && input.actorUserId === group.hostUserId);
      const existing = items.find(
        (i) => i.guestName.toLowerCase() === cleanGuest.toLowerCase() && i.dishId === input.dishId,
      );

      if (existing && !isHost && (!existing.guestKey || guestKeyHash !== existing.guestKey)) {
        throw new DomainError(
          'FORBIDDEN',
          'Only the guest session that added this dish or the host can modify it',
          'Use the same tab/browser or ask the host to adjust it.',
        );
      }

      if (input.quantity === 0) {
        if (!isHost && (!existing?.guestKey || guestKeyHash !== existing.guestKey)) {
          throw new DomainError(
            'FORBIDDEN',
            'Only the guest session that added this dish or the host can remove it',
            'Ask the host to remove this line.',
          );
        }
        await tx.removeGroupOrderItem(group.id, existing?.guestName ?? cleanGuest, input.dishId);
        const updated = await tx.getGroupOrder(shareCode);
        return this.buildGroupOrderView(tx, updated!.group, updated!.items, now);
      }

      const dish = await tx.getDish(input.dishId);
      if (!dish) {
        throw new DomainError('NOT_FOUND', `Dish ${input.dishId} not found`, 'Pick a dish from the menu.');
      }
      const restaurant = await tx.getRestaurant(dish.restaurantId);
      if (!restaurant || !isRestaurantOpen(restaurant, now)) {
        throw new DomainError(
          'RESTAURANT_CLOSED',
          `${restaurant?.name ?? 'Kitchen'} is currently closed`,
          'Pick an open kitchen.',
        );
      }
      if (restaurant.city.toLowerCase() !== group.city.toLowerCase()) {
        throw new DomainError(
          'VALIDATION_ERROR',
          `Dish is in ${restaurant.city}, outside group city ${group.city}`,
          `Choose a kitchen in ${group.city}.`,
        );
      }
      if (group.restaurantId && group.restaurantId !== dish.restaurantId) {
        throw new DomainError(
          'CART_CONFLICT',
          'Group order is locked to another kitchen',
          'Choose dishes from the active group kitchen.',
          { currentRestaurantId: group.restaurantId, requestedRestaurantId: dish.restaurantId },
        );
      }

      // Code-enforced safety against the host's diet and allergens
      const safety = checkDishSafety(dish, { diet: group.diet, allergens: group.allergens });
      if (!safety.allowed) {
        throw new DomainError(
          safety.blockedCode ?? 'DIET_BLOCKED',
          `${dish.name} blocked by host Kitchen Pass: ${safety.blockedReason}`,
          `Pick a dish allowed for ${group.diet}${group.allergens.length ? ` without ${group.allergens.join(', ')}` : ''}.`,
        );
      }

      await tx.upsertGroupOrderItem(
        group.id,
        {
          groupOrderId: group.id,
          guestName: existing?.guestName ?? cleanGuest,
          guestKey: guestKeyHash,
          dishId: dish.id,
          quantity: input.quantity,
          unitPricePaise: dish.pricePaise,
        },
        group.restaurantId ? undefined : dish.restaurantId,
      );

      const updated = await tx.getGroupOrder(shareCode);
      return this.buildGroupOrderView(tx, updated!.group, updated!.items, now);
    });
  }

  async importGroupOrderToCart(userId: string, shareCode: string): Promise<CartView> {
    const now = this.clock();
    return this.store.withTransaction(async (tx) => {
      const record = await tx.getGroupOrder(shareCode, true);
      if (!record) {
        throw new DomainError('NOT_FOUND', 'Group order link not found', 'Check the share code.');
      }
      const { group, items } = record;
      if (group.hostUserId !== userId) {
        throw new DomainError('FORBIDDEN', 'Only the host can import a group order', 'Ask the host to import.');
      }
      if (group.status !== 'OPEN') {
        throw new DomainError(
          'CART_CONFLICT',
          'This group order has already been imported or closed',
          'Create a new group link for additional orders.',
        );
      }
      if (now.getTime() > group.expiresAt.getTime()) {
        throw new DomainError(
          'VALIDATION_ERROR',
          'This group order link has expired',
          'Create a new group link to collect orders.',
        );
      }
      if (items.length === 0 || !group.restaurantId) {
        throw new DomainError('CART_EMPTY', 'Group order has no items yet', 'Wait for friends to add dishes.');
      }

      const user = await tx.getUser(userId);
      if (!user) throw new DomainError('NOT_FOUND', 'User not found', 'Log in again.');

      const restaurant = await tx.getRestaurant(group.restaurantId);
      if (!restaurant || !isRestaurantOpen(restaurant, now)) {
        throw new DomainError('RESTAURANT_CLOSED', 'Group kitchen is closed now', 'Start a new order.');
      }

      const cart = await tx.getCart(userId, true);
      const constraints = mergeConstraints(user, { excludeAllergens: [...cart.sessionAllergens, ...group.allergens] });
      const dishMap = new Map((await tx.listDishesByIds(items.map((i) => i.dishId))).map((d) => [d.id, d]));

      const mergedByDish = new Map<string, { dishId: string; quantity: number; unitPricePaise: number }>();
      for (const item of items) {
        const dish = dishMap.get(item.dishId);
        if (!dish) continue;
        const safety = checkDishSafety(dish, constraints);
        if (!safety.allowed) {
          throw new DomainError(
            safety.blockedCode ?? 'DIET_BLOCKED',
            `${dish.name} blocked by your current Kitchen Pass: ${safety.blockedReason}`,
            'Have the guest remove the restricted dish.',
          );
        }
        const prev = mergedByDish.get(dish.id);
        mergedByDish.set(dish.id, {
          dishId: dish.id,
          quantity: (prev?.quantity ?? 0) + item.quantity,
          unitPricePaise: dish.pricePaise,
        });
      }

      const nextCart: StoredCart = {
        userId,
        restaurantId: group.restaurantId,
        sessionAllergens: constraints.allergens.filter(
          (a) => !user.allergens.map((ua) => ua.toLowerCase()).includes(a),
        ),
        items: [...mergedByDish.values()],
      };
      await tx.saveCart(nextCart);
      await tx.invalidateUnusedConfirmations(userId, now);
      await tx.updateGroupOrderStatus(group.id, 'IMPORTED');
      return this.buildCartView(tx, user, nextCart);
    });
  }

  private async buildGroupOrderView(
    tx: DomainTx,
    group: StoredGroupOrder,
    items: StoredGroupOrderItem[],
    now: Date = this.clock(),
  ): Promise<GroupOrderView> {
    const restaurant = group.restaurantId ? await tx.getRestaurant(group.restaurantId) : null;
    const dishMap = new Map(
      (await tx.listDishesByIds(items.map((i) => i.dishId))).map((d) => [d.id, d]),
    );
    let totalPaise = 0;
    const lines: GroupOrderLineView[] = [];
    for (const item of items) {
      const dish = dishMap.get(item.dishId);
      if (!dish) continue;
      const lineTotalPaise = dish.pricePaise * item.quantity;
      totalPaise += lineTotalPaise;
      lines.push({
        guestName: item.guestName,
        dishId: dish.id,
        dishName: dish.name,
        quantity: item.quantity,
        unitPricePaise: dish.pricePaise,
        lineTotalPaise,
        vegType: dish.vegType,
        jainFriendly: dish.jainFriendly,
      });
    }
    const effectiveStatus =
      group.status === 'OPEN' && now.getTime() > group.expiresAt.getTime() ? 'CLOSED' : group.status;
    return {
      shareCode: group.shareCode,
      title: group.title,
      city: group.city,
      restaurantId: group.restaurantId,
      restaurantName: restaurant ? sanitizeTextForModel(restaurant.name, 80) : null,
      diet: group.diet,
      allergens: [...group.allergens],
      status: effectiveStatus,
      expiresAt: group.expiresAt.toISOString(),
      lines,
      totalPaise,
    };
  }
}
