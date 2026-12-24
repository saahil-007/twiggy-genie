import type { CartView, OrderPreview, TrackedOrder } from '../domain/types.ts';

export const GENIE_MODEL_TOOL_NAMES = [
  'search_restaurants',
  'get_menu',
  'add_to_cart',
  'view_cart',
  'preview_order',
  'track_order',
  'cancel_order',
] as const;

export type GenieModelToolName = (typeof GENIE_MODEL_TOOL_NAMES)[number];

export interface SessionConstraintExtract {
  diet?: 'veg' | 'jain';
  excludeAllergens: string[];
  maxPriceRupees?: number;
  maxEtaMin?: number;
  minSpice?: number;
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
  code: 'ALLERGEN_BLOCKED' | 'DIET_BLOCKED' | 'RESTAURANT_CLOSED' | 'CART_CONFLICT' | string;
  reason: string;
  nextStep: string;
}

export interface ChatHistoryTurn {
  role: 'user' | 'assistant';
  text: string;
}

export interface GenieChatRequest {
  message: string;
  history?: ChatHistoryTurn[];
  pendingConfirmationId?: string | null;
  awaitingAmountConfirmation?: boolean;
  sessionAllergens?: string[];
}

export interface GenieTokenUsage {
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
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
  sessionConstraints: SessionConstraintExtract;
  modelUsed: string;
  providerUsed: string;
  usage: GenieTokenUsage;
  latencyMs: number;
  actualCostInr: 0;
  estimatedListCostUsd: number;
  degraded: boolean;
}
