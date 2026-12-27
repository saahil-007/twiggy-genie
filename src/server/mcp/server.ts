import { McpServer, createMcpHandler } from '@modelcontextprotocol/server';
import { Hono } from 'hono';
import * as z from 'zod';
import { hashToken, type AuthStore } from '../domain/auth.ts';
import type { TwiggyDomainService } from '../domain/service.ts';
import { DomainError } from '../domain/types.ts';
import { extractBearerToken } from '../routes/middleware.ts';

function okResult(payload: unknown) {
  return {
    content: [{ type: 'text' as const, text: JSON.stringify(payload) }],
    structuredContent: payload as Record<string, unknown>,
  };
}

function errorResult(err: unknown) {
  if (err instanceof DomainError) {
    const payload = {
      error: {
        code: err.code,
        message: err.message,
        next_step: err.nextStep,
        ...(err.details ? { details: err.details } : {}),
      },
    };
    return {
      isError: true as const,
      content: [{ type: 'text' as const, text: JSON.stringify(payload) }],
      structuredContent: payload,
    };
  }
  const msg = err instanceof Error ? err.message : 'Unexpected server error';
  const payload = {
    error: {
      code: 'INTERNAL_ERROR',
      message: msg,
      next_step: 'Retry the request.',
    },
  };
  return {
    isError: true as const,
    content: [{ type: 'text' as const, text: JSON.stringify(payload) }],
    structuredContent: payload,
  };
}

function paiseToRupees(paise: number): number {
  return Math.round(paise) / 100;
}

const DishSummaryOutputSchema = z.object({
  id: z.string(),
  name: z.string(),
  veg_type: z.enum(['veg', 'egg', 'nonveg']),
  jain_friendly: z.boolean(),
  spice_level: z.number(),
  allergens: z.array(z.string()),
  price_rupees: z.number(),
  price_paise: z.number(),
  prep_minutes: z.number(),
  eta_minutes: z.number().optional(),
  rating: z.number(),
  allowed: z.boolean(),
  blocked_reason: z.string().nullable(),
});

const RestaurantSummaryOutputSchema = z.object({
  id: z.string(),
  name: z.string(),
  city: z.string(),
  cuisine: z.string(),
  rating: z.number(),
  open_hours: z.string(),
  open_now: z.boolean(),
  price_band: z.number(),
  eta_minutes: z.number(),
  distance_km: z.number().optional(),
});

const ConstraintsOutputSchema = z.object({
  diet: z.enum(['veg', 'jain', 'eggetarian', 'nonveg']),
  allergens: z.array(z.string()),
  maxPricePaise: z.number().optional(),
  maxEtaMin: z.number().optional(),
});

const CartLineOutputSchema = z.object({
  dish_id: z.string(),
  name: z.string(),
  quantity: z.number(),
  unit_price_rupees: z.number(),
  line_total_rupees: z.number(),
  veg_type: z.enum(['veg', 'egg', 'nonveg']),
  jain_friendly: z.boolean(),
  allergens: z.array(z.string()),
});

const CartOutputSchema = z.object({
  restaurant_id: z.string().nullable(),
  restaurant_name: z.string().nullable(),
  lines: z.array(CartLineOutputSchema),
  total_rupees: z.number(),
  total_paise: z.number(),
  constraints: ConstraintsOutputSchema,
  profile_budget_rupees: z.number().nullable(),
  exceeds_profile_budget: z.boolean(),
  budget_warning: z.string().nullable(),
});

const TimelineEventOutputSchema = z.object({
  status: z.enum(['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED', 'CANCELLED']),
  occurred_at: z.string(),
});

export function createTwiggyMcpServer(userId: string, domain: TwiggyDomainService): McpServer {
  const server = new McpServer({
    name: 'twiggy-genie',
    version: '1.0.0',
  });

  server.registerTool(
    'search_restaurants',
    {
      title: 'Search Restaurants',
      description:
        'Search open restaurants and safe dishes in the user city matching dietary, allergen, price, spice, and ETA filters.',
      inputSchema: z.object({
        query: z.string().optional().describe('Optional dish, restaurant, or cuisine keyword'),
        cuisine: z.string().optional().describe('Exact cuisine filter'),
        veg: z.boolean().optional().describe('Filter to vegetarian dishes only'),
        max_price: z.number().positive().optional().describe('Maximum dish price in rupees'),
        min_rating: z.number().min(0).max(5).optional().describe('Minimum restaurant rating'),
        max_eta_min: z.number().int().positive().optional().describe('Maximum delivery ETA in minutes'),
        spice: z.number().int().min(0).max(5).optional().describe('Minimum spice level (0 to 5)'),
        exclude_allergens: z.array(z.string()).optional().describe('Additional allergens to exclude'),
        limit: z.number().int().min(1).max(25).optional().describe('Max restaurants to return'),
        sort: z.enum(['rating', 'distance']).optional().describe('Sort kitchens by rating or distance'),
      }),
      outputSchema: z.object({
        restaurants: z.array(
          RestaurantSummaryOutputSchema.extend({
            dishes: z.array(DishSummaryOutputSchema),
          }),
        ),
      }),
      annotations: {
        title: 'Search Restaurants',
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async (args) => {
      try {
        const results = await domain.searchRestaurants(userId, {
          query: args.query,
          cuisine: args.cuisine,
          veg: args.veg,
          maxPricePaise: args.max_price !== undefined ? Math.round(args.max_price * 100) : undefined,
          minRating: args.min_rating,
          maxEtaMin: args.max_eta_min,
          spice: args.spice,
          excludeAllergens: args.exclude_allergens,
          limit: args.limit,
          sort: args.sort,
        });

        return okResult({
          restaurants: results.map((entry) => ({
            id: entry.restaurant.id,
            name: entry.restaurant.name,
            city: entry.restaurant.city,
            cuisine: entry.restaurant.cuisine,
            rating: entry.restaurant.rating,
            open_hours: entry.restaurant.openHours,
            open_now: entry.restaurant.openNow,
            price_band: entry.restaurant.priceBand,
            eta_minutes: entry.restaurant.etaMinutes,
            ...(entry.restaurant.distanceKm !== undefined ? { distance_km: entry.restaurant.distanceKm } : {}),
            dishes: entry.dishes.map((d) => ({
              id: d.id,
              name: d.name,
              veg_type: d.vegType,
              jain_friendly: d.jainFriendly,
              spice_level: d.spiceLevel,
              allergens: d.allergens,
              price_rupees: paiseToRupees(d.pricePaise),
              price_paise: d.pricePaise,
              prep_minutes: d.prepMinutes,
              ...(d.etaMinutes !== undefined ? { eta_minutes: d.etaMinutes } : {}),
              rating: d.rating,
              allowed: d.allowed,
              blocked_reason: d.blockedReason,
            })),
          })),
        });
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.registerTool(
    'get_menu',
    {
      title: 'Get Restaurant Menu',
      description: 'Fetch a restaurant menu with per-dish dietary and allergen safety verdicts.',
      inputSchema: z.object({
        restaurant_id: z.string().min(1).describe('Restaurant ID (e.g. R001)'),
      }),
      outputSchema: z.object({
        restaurant: RestaurantSummaryOutputSchema,
        dishes: z.array(DishSummaryOutputSchema),
      }),
      annotations: {
        title: 'Get Restaurant Menu',
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async ({ restaurant_id }) => {
      try {
        const menu = await domain.getMenu(userId, restaurant_id);
        return okResult({
          restaurant: {
            id: menu.restaurant.id,
            name: menu.restaurant.name,
            city: menu.restaurant.city,
            cuisine: menu.restaurant.cuisine,
            rating: menu.restaurant.rating,
            open_hours: menu.restaurant.openHours,
            open_now: menu.restaurant.openNow,
            price_band: menu.restaurant.priceBand,
            eta_minutes: menu.restaurant.etaMinutes,
            ...(menu.restaurant.distanceKm !== undefined ? { distance_km: menu.restaurant.distanceKm } : {}),
          },
          dishes: menu.dishes.map((d) => ({
            id: d.id,
            name: d.name,
            veg_type: d.vegType,
            jain_friendly: d.jainFriendly,
            spice_level: d.spiceLevel,
            allergens: d.allergens,
            price_rupees: paiseToRupees(d.pricePaise),
            price_paise: d.pricePaise,
            prep_minutes: d.prepMinutes,
            ...(d.etaMinutes !== undefined ? { eta_minutes: d.etaMinutes } : {}),
            rating: d.rating,
            allowed: d.allowed,
            blocked_reason: d.blockedReason,
          })),
        });
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.registerTool(
    'add_to_cart',
    {
      title: 'Add To Cart',
      description:
        'Set dish quantity in cart (0 removes the line). Rejects unsafe dishes, closed restaurants, cross-city kitchens, and cross-restaurant conflicts unless replace_cart is true.',
      inputSchema: z.object({
        dish_id: z.string().min(1).describe('Dish ID (e.g. D0001)'),
        quantity: z.number().int().min(0).max(99).describe('Desired quantity (0 removes item)'),
        exclude_allergens: z.array(z.string()).optional().describe('Session allergen exclusions'),
        replace_cart: z.boolean().optional().describe('Replace items from another restaurant'),
      }),
      outputSchema: CartOutputSchema,
      annotations: {
        title: 'Add To Cart',
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async (args) => {
      try {
        const cart = await domain.addToCart(userId, {
          dishId: args.dish_id,
          quantity: args.quantity,
          excludeAllergens: args.exclude_allergens,
          replaceCart: args.replace_cart,
        });
        return okResult(formatCartOutput(cart));
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.registerTool(
    'view_cart',
    {
      title: 'View Cart',
      description: 'Inspect current cart items, total, and active dietary/allergen constraints.',
      inputSchema: z.object({}),
      outputSchema: CartOutputSchema,
      annotations: {
        title: 'View Cart',
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async () => {
      try {
        const cart = await domain.viewCart(userId);
        return okResult(formatCartOutput(cart));
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.registerTool(
    'preview_order',
    {
      title: 'Preview Order',
      description:
        'Validate cart guardrails and generate a 5-minute single-use confirmation_id with server-computed total and ETA.',
      inputSchema: z.object({}),
      outputSchema: z.object({
        confirmation_id: z.string(),
        expires_at: z.string(),
        restaurant_id: z.string(),
        restaurant_name: z.string(),
        lines: z.array(
          z.object({
            dish_id: z.string(),
            name: z.string(),
            quantity: z.number(),
            unit_price_rupees: z.number(),
            line_total_rupees: z.number(),
          }),
        ),
        total_rupees: z.number(),
        total_paise: z.number(),
        eta_minutes: z.number(),
        address: z.string(),
        constraints: z.object({
          diet: z.enum(['veg', 'jain', 'eggetarian', 'nonveg']),
          allergens: z.array(z.string()),
        }),
        requires_amount_confirmation: z.boolean(),
        profile_budget_rupees: z.number().nullable(),
        exceeds_profile_budget: z.boolean(),
        budget_warning: z.string().nullable(),
      }),
      annotations: {
        title: 'Preview Order',
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    async () => {
      try {
        const preview = await domain.previewOrder(userId);
        return okResult({
          confirmation_id: preview.confirmationId,
          expires_at: preview.expiresAt,
          restaurant_id: preview.restaurantId,
          restaurant_name: preview.restaurantName,
          lines: preview.lines.map((l) => ({
            dish_id: l.dishId,
            name: l.name,
            quantity: l.quantity,
            unit_price_rupees: paiseToRupees(l.unitPricePaise),
            line_total_rupees: paiseToRupees(l.lineTotalPaise),
          })),
          total_rupees: paiseToRupees(preview.totalPaise),
          total_paise: preview.totalPaise,
          eta_minutes: preview.etaMinutes,
          address: preview.addressText,
          constraints: preview.constraints,
          requires_amount_confirmation: preview.requiresAmountConfirmation,
          profile_budget_rupees:
            typeof preview.profileBudgetPaise === 'number'
              ? paiseToRupees(preview.profileBudgetPaise)
              : null,
          exceeds_profile_budget: Boolean(preview.exceedsProfileBudget),
          budget_warning: preview.budgetWarning ?? null,
        });
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.registerTool(
    'place_order',
    {
      title: 'Place Order',
      description:
        'Atomically place an order using a valid confirmation_id. Orders above ₹2,000 require confirm_amount matching the exact total in rupees.',
      inputSchema: z.object({
        confirmation_id: z.string().min(1).describe('Confirmation ID from preview_order'),
        confirm_amount: z
          .number()
          .positive()
          .optional()
          .describe('Exact order total in rupees (required when total exceeds ₹2,000)'),
      }),
      outputSchema: z.object({
        order_id: z.string(),
        restaurant_id: z.string(),
        status: z.enum(['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED', 'CANCELLED']),
        total_rupees: z.number(),
        total_paise: z.number(),
        eta_minutes: z.number(),
        address: z.string(),
      }),
      annotations: {
        title: 'Place Order',
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async (args) => {
      try {
        const order = await domain.placeOrder(userId, {
          confirmationId: args.confirmation_id,
          confirmAmountPaise:
            args.confirm_amount !== undefined ? Math.round(args.confirm_amount * 100) : undefined,
        });
        return okResult({
          order_id: order.id,
          restaurant_id: order.restaurantId,
          status: order.status,
          total_rupees: paiseToRupees(order.totalPaise),
          total_paise: order.totalPaise,
          eta_minutes: order.etaMinutes,
          address: order.addressText,
        });
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.registerTool(
    'track_order',
    {
      title: 'Track Order',
      description: 'Get live simulated delivery status, timeline events, and ETA for an order.',
      inputSchema: z.object({
        order_id: z.string().min(1).describe('Order ID returned by place_order'),
      }),
      outputSchema: z.object({
        order_id: z.string(),
        restaurant_id: z.string(),
        status: z.enum(['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED', 'CANCELLED']),
        eta_minutes: z.number(),
        total_rupees: z.number(),
        total_paise: z.number(),
        address: z.string(),
        timeline: z.array(TimelineEventOutputSchema),
      }),
      annotations: {
        title: 'Track Order',
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async ({ order_id }) => {
      try {
        const tracked = await domain.trackOrder(userId, order_id);
        return okResult({
          order_id: tracked.orderId,
          restaurant_id: tracked.restaurantId,
          status: tracked.status,
          eta_minutes: tracked.etaMinutes,
          total_rupees: paiseToRupees(tracked.totalPaise),
          total_paise: tracked.totalPaise,
          address: tracked.addressText,
          timeline: tracked.timeline.map((e) => ({
            status: e.status,
            occurred_at: e.occurredAt,
          })),
        });
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.registerTool(
    'cancel_order',
    {
      title: 'Cancel Order',
      description: 'Cancel an order if it is still PLACED or ACCEPTED.',
      inputSchema: z.object({
        order_id: z.string().min(1).describe('Order ID to cancel'),
      }),
      outputSchema: z.object({
        order_id: z.string(),
        status: z.enum(['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED', 'CANCELLED']),
        timeline: z.array(TimelineEventOutputSchema),
      }),
      annotations: {
        title: 'Cancel Order',
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async ({ order_id }) => {
      try {
        const tracked = await domain.cancelOrder(userId, order_id);
        return okResult({
          order_id: tracked.orderId,
          status: tracked.status,
          timeline: tracked.timeline.map((e) => ({
            status: e.status,
            occurred_at: e.occurredAt,
          })),
        });
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  return server;
}

function formatCartOutput(cart: Awaited<ReturnType<TwiggyDomainService['viewCart']>>) {
  return {
    restaurant_id: cart.restaurantId,
    restaurant_name: cart.restaurantName,
    lines: cart.lines.map((l) => ({
      dish_id: l.dishId,
      name: l.name,
      quantity: l.quantity,
      unit_price_rupees: paiseToRupees(l.unitPricePaise),
      line_total_rupees: paiseToRupees(l.lineTotalPaise),
      veg_type: l.vegType,
      jain_friendly: l.jainFriendly,
      allergens: l.allergens,
    })),
    total_rupees: paiseToRupees(cart.totalPaise),
    total_paise: cart.totalPaise,
    constraints: cart.constraints,
    profile_budget_rupees:
      typeof cart.profileBudgetPaise === 'number'
        ? paiseToRupees(cart.profileBudgetPaise)
        : null,
    exceeds_profile_budget: Boolean(cart.exceedsProfileBudget),
    budget_warning: cart.budgetWarning ?? null,
  };
}

export function createMcpRoutes(deps: {
  authStore: AuthStore;
  domain: TwiggyDomainService;
  clock?: () => Date;
}) {
  const app = new Hono();
  const clock = deps.clock ?? (() => new Date());

  // Serves 2026-07-28 modern requests AND 2025-era legacy stateless requests from one factory
  const handler = createMcpHandler(
    (ctx) => {
      const userId = ctx.authInfo?.clientId;
      if (!userId) {
        throw new Error('Authenticated user context required');
      }
      return createTwiggyMcpServer(userId, deps.domain);
    },
    { legacy: 'stateless' },
  );

  app.all('/mcp', async (c) => {
    const raw = extractBearerToken(c.req.header('authorization'));
    if (!raw) {
      c.header('WWW-Authenticate', 'Bearer realm="twiggy-mcp"');
      return c.json(
        { error: { code: 'UNAUTHORIZED', message: 'Missing Bearer token for /mcp' } },
        401,
      );
    }

    const resolved = await deps.authStore.resolveToken(hashToken(raw), clock());
    if (!resolved) {
      c.header('WWW-Authenticate', 'Bearer realm="twiggy-mcp"');
      return c.json(
        { error: { code: 'UNAUTHORIZED', message: 'Invalid, expired, or revoked MCP token' } },
        401,
      );
    }

    return handler.fetch(c.req.raw, {
      authInfo: {
        token: raw,
        clientId: resolved.userId,
        scopes: ['mcp'],
      },
    });
  });

  return app;
}
