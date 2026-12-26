export type City = 'Bengaluru' | 'Mumbai' | 'Delhi' | 'Hyderabad' | 'Pune' | 'Chennai';
export type Diet = 'veg' | 'jain' | 'eggetarian' | 'nonveg';
export type OrderStatus =
  | 'PLACED'
  | 'ACCEPTED'
  | 'PREPARING'
  | 'OUT_FOR_DELIVERY'
  | 'DELIVERED'
  | 'CANCELLED';

export interface UserProfile {
  id: string;
  email: string;
  name: string;
  phone: string;
  addressText: string;
  city: City;
  lat: number;
  lng: number;
  diet: Diet;
  allergens: string[];
  budgetPaise: number | null;
}

export interface SafeRestaurantSummary {
  id: string;
  name: string;
  city: City;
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
  vegType: 'veg' | 'egg' | 'nonveg';
  jainFriendly: boolean;
  spiceLevel: number;
  allergens: string[];
  pricePaise: number;
  prepMinutes: number;
  etaMinutes?: number;
  rating: number;
  allowed: boolean;
  blockedCode?: string;
  blockedReason?: string;
}

export interface SearchResultRestaurant {
  restaurant: SafeRestaurantSummary;
  dishes: SafeDishSummary[];
}

export interface CartLineView {
  dishId: string;
  name: string;
  quantity: number;
  unitPricePaise: number;
  lineTotalPaise: number;
  vegType: 'veg' | 'egg' | 'nonveg';
  jainFriendly: boolean;
  allergens: string[];
}

export interface CartView {
  restaurantId: string | null;
  restaurantName: string | null;
  lines: CartLineView[];
  totalPaise: number;
  constraints: {
    diet: Diet;
    allergens: string[];
  };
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
  constraints: {
    diet: Diet;
    allergens: string[];
  };
  requiresAmountConfirmation: boolean;
  profileBudgetPaise?: number | null;
  exceedsProfileBudget?: boolean;
  budgetWarning?: string | null;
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
  totalPaise: number;
  addressText: string;
  placedAt?: string;
  lines: Array<{
    dishId: string;
    name: string;
    quantity: number;
    unitPricePaise: number;
  }>;
  timeline: OrderTimelineEvent[];
}

export interface McpTokenSummary {
  id: string;
  label: string;
  tokenPrefix: string;
  createdAt: string;
  lastUsedAt?: string | null;
  revokedAt: string | null;
}

export interface SessionSummary {
  id: string;
  createdAt: string;
  expiresAt: string;
  isCurrent: boolean;
}

export interface ToolChit {
  id: string;
  toolName: string;
  label: string;
  input: Record<string, unknown>;
  output: unknown;
  isError: boolean;
  errorCode?: string;
  durationMs: number;
}

export interface GenieOption {
  index: number;
  restaurantId: string;
  restaurantName: string;
  dishId: string;
  dishName: string;
  vegType: 'veg' | 'egg' | 'nonveg';
  jainFriendly: boolean;
  priceRupees: number;
  etaMinutes: number;
  spiceLevel: number;
  whyFits: string;
}

export interface BlockedHold {
  dishId?: string;
  dishName?: string;
  code: string;
  reason: string;
  nextStep: string;
}

export interface GenieChatResponse {
  reply: string;
  chits: ToolChit[];
  options: GenieOption[];
  blockedHolds: BlockedHold[];
  cart: CartView;
  preview: OrderPreview | null;
  placedOrder: TrackedOrder | null;
  pendingConfirmationId: string | null;
  awaitingAmountConfirmation: boolean;
  sessionConstraints: {
    diet?: 'veg' | 'jain';
    excludeAllergens: string[];
    maxPriceRupees?: number;
    maxEtaMin?: number;
    minSpice?: number;
  };
  modelUsed: string;
  providerUsed: string;
  usage: {
    inputTokens: number;
    outputTokens: number;
    totalTokens: number;
  };
  latencyMs: number;
  actualCostInr: 0;
  estimatedListCostUsd: number;
  degraded: boolean;
}

export interface GroupOrderLineView {
  guestName: string;
  dishId: string;
  dishName: string;
  quantity: number;
  unitPricePaise: number;
  lineTotalPaise: number;
  vegType: 'veg' | 'egg' | 'nonveg';
  jainFriendly: boolean;
}

export interface GroupOrderView {
  shareCode: string;
  title: string;
  city: City;
  restaurantId: string | null;
  restaurantName: string | null;
  diet: Diet;
  allergens: string[];
  status: 'OPEN' | 'IMPORTED' | 'CLOSED';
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
