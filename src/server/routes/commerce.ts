import { Hono } from 'hono';
import { z } from 'zod';
import type { AuthStore } from '../domain/auth.ts';
import type { TwiggyDomainService } from '../domain/service.ts';
import { handleRouteError, requireAuth, type AppEnvVariables } from './middleware.ts';

const addCartItemSchema = z.object({
  dishId: z.string().min(1),
  quantity: z.number().int().min(0).max(99),
  excludeAllergens: z.array(z.string().trim().min(1)).optional(),
  replaceCart: z.boolean().optional(),
});

const placeOrderSchema = z.object({
  confirmationId: z.string().min(1),
  confirmAmountPaise: z.number().int().positive().optional(),
});

const restaurantQuerySchema = z.object({
  query: z.string().trim().max(120).optional(),
  cuisine: z.string().trim().max(60).optional(),
  veg: z.enum(['true', 'false']).optional(),
  max_price: z.coerce.number().positive().max(100_000).optional(),
  max_price_paise: z.coerce.number().int().positive().max(10_000_000).optional(),
  min_rating: z.coerce.number().min(0).max(5).optional(),
  max_eta_min: z.coerce.number().positive().max(240).optional(),
  spice: z.coerce.number().min(0).max(5).optional(),
  limit: z.coerce.number().int().min(1).max(25).optional(),
  sort: z.enum(['rating', 'distance']).optional(),
  include_closed: z.enum(['true', 'false']).optional(),
});

export function createCommerceRoutes(deps: {
  authStore: AuthStore;
  domain: TwiggyDomainService;
  clock?: () => Date;
  weatherFetch?: typeof fetch;
  orderStreamIntervalMs?: number;
}) {
  const app = new Hono<{ Variables: AppEnvVariables }>();
  const authMiddleware = requireAuth(deps.authStore, deps.clock);

  app.get('/api/suggestions', authMiddleware, async (c) => {
    const { userId } = c.get('auth');
    try {
      const suggestions = await deps.domain.getContextualSuggestions(userId, {
        weatherFetch: deps.weatherFetch,
      });
      return c.json(suggestions);
    } catch (err) {
      return handleRouteError(c, err);
    }
  });

  app.get('/api/restaurants', authMiddleware, async (c) => {
    const { userId } = c.get('auth');
    const raw = c.req.query();
    const cleanedQuery = Object.fromEntries(
      Object.entries(raw).filter(([, v]) => v !== undefined && v !== ''),
    );
    const parsedQuery = restaurantQuerySchema.safeParse(cleanedQuery);
    if (!parsedQuery.success) {
      return c.json(
        {
          error: {
            code: 'VALIDATION_ERROR',
            message: 'Invalid restaurant search filter values',
            details: parsedQuery.error.flatten(),
          },
        },
        400,
      );
    }

    const q = parsedQuery.data;
    const excludeAllergens = raw.exclude_allergens
      ? raw.exclude_allergens.split(',').map((s) => s.trim()).filter(Boolean)
      : undefined;

    const maxPricePaise =
      q.max_price_paise !== undefined
        ? q.max_price_paise
        : q.max_price !== undefined
          ? Math.round(q.max_price * 100)
          : undefined;

    try {
      const results = await deps.domain.searchRestaurants(userId, {
        query: q.query || undefined,
        cuisine: q.cuisine || undefined,
        veg: q.veg === 'true' ? true : undefined,
        maxPricePaise,
        minRating: q.min_rating,
        maxEtaMin: q.max_eta_min,
        spice: q.spice,
        excludeAllergens,
        limit: q.limit,
        sort: q.sort === 'distance' ? 'distance' : 'rating',
        includeClosed: q.include_closed === 'true',
      });
      return c.json({ restaurants: results });
    } catch (err) {
      return handleRouteError(c, err);
    }
  });

  app.get('/api/restaurants/:id/menu', authMiddleware, async (c) => {
    const { userId } = c.get('auth');
    try {
      const menu = await deps.domain.getMenu(userId, c.req.param('id'));
      return c.json(menu);
    } catch (err) {
      return handleRouteError(c, err);
    }
  });

  app.get('/api/cart', authMiddleware, async (c) => {
    const { userId } = c.get('auth');
    try {
      const cart = await deps.domain.viewCart(userId);
      return c.json({ cart });
    } catch (err) {
      return handleRouteError(c, err);
    }
  });

  app.post('/api/cart/items', authMiddleware, async (c) => {
    const { userId } = c.get('auth');
    const body = await c.req.json().catch(() => null);
    const parsed = addCartItemSchema.safeParse(body);
    if (!parsed.success) {
      return c.json(
        { error: { code: 'VALIDATION_ERROR', message: 'Invalid cart item payload', details: parsed.error.flatten() } },
        400,
      );
    }

    try {
      const cart = await deps.domain.addToCart(userId, parsed.data);
      return c.json({ cart });
    } catch (err) {
      return handleRouteError(c, err);
    }
  });

  app.post('/api/orders/preview', authMiddleware, async (c) => {
    const { userId } = c.get('auth');
    try {
      const preview = await deps.domain.previewOrder(userId);
      return c.json({ preview });
    } catch (err) {
      return handleRouteError(c, err);
    }
  });

  app.post('/api/orders', authMiddleware, async (c) => {
    const { userId } = c.get('auth');
    const body = await c.req.json().catch(() => null);
    const parsed = placeOrderSchema.safeParse(body);
    if (!parsed.success) {
      return c.json(
        { error: { code: 'VALIDATION_ERROR', message: 'Invalid order placement payload', details: parsed.error.flatten() } },
        400,
      );
    }

    try {
      const placed = await deps.domain.placeOrder(userId, parsed.data);
      const tracked = await deps.domain.trackOrder(userId, placed.id);
      return c.json({ order: { ...placed, ...tracked } }, 201);
    } catch (err) {
      return handleRouteError(c, err);
    }
  });

  app.get('/api/orders', authMiddleware, async (c) => {
    const { userId } = c.get('auth');
    const orders = await deps.authStore.listUserOrders(userId);
    const tracked = await Promise.all(orders.map((o) => deps.domain.trackOrder(userId, o.id)));
    return c.json({ orders: tracked });
  });

  app.get('/api/orders/:id/stream', authMiddleware, async (c) => {
    const { userId } = c.get('auth');
    const orderId = c.req.param('id');

    let initial;
    try {
      initial = await deps.domain.trackOrder(userId, orderId);
    } catch (err) {
      return handleRouteError(c, err);
    }

    const encoder = new TextEncoder();
    const pollMs = Math.max(250, deps.orderStreamIntervalMs ?? 2000);
    let closed = false;
    let timer: ReturnType<typeof setInterval> | null = null;
    const onceMode = c.req.query('once') === '1';

    const cleanup = () => {
      closed = true;
      if (timer) {
        clearInterval(timer);
        timer = null;
      }
    };

    c.req.raw.signal?.addEventListener('abort', cleanup, { once: true });

    const stream = new ReadableStream({
      start(controller) {
        const sendStatus = (orderPayload: typeof initial) => {
          if (closed) return;
          try {
            controller.enqueue(
              encoder.encode(`event: status\ndata: ${JSON.stringify({ order: orderPayload })}\n\n`),
            );
          } catch {
            cleanup();
          }
        };

        let lastStatus = initial.status;
        let lastTimelineLen = initial.timeline.length;
        sendStatus(initial);

        if (onceMode || initial.status === 'DELIVERED' || initial.status === 'CANCELLED') {
          cleanup();
          try {
            controller.close();
          } catch {
            // Already closed
          }
          return;
        }

        timer = setInterval(async () => {
          if (closed) {
            cleanup();
            return;
          }
          try {
            const current = await deps.domain.trackOrder(userId, orderId);
            if (current.status !== lastStatus || current.timeline.length !== lastTimelineLen) {
              lastStatus = current.status;
              lastTimelineLen = current.timeline.length;
              sendStatus(current);
            } else if (!closed) {
              controller.enqueue(encoder.encode(': keepalive\n\n'));
            }
            if (current.status === 'DELIVERED' || current.status === 'CANCELLED') {
              cleanup();
              controller.close();
            }
          } catch {
            cleanup();
            try {
              controller.close();
            } catch {
              // Ignore
            }
          }
        }, pollMs);
      },
      cancel() {
        cleanup();
      },
    });

    return new Response(stream, {
      status: 200,
      headers: {
        'content-type': 'text/event-stream; charset=utf-8',
        'cache-control': 'no-cache, no-transform',
        'x-accel-buffering': 'no',
      },
    });
  });

  app.get('/api/orders/:id', authMiddleware, async (c) => {
    const { userId } = c.get('auth');
    try {
      const order = await deps.domain.trackOrder(userId, c.req.param('id'));
      return c.json({ order });
    } catch (err) {
      return handleRouteError(c, err);
    }
  });

  app.post('/api/orders/:id/cancel', authMiddleware, async (c) => {
    const { userId } = c.get('auth');
    try {
      const order = await deps.domain.cancelOrder(userId, c.req.param('id'));
      return c.json({ order });
    } catch (err) {
      return handleRouteError(c, err);
    }
  });

  return app;
}
