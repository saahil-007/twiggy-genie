import type { GroupOrderStatus, OrderStatus } from '../db/schema.ts';
import type { DomainStore, DomainTx, StoredCart, StoredConfirmation } from './store.ts';
import type {
  DishRecord,
  OrderRecord,
  OrderTimelineEvent,
  RestaurantRecord,
  StoredGroupOrder,
  StoredGroupOrderItem,
  UserProfile,
} from './types.ts';

export class MemoryDomainStore implements DomainStore {
  readonly users = new Map<string, UserProfile>();
  readonly restaurants = new Map<string, RestaurantRecord>();
  readonly dishes = new Map<string, DishRecord>();
  readonly carts = new Map<string, StoredCart>();
  readonly confirmations = new Map<string, StoredConfirmation>();
  readonly orders = new Map<string, OrderRecord>();
  readonly orderEvents = new Map<string, OrderTimelineEvent[]>();
  readonly groupOrders = new Map<string, StoredGroupOrder>();
  readonly groupOrderItems = new Map<string, StoredGroupOrderItem[]>();

  private lock: Promise<void> = Promise.resolve();

  constructor(seed?: { restaurants?: RestaurantRecord[]; dishes?: DishRecord[]; users?: UserProfile[] }) {
    for (const r of seed?.restaurants ?? []) this.restaurants.set(r.id, r);
    for (const d of seed?.dishes ?? []) this.dishes.set(d.id, d);
    for (const u of seed?.users ?? []) this.users.set(u.id, u);
  }

  async withTransaction<T>(fn: (tx: DomainTx) => Promise<T>): Promise<T> {
    let release!: () => void;
    const prev = this.lock;
    this.lock = new Promise<void>((res) => {
      release = res;
    });
    await prev;

    const tx: DomainTx = {
      getUser: async (userId) => {
        const u = this.users.get(userId);
        return u ? { ...u, allergens: [...u.allergens] } : null;
      },
      getRestaurant: async (restaurantId) => {
        const r = this.restaurants.get(restaurantId);
        return r ? { ...r } : null;
      },
      listRestaurantsByCity: async (city) =>
        [...this.restaurants.values()].filter((r) => r.city.toLowerCase() === city.toLowerCase()),
      getDish: async (dishId) => {
        const d = this.dishes.get(dishId);
        return d ? { ...d, allergens: [...d.allergens] } : null;
      },
      listDishesByRestaurant: async (restaurantId) =>
        [...this.dishes.values()].filter((d) => d.restaurantId === restaurantId),
      listDishesByIds: async (dishIds) =>
        dishIds
          .map((id) => this.dishes.get(id))
          .filter((d): d is DishRecord => Boolean(d))
          .map((d) => ({ ...d, allergens: [...d.allergens] })),
      searchCityDishes: async (city, query) => {
        const q = query?.trim().toLowerCase() ?? '';
        const tokens = q.split(/\s+/).filter((t) => t.length >= 2);
        const cityRestaurants = new Map(
          [...this.restaurants.values()]
            .filter((r) => r.city.toLowerCase() === city.toLowerCase())
            .map((r) => [r.id, r]),
        );
        const results: Array<{ restaurant: RestaurantRecord; dish: DishRecord }> = [];
        for (const d of this.dishes.values()) {
          const r = cityRestaurants.get(d.restaurantId);
          if (!r) continue;
          if (!q) {
            results.push({ restaurant: r, dish: d });
            continue;
          }
          const haystack = `${d.name} ${r.name} ${r.cuisine}`.toLowerCase();
          if (haystack.includes(q) || (tokens.length > 1 && tokens.every((t) => haystack.includes(t)))) {
            results.push({ restaurant: r, dish: d });
          }
        }
        return results;
      },
      getCart: async (userId, _lock) => {
        const existing = this.carts.get(userId);
        if (!existing) {
          return { userId, restaurantId: null, sessionAllergens: [], items: [] };
        }
        return {
          userId: existing.userId,
          restaurantId: existing.restaurantId,
          sessionAllergens: [...existing.sessionAllergens],
          items: existing.items.map((i) => ({ ...i })),
        };
      },
      saveCart: async (cart) => {
        this.carts.set(cart.userId, {
          userId: cart.userId,
          restaurantId: cart.restaurantId,
          sessionAllergens: [...cart.sessionAllergens],
          items: cart.items.map((i) => ({ ...i })),
        });
      },
      clearCart: async (userId) => {
        const existing = this.carts.get(userId);
        this.carts.set(userId, {
          userId,
          restaurantId: null,
          sessionAllergens: existing ? [...existing.sessionAllergens] : [],
          items: [],
        });
      },
      createConfirmation: async (conf) => {
        this.confirmations.set(conf.id, { ...conf });
      },
      getConfirmationForUpdate: async (confirmationId) => {
        const c = this.confirmations.get(confirmationId);
        return c ? { ...c } : null;
      },
      getLatestValidConfirmation: async (userId, now) => {
        const valid = [...this.confirmations.values()]
          .filter((c) => c.userId === userId && !c.usedAt && c.expiresAt.getTime() > now.getTime())
          .sort((a, b) => b.expiresAt.getTime() - a.expiresAt.getTime());
        return valid.length > 0 ? { ...valid[0] } : null;
      },
      markConfirmationUsed: async (confirmationId, usedAt, orderId) => {
        const c = this.confirmations.get(confirmationId);
        if (c) {
          c.usedAt = usedAt;
          c.orderId = orderId;
        }
      },
      invalidateUnusedConfirmations: async (userId, now) => {
        for (const c of this.confirmations.values()) {
          if (c.userId === userId && !c.usedAt && c.expiresAt > now) {
            c.expiresAt = new Date(now.getTime() - 1000);
          }
        }
      },
      createOrder: async (order, initialEvents) => {
        this.orders.set(order.id, { ...order });
        this.orderEvents.set(order.id, [...initialEvents]);
      },
      getOrder: async (orderId) => {
        const o = this.orders.get(orderId);
        return o ? { ...o } : null;
      },
      listUserOrders: async (userId, limit = 20) =>
        [...this.orders.values()]
          .filter((o) => o.userId === userId)
          .sort((a, b) => b.placedAt.getTime() - a.placedAt.getTime())
          .slice(0, limit)
          .map((o) => ({ ...o })),
      getOrderEvents: async (orderId) => [...(this.orderEvents.get(orderId) ?? [])],
      saveOrderProgress: async (orderId, status: OrderStatus, events, cancelledAt) => {
        const o = this.orders.get(orderId);
        if (o) {
          o.status = status;
          if (cancelledAt !== undefined) o.cancelledAt = cancelledAt;
        }
        this.orderEvents.set(orderId, [...events]);
      },
      createGroupOrder: async (group, initialItems = []) => {
        this.groupOrders.set(group.shareCode, { ...group, allergens: [...group.allergens] });
        this.groupOrderItems.set(
          group.id,
          initialItems.map((i) => ({ ...i })),
        );
      },
      getGroupOrder: async (shareCode, _lock) => {
        const g = this.groupOrders.get(shareCode);
        if (!g) return null;
        const items = this.groupOrderItems.get(g.id) ?? [];
        return {
          group: { ...g, allergens: [...g.allergens] },
          items: items.map((i) => ({ ...i })),
        };
      },
      upsertGroupOrderItem: async (groupOrderId, item, restaurantIdToSet) => {
        if (restaurantIdToSet !== undefined) {
          for (const g of this.groupOrders.values()) {
            if (g.id === groupOrderId && !g.restaurantId) {
              g.restaurantId = restaurantIdToSet;
            }
          }
        }
        const items = this.groupOrderItems.get(groupOrderId) ?? [];
        const idx = items.findIndex(
          (i) => i.guestName.toLowerCase() === item.guestName.toLowerCase() && i.dishId === item.dishId,
        );
        if (idx >= 0) {
          items[idx] = {
            ...item,
            guestKey: item.guestKey || items[idx].guestKey,
          };
        } else {
          items.push({ ...item });
        }
        this.groupOrderItems.set(groupOrderId, items);
      },
      removeGroupOrderItem: async (groupOrderId, guestName, dishId) => {
        const items = this.groupOrderItems.get(groupOrderId) ?? [];
        this.groupOrderItems.set(
          groupOrderId,
          items.filter(
            (i) => !(i.guestName.toLowerCase() === guestName.toLowerCase() && i.dishId === dishId),
          ),
        );
      },
      updateGroupOrderStatus: async (groupOrderId, status: GroupOrderStatus) => {
        for (const g of this.groupOrders.values()) {
          if (g.id === groupOrderId) {
            g.status = status;
          }
        }
      },
    };

    try {
      return await fn(tx);
    } finally {
      release();
    }
  }
}
