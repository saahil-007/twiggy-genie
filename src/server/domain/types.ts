import { z } from 'zod';
import { DIETS, GROUP_ORDER_STATUSES, ORDER_STATUSES, VEG_TYPES, type Diet, type GroupOrderStatus, type OrderStatus, type VegType } from '../db/schema.ts';

export const DomainErrorCodeSchema = z.enum([
  'ALLERGEN_BLOCKED',
  'DIET_BLOCKED',
  'RESTAURANT_CLOSED',
  'CART_CONFLICT',
  'CART_EMPTY',
  'CONFIRMATION_INVALID',
  'AMOUNT_CONFIRMATION_REQUIRED',
  'NOT_CANCELLABLE',
  'NOT_FOUND',
  'VALIDATION_ERROR',
  'FORBIDDEN',
]);

export type DomainErrorCode = z.infer<typeof DomainErrorCodeSchema>;

export class DomainError extends Error {
  readonly code: DomainErrorCode;
  readonly nextStep: string;
  readonly details?: Record<string, unknown>;

  constructor(code: DomainErrorCode, message: string, nextStep: string, details?: Record<string, unknown>) {
    super(message);
    this.name = 'DomainError';
    this.code = code;
    this.nextStep = nextStep;
    this.details = details;
  }
}

export const DietSchema = z.enum(DIETS);
export const VegTypeSchema = z.enum(VEG_TYPES);
export const OrderStatusSchema = z.enum(ORDER_STATUSES);
export const GroupOrderStatusSchema = z.enum(GROUP_ORDER_STATUSES);

export interface UserProfile {
  id: string;
  email: string;
  name: string;
  phone: string;
  addressText: string;
  city: string;
  lat: number;
  lng: number;
  diet: Diet;
  allergens: string[];
  budgetPaise: number | null;
}

export interface RestaurantRecord {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  description: string; // Untrusted raw text — NEVER forwarded to LLMs
  lat: number;
  lng: number;
  rating: number;
  openHours: string;
  isOpen: boolean;
  priceBand: number;
}

export interface DishRecord {
  id: string;
  restaurantId: string;
  name: string;
  vegType: VegType;
  jainFriendly: boolean;
  spiceLevel: number;
  allergens: string[];
  pricePaise: number;
  prepMinutes: number;
  rating: number;
}

export interface SessionConstraints {
  diet?: Diet;
  excludeAllergens?: string[];
  maxPricePaise?: number;
  maxEtaMin?: number;
}

export interface EffectiveConstraints {
  diet: Diet;
  allergens: string[];
  maxPricePaise?: number;
  maxEtaMin?: number;
}

/** Model-safe restaurant projection: description is strictly omitted. */
export interface SafeRestaurantSummary {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  rating: number;
  openHours: string;
  openNow: boolean;
  priceBand: number;
  etaMinutes: number;
  distanceKm?: number;
}

export interface SafeDishSummary {
  id: string;
  restaurantId: string;
  name: string;
  vegType: VegType;
  jainFriendly: boolean;
  spiceLevel: number;
  allergens: string[];
  pricePaise: number;
  prepMinutes: number;
  etaMinutes?: number;
  rating: number;
  allowed: boolean;
  blockedReason: string | null;
  blockedCode: 'ALLERGEN_BLOCKED' | 'DIET_BLOCKED' | null;
}

export interface CartLineView {
  dishId: string;
  name: string;
  quantity: number;
  unitPricePaise: number;
  lineTotalPaise: number;
  vegType: VegType;
  jainFriendly: boolean;
  allergens: string[];
}

export interface CartView {
  userId: string;
  restaurantId: string | null;
  restaurantName: string | null;
  lines: CartLineView[];
  totalPaise: number;
  constraints: EffectiveConstraints;
  profileBudgetPaise?: number | null;
  exceedsProfileBudget?: boolean;
  budgetWarning?: string | null;
  activeConfirmation?: OrderPreview | null;
}

export interface OrderPreview {
  confirmationId: string;
  expiresAt: string;
  restaurantId: string;
  restaurantName: string;
  lines: Array<{
    dishId: string;
    name: string;
    quantity: number;
    unitPricePaise: number;
    lineTotalPaise: number;
  }>;
  totalPaise: number;
  etaMinutes: number;
  addressText: string;
  constraints: { diet: Diet; allergens: string[] };
  requiresAmountConfirmation: boolean;
  profileBudgetPaise?: number | null;
  exceedsProfileBudget?: boolean;
  budgetWarning?: string | null;
}

export interface OrderRecord {
  id: string;
  userId: string;
  restaurantId: string;
  confirmationId: string;
  linesSnapshot: OrderPreview['lines'];
  totalPaise: number;
  prepMinutes: number;
  travelMinutes: number;
  etaMinutes: number;
  addressText: string;
  status: OrderStatus;
  placedAt: Date;
  cancelledAt: Date | null;
}

export interface OrderTimelineEvent {
  status: OrderStatus;
  occurredAt: string;
}

export interface TrackedOrder {
  orderId: string;
  restaurantId: string;
  status: OrderStatus;
  etaMinutes: number;
  addressText: string;
  totalPaise: number;
  lines: OrderPreview['lines'];
  timeline: OrderTimelineEvent[];
}

export interface StoredGroupOrder {
  id: string;
  shareCode: string;
  hostUserId: string;
  title: string;
  city: string;
  restaurantId: string | null;
  diet: Diet;
  allergens: string[];
  status: GroupOrderStatus;
  expiresAt: Date;
  createdAt: Date;
}

export interface StoredGroupOrderItem {
  id?: number;
  groupOrderId: string;
  guestName: string;
  guestKey?: string;
  dishId: string;
  quantity: number;
  unitPricePaise: number;
}

export interface GroupOrderLineView {
  guestName: string;
  dishId: string;
  dishName: string;
  quantity: number;
  unitPricePaise: number;
  lineTotalPaise: number;
  vegType: VegType;
  jainFriendly: boolean;
}

/** Public-safe group order view: strictly zero host PII (email, phone, street address, userId). */
export interface GroupOrderView {
  shareCode: string;
  title: string;
  city: string;
  restaurantId: string | null;
  restaurantName: string | null;
  diet: Diet;
  allergens: string[];
  status: GroupOrderStatus;
  expiresAt: string;
  lines: GroupOrderLineView[];
  totalPaise: number;
}

export interface FavoriteKitchenSuggestion {
  restaurantId: string;
  restaurantName: string;
  openNow: boolean;
  orderCount: number;
  lastOrderedAt: string;
  topDishes: Array<{
    dishId: string;
    dishName: string;
    count: number;
    lastQuantity: number;
    pricePaise: number;
    allowed: boolean;
  }>;
}

export interface ContextualSuggestionResponse {
  mealSlot: 'Breakfast' | 'Lunch' | 'Evening snacks' | 'Dinner' | 'Late-night';
  istTimeLabel: string;
  weather: {
    condition: 'rainy' | 'hot' | 'cool' | 'pleasant';
    summary: string;
    tempC: number | null;
  };
  favorites: FavoriteKitchenSuggestion[];
  prompts: string[];
}
