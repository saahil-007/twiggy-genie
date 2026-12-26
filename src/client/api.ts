import type {
  CartView,
  City,
  ContextualSuggestionResponse,
  Diet,
  GenieChatResponse,
  GroupOrderView,
  McpTokenSummary,
  OrderPreview,
  SafeDishSummary,
  SafeRestaurantSummary,
  SearchResultRestaurant,
  SessionSummary,
  TrackedOrder,
  UserProfile,
} from './types.ts';

let inMemorySessionToken: string | null = null;

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly nextStep?: string;
  readonly details?: Record<string, unknown>;

  constructor(
    status: number,
    code: string,
    message: string,
    nextStep?: string,
    details?: Record<string, unknown>,
  ) {
    super(message);
    this.status = status;
    this.code = code;
    this.nextStep = nextStep;
    this.details = details;
  }
}

export function getStoredToken(): string | null {
  return inMemorySessionToken;
}

export function setStoredToken(token: string | null): void {
  inMemorySessionToken = token;
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = getStoredToken();
  const headers = new Headers(init.headers);
  if (token && !headers.has('authorization')) {
    headers.set('authorization', `Bearer ${token}`);
  }
  if (init.body && !headers.has('content-type')) {
    headers.set('content-type', 'application/json');
  }
  if (!headers.has('x-requested-with')) {
    headers.set('x-requested-with', 'TwiggyPass');
  }

  const res = await fetch(path, { ...init, headers, credentials: 'same-origin' });
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;

  if (!res.ok) {
    const err = (data.error as Record<string, unknown> | undefined) ?? {};
    const nextStep =
      typeof err.nextStep === 'string'
        ? err.nextStep
        : typeof err.next_step === 'string'
          ? err.next_step
          : undefined;
    throw new ApiError(
      res.status,
      String(err.code ?? 'HTTP_ERROR'),
      String(err.message ?? `Request failed (${res.status})`),
      nextStep,
      err.details as Record<string, unknown> | undefined,
    );
  }

  return data as T;
}

export const api = {
  signup(input: {
    email: string;
    password: string;
    name: string;
    phone?: string;
    addressText: string;
    city: City;
    lat?: number;
    lng?: number;
    diet: Diet;
    allergens: string[];
    budgetPaise?: number | null;
  }) {
    return request<{ token: string; user: UserProfile }>('/api/auth/signup', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  },

  login(input: { email: string; password: string }) {
    return request<{ token: string; user: UserProfile }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  },

  logout() {
    return request<{ ok: boolean }>('/api/auth/logout', { method: 'POST' });
  },

  getSession() {
    return request<{ authenticated: boolean; user: UserProfile | null }>('/api/auth/session');
  },

  getProfile() {
    return request<{ user: UserProfile }>('/api/profile');
  },

  updateProfile(patch: Partial<Omit<UserProfile, 'id' | 'email'>>) {
    return request<{ user: UserProfile }>('/api/profile', {
      method: 'PATCH',
      body: JSON.stringify(patch),
    });
  },

  listTokens() {
    return request<{ tokens: McpTokenSummary[] }>('/api/tokens');
  },

  createToken(label: string) {
    return request<McpTokenSummary & { token: string }>('/api/tokens', {
      method: 'POST',
      body: JSON.stringify({ label }),
    });
  },

  revokeToken(id: string) {
    return request<{ ok: boolean }>(`/api/tokens/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
  },

  listSessions() {
    return request<{ sessions: SessionSummary[] }>('/api/sessions');
  },

  revokeSession(id: string) {
    return request<{ ok: boolean; revokedCurrent: boolean }>(`/api/sessions/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
  },

  searchRestaurants(params: {
    query?: string;
    cuisine?: string;
    veg?: boolean;
    maxPriceRupees?: number;
    maxEtaMin?: number;
    spice?: number;
    excludeAllergens?: string[];
    limit?: number;
    sort?: 'rating' | 'distance';
    includeClosed?: boolean;
  }) {
    const qs = new URLSearchParams();
    if (params.query) qs.set('query', params.query);
    if (params.cuisine) qs.set('cuisine', params.cuisine);
    if (params.veg) qs.set('veg', 'true');
    if (params.maxPriceRupees) qs.set('max_price', String(params.maxPriceRupees));
    if (params.maxEtaMin) qs.set('max_eta_min', String(params.maxEtaMin));
    if (params.spice !== undefined) qs.set('spice', String(params.spice));
    if (params.excludeAllergens?.length) qs.set('exclude_allergens', params.excludeAllergens.join(','));
    if (params.limit) qs.set('limit', String(params.limit));
    if (params.sort) qs.set('sort', params.sort);
    if (params.includeClosed) qs.set('include_closed', 'true');
    return request<{ restaurants: SearchResultRestaurant[] }>(`/api/restaurants?${qs.toString()}`);
  },

  geocodeAddress(q: string, city?: City) {
    const qs = new URLSearchParams({ q });
    if (city) qs.set('city', city);
    return request<{
      results: Array<{
        displayName: string;
        lat: number;
        lng: number;
        city: City | null;
        distanceFromCityCenterKm: number | null;
      }>;
      source: string;
    }>(`/api/geocode?${qs.toString()}`);
  },

  reverseGeocode(lat: number, lng: number) {
    const qs = new URLSearchParams({ lat: String(lat), lng: String(lng) });
    return request<{
      result: {
        displayName: string;
        lat: number;
        lng: number;
        city: City | null;
        distanceFromCityCenterKm: number | null;
      };
      source: string;
    }>(`/api/geocode/reverse?${qs.toString()}`);
  },

  getMenu(restaurantId: string) {
    return request<{ restaurant: SafeRestaurantSummary; dishes: SafeDishSummary[] }>(
      `/api/restaurants/${encodeURIComponent(restaurantId)}/menu`,
    );
  },

  getCart() {
    return request<{ cart: CartView }>('/api/cart');
  },

  addToCart(input: {
    dishId: string;
    quantity: number;
    excludeAllergens?: string[];
    replaceCart?: boolean;
  }) {
    return request<{ cart: CartView }>('/api/cart/items', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  },

  previewOrder() {
    return request<{ preview: OrderPreview }>('/api/orders/preview', { method: 'POST' });
  },

  placeOrder(input: { confirmationId: string; confirmAmountPaise?: number }) {
    return request<{ order: TrackedOrder }>('/api/orders', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  },

  listOrders() {
    return request<{ orders: TrackedOrder[] }>('/api/orders');
  },

  trackOrder(orderId: string) {
    return request<{ order: TrackedOrder }>(`/api/orders/${encodeURIComponent(orderId)}`);
  },

  cancelOrder(orderId: string) {
    return request<{ order: TrackedOrder }>(`/api/orders/${encodeURIComponent(orderId)}/cancel`, {
      method: 'POST',
    });
  },

  chat(input: {
    message: string;
    history?: Array<{ role: 'user' | 'assistant'; text: string }>;
    pendingConfirmationId?: string | null;
    awaitingAmountConfirmation?: boolean;
    sessionAllergens?: string[];
  }) {
    return request<GenieChatResponse>('/api/chat', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  },

  getSuggestions() {
    return request<ContextualSuggestionResponse>('/api/suggestions');
  },

  createGroupOrder(title?: string) {
    return request<{ group: GroupOrderView }>('/api/group-orders', {
      method: 'POST',
      body: JSON.stringify(title ? { title } : {}),
    });
  },

  getGroupOrder(code: string) {
    return request<{ group: GroupOrderView }>(`/api/group-orders/${encodeURIComponent(code)}`);
  },

  getGroupOrderMenu(code: string, query?: string) {
    const qs = new URLSearchParams();
    if (query) qs.set('query', query);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return request<{ group: GroupOrderView; restaurants: SearchResultRestaurant[] }>(
      `/api/group-orders/${encodeURIComponent(code)}/menu${suffix}`,
    );
  },

  addGroupOrderItem(
    code: string,
    input: { guestName: string; dishId: string; quantity: number; guestKey?: string },
  ) {
    return request<{ group: GroupOrderView }>(
      `/api/group-orders/${encodeURIComponent(code)}/items`,
      {
        method: 'POST',
        body: JSON.stringify(input),
      },
    );
  },

  importGroupOrder(code: string) {
    return request<{ cart: CartView }>(`/api/group-orders/${encodeURIComponent(code)}/import`, {
      method: 'POST',
    });
  },
};

export function formatRupees(paise: number): string {
  const rupees = Math.round(paise) / 100;
  return Number.isInteger(rupees) ? `₹${rupees.toLocaleString('en-IN')}` : `₹${rupees.toFixed(2)}`;
}
