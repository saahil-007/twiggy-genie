import type { Diet, GroupOrderStatus, OrderStatus } from '../db/schema.ts';
import type {
  DishRecord,
  OrderPreview,
  OrderRecord,
  OrderTimelineEvent,
  RestaurantRecord,
  StoredGroupOrder,
  StoredGroupOrderItem,
  UserProfile,
} from './types.ts';

export interface StoredCart {
  userId: string;
  restaurantId: string | null;
  sessionAllergens: string[];
  items: Array<{ dishId: string; quantity: number; unitPricePaise: number }>;
}

export interface StoredConfirmation {
  id: string;
  userId: string;
  restaurantId: string;
  cartHash: string;
  linesSnapshot: OrderPreview['lines'];
  totalPaise: number;
  etaMinutes: number;
  addressText: string;
  constraintsSnapshot: { diet: Diet; allergens: string[] };
  requiresAmountConfirmation: boolean;
  expiresAt: Date;
  usedAt: Date | null;
  orderId: string | null;
}

export interface DomainTx {
  getUser(userId: string): Promise<UserProfile | null>;
  getRestaurant(restaurantId: string): Promise<RestaurantRecord | null>;
  listRestaurantsByCity(city: string): Promise<RestaurantRecord[]>;
  getDish(dishId: string): Promise<DishRecord | null>;
  listDishesByRestaurant(restaurantId: string): Promise<DishRecord[]>;
  listDishesByIds(dishIds: string[]): Promise<DishRecord[]>;
  searchCityDishes(city: string, query?: string): Promise<Array<{ restaurant: RestaurantRecord; dish: DishRecord }>>;

  getCart(userId: string, lock?: boolean): Promise<StoredCart>;
  saveCart(cart: StoredCart): Promise<void>;
  clearCart(userId: string): Promise<void>;

  createConfirmation(conf: StoredConfirmation): Promise<void>;
  getConfirmationForUpdate(confirmationId: string): Promise<StoredConfirmation | null>;
  getLatestValidConfirmation(userId: string, now: Date): Promise<StoredConfirmation | null>;
  markConfirmationUsed(confirmationId: string, usedAt: Date, orderId: string): Promise<void>;
  invalidateUnusedConfirmations(userId: string, now: Date): Promise<void>;

  createOrder(order: OrderRecord, initialEvents: OrderTimelineEvent[]): Promise<void>;
  getOrder(orderId: string): Promise<OrderRecord | null>;
  listUserOrders(userId: string, limit?: number): Promise<OrderRecord[]>;
  getOrderEvents(orderId: string): Promise<OrderTimelineEvent[]>;
  saveOrderProgress(orderId: string, status: OrderStatus, events: OrderTimelineEvent[], cancelledAt?: Date | null): Promise<void>;

  createGroupOrder(group: StoredGroupOrder, initialItems?: StoredGroupOrderItem[]): Promise<void>;
  getGroupOrder(shareCode: string, lock?: boolean): Promise<{ group: StoredGroupOrder; items: StoredGroupOrderItem[] } | null>;
  upsertGroupOrderItem(groupOrderId: string, item: StoredGroupOrderItem, restaurantIdToSet?: string | null): Promise<void>;
  removeGroupOrderItem(groupOrderId: string, guestName: string, dishId: string): Promise<void>;
  updateGroupOrderStatus(groupOrderId: string, status: GroupOrderStatus): Promise<void>;
}

export interface DomainStore {
  withTransaction<T>(fn: (tx: DomainTx) => Promise<T>): Promise<T>;
}
