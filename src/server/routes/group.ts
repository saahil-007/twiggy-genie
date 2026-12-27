import { Hono } from 'hono';
import { z } from 'zod';
import type { AuthStore } from '../domain/auth.ts';
import type { TwiggyDomainService } from '../domain/service.ts';
import {
  getClientIp,
  handleRouteError,
  requireAuth,
  requireSessionAuth,
  resolveOptionalAuth,
  type AppEnvVariables,
} from './middleware.ts';
import { SlidingWindowRateLimiter } from './rate-limit.ts';

const createGroupSchema = z.object({
  title: z.string().trim().min(1).max(60).optional(),
});

const addGroupItemSchema = z.object({
  guestName: z.string().trim().min(1).max(40),
  dishId: z.string().min(1),
  quantity: z.number().int().min(0).max(50),
  guestKey: z.string().trim().min(8).max(128).optional(),
});

export function createGroupRoutes(deps: {
  authStore: AuthStore;
  domain: TwiggyDomainService;
  clock?: () => Date;
  rateLimiter?: SlidingWindowRateLimiter;
}) {
  const app = new Hono<{ Variables: AppEnvVariables }>();
  const authMiddleware = requireAuth(deps.authStore, deps.clock);
  const sessionOnly = requireSessionAuth();
  const clock = deps.clock ?? (() => new Date());
  const limiter =
    deps.rateLimiter ??
    new SlidingWindowRateLimiter({ windowMs: 60_000, maxRequests: 60 });

  app.post('/api/group-orders', authMiddleware, sessionOnly, async (c) => {
    const { userId } = c.get('auth');
    const body = await c.req.json().catch(() => ({}));
    const parsed = createGroupSchema.safeParse(body);
    if (!parsed.success) {
      return c.json(
        { error: { code: 'VALIDATION_ERROR', message: 'Invalid group order request' } },
        400,
      );
    }
    try {
      const group = await deps.domain.createGroupOrder(userId, parsed.data);
      return c.json({ group }, 201);
    } catch (err) {
      return handleRouteError(c, err);
    }
  });

  app.get('/api/group-orders/:code', async (c) => {
    const rl = limiter.check(`grp_get:${getClientIp(c)}`, clock().getTime());
    if (!rl.allowed) {
      c.header('Retry-After', String(rl.retryAfterSec));
      return c.json({ error: { code: 'RATE_LIMITED', message: 'Too many requests' } }, 429);
    }
    try {
      const group = await deps.domain.getGroupOrderView(c.req.param('code'));
      return c.json({ group });
    } catch (err) {
      return handleRouteError(c, err);
    }
  });

  app.get('/api/group-orders/:code/menu', async (c) => {
    const rl = limiter.check(`grp_menu:${getClientIp(c)}`, clock().getTime());
    if (!rl.allowed) {
      c.header('Retry-After', String(rl.retryAfterSec));
      return c.json({ error: { code: 'RATE_LIMITED', message: 'Too many requests' } }, 429);
    }
    const q = c.req.query();
    try {
      const result = await deps.domain.getGroupOrderMenu(c.req.param('code'), {
        query: q.query || undefined,
        restaurantId: q.restaurant_id || undefined,
      });
      return c.json(result);
    } catch (err) {
      return handleRouteError(c, err);
    }
  });

  app.post('/api/group-orders/:code/items', async (c) => {
    const rl = limiter.check(`grp_add:${getClientIp(c)}`, clock().getTime());
    if (!rl.allowed) {
      c.header('Retry-After', String(rl.retryAfterSec));
      return c.json({ error: { code: 'RATE_LIMITED', message: 'Too many group additions. Slow down.' } }, 429);
    }
    const body = await c.req.json().catch(() => null);
    const parsed = addGroupItemSchema.safeParse(body);
    if (!parsed.success) {
      return c.json(
        { error: { code: 'VALIDATION_ERROR', message: 'Invalid item payload', details: parsed.error.flatten() } },
        400,
      );
    }
    const actor = await resolveOptionalAuth(c, deps.authStore, clock);
    try {
      const group = await deps.domain.addGroupOrderItem(c.req.param('code'), {
        ...parsed.data,
        actorUserId: actor?.userId ?? null,
      });
      return c.json({ group });
    } catch (err) {
      return handleRouteError(c, err);
    }
  });

  app.post('/api/group-orders/:code/import', authMiddleware, sessionOnly, async (c) => {
    const { userId } = c.get('auth');
    try {
      const cart = await deps.domain.importGroupOrderToCart(userId, c.req.param('code'));
      return c.json({ cart });
    } catch (err) {
      return handleRouteError(c, err);
    }
  });

  return app;
}
