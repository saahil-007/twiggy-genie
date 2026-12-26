import crypto from 'node:crypto';
import { Hono, type Context } from 'hono';
import { deleteCookie, setCookie } from 'hono/cookie';
import { z } from 'zod';
import { DIETS } from '../db/schema.ts';
import {
  EVAL_USER_TTL_MS,
  EmailConflictError,
  SESSION_TTL_MS,
  generateOpaqueToken,
  hashPassword,
  hashToken,
  verifyPassword,
  type AuthStore,
} from '../domain/auth.ts';
import { CITY_CENTERS } from '../domain/eta.ts';
import {
  SESSION_COOKIE_NAME,
  extractSessionCookieToken,
  getClientIp,
  requireAuth,
  requireSessionAuth,
  type AppEnvVariables,
} from './middleware.ts';
import { SlidingWindowRateLimiter } from './rate-limit.ts';

function isSecureRequest(c: Context): boolean {
  const proto = c.req.header('x-forwarded-proto')?.split(',')[0]?.trim().toLowerCase();
  if (proto === 'https') return true;
  if (proto === 'http') return false;
  return c.req.url.startsWith('https://');
}

function getSessionCookieOptions(c: Context) {
  const secure = isSecureRequest(c);
  if (secure) {
    return {
      httpOnly: true,
      sameSite: 'None' as const,
      secure: true,
      partitioned: true,
      path: '/',
      maxAge: Math.floor(SESSION_TTL_MS / 1000),
    };
  }
  return {
    httpOnly: true,
    sameSite: 'Lax' as const,
    secure: false,
    path: '/',
    maxAge: Math.floor(SESSION_TTL_MS / 1000),
  };
}

function attachSessionCookie(c: Context, rawToken: string): void {
  setCookie(c, SESSION_COOKIE_NAME, rawToken, getSessionCookieOptions(c));
}

const CITY_NAMES = ['Bengaluru', 'Mumbai', 'Delhi', 'Hyderabad', 'Pune', 'Chennai'] as const;
const CitySchema = z.enum(CITY_NAMES);
const DietSchema = z.enum(DIETS);

const signupSchema = z.object({
  email: z.string().email().max(254),
  password: z.string().min(8).max(128),
  name: z.string().trim().min(1).max(80),
  phone: z.string().trim().max(20).optional().default(''),
  addressText: z.string().trim().min(3).max(200),
  city: CitySchema,
  lat: z.number().min(-90).max(90).optional(),
  lng: z.number().min(-180).max(180).optional(),
  diet: DietSchema.default('veg'),
  allergens: z.array(z.string().trim().min(1).max(40)).max(20).default([]),
  budgetPaise: z.number().int().positive().nullable().optional().default(null),
});

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

const profilePatchSchema = z.object({
  name: z.string().trim().min(1).max(80).optional(),
  phone: z.string().trim().max(20).optional(),
  addressText: z.string().trim().min(3).max(200).optional(),
  city: CitySchema.optional(),
  lat: z.number().min(-90).max(90).optional(),
  lng: z.number().min(-180).max(180).optional(),
  diet: DietSchema.optional(),
  allergens: z.array(z.string().trim().min(1).max(40)).max(20).optional(),
  budgetPaise: z.number().int().positive().nullable().optional(),
});

const createTokenSchema = z.object({
  label: z.string().trim().min(1).max(60).default('default'),
});

const evalTokenSchema = z.object({
  diet: DietSchema,
  allergens: z.array(z.string().trim().min(1).max(40)).max(20).default([]),
  city: CitySchema,
  budget: z.number().int().positive().optional(),
});

export function createAuthRoutes(deps: {
  authStore: AuthStore;
  evalRateLimiter?: SlidingWindowRateLimiter;
  authRateLimiter?: SlidingWindowRateLimiter;
  clock?: () => Date;
}) {
  const app = new Hono<{ Variables: AppEnvVariables }>();
  const clock = deps.clock ?? (() => new Date());
  const evalLimiter =
    deps.evalRateLimiter ??
    new SlidingWindowRateLimiter({ windowMs: 60_000, maxRequests: 60 });
  const authLimiter =
    deps.authRateLimiter ??
    new SlidingWindowRateLimiter({ windowMs: 60_000, maxRequests: 40 });
  const accountLoginLimiter = new SlidingWindowRateLimiter({ windowMs: 60_000, maxRequests: 25 });
  const sessionOnly = requireSessionAuth();

  app.post('/api/auth/signup', async (c) => {
    const rl = authLimiter.check(`auth:${getClientIp(c)}`, clock().getTime());
    if (!rl.allowed) {
      c.header('Retry-After', String(rl.retryAfterSec));
      return c.json(
        { error: { code: 'RATE_LIMITED', message: 'Too many signup attempts. Try again shortly.' } },
        429,
      );
    }

    const body = await c.req.json().catch(() => null);
    const parsed = signupSchema.safeParse(body);
    if (!parsed.success) {
      return c.json(
        { error: { code: 'VALIDATION_ERROR', message: 'Invalid signup payload', details: parsed.error.flatten() } },
        400,
      );
    }

    const input = parsed.data;
    const center = CITY_CENTERS[input.city];
    const passwordHash = await hashPassword(input.password);

    try {
      const user = await deps.authStore.createUser({
        email: input.email,
        passwordHash,
        name: input.name,
        phone: input.phone,
        addressText: input.addressText,
        city: input.city,
        lat: input.lat ?? center.lat,
        lng: input.lng ?? center.lng,
        diet: input.diet,
        allergens: input.allergens,
        budgetPaise: input.budgetPaise,
        isEval: false,
      });

      const rawToken = generateOpaqueToken('tgs');
      const now = clock();
      await deps.authStore.createSession(
        user.id,
        hashToken(rawToken),
        new Date(now.getTime() + SESSION_TTL_MS),
      );

      attachSessionCookie(c, rawToken);
      return c.json({ token: rawToken, user }, 201);
    } catch (err) {
      if (err instanceof EmailConflictError) {
        return c.json(
          { error: { code: 'EMAIL_CONFLICT', message: 'An account with this email already exists' } },
          409,
        );
      }
      throw err;
    }
  });

  app.post('/api/auth/login', async (c) => {
    const rl = authLimiter.check(`auth:${getClientIp(c)}`, clock().getTime());
    if (!rl.allowed) {
      c.header('Retry-After', String(rl.retryAfterSec));
      return c.json(
        { error: { code: 'RATE_LIMITED', message: 'Too many login attempts. Try again shortly.' } },
        429,
      );
    }

    const body = await c.req.json().catch(() => null);
    const parsed = loginSchema.safeParse(body);
    if (!parsed.success) {
      return c.json(
        { error: { code: 'VALIDATION_ERROR', message: 'Invalid login payload' } },
        400,
      );
    }

    const emailKey = parsed.data.email.trim().toLowerCase();
    const acctRl = accountLoginLimiter.check(`acct:${emailKey}`, clock().getTime());
    if (!acctRl.allowed) {
      c.header('Retry-After', String(acctRl.retryAfterSec));
      return c.json(
        { error: { code: 'RATE_LIMITED', message: 'Too many login attempts for this account. Try again shortly.' } },
        429,
      );
    }

    const record = await deps.authStore.findUserWithPasswordByEmail(parsed.data.email);
    if (!record || !(await verifyPassword(record.passwordHash, parsed.data.password))) {
      return c.json(
        { error: { code: 'INVALID_CREDENTIALS', message: 'Invalid email or password' } },
        401,
      );
    }

    const rawToken = generateOpaqueToken('tgs');
    const now = clock();
    await deps.authStore.createSession(
      record.user.id,
      hashToken(rawToken),
      new Date(now.getTime() + SESSION_TTL_MS),
    );

    attachSessionCookie(c, rawToken);
    return c.json({ token: rawToken, user: record.user }, 200);
  });

  app.post('/api/auth/logout', requireAuth(deps.authStore, clock), sessionOnly, async (c) => {
    const rawToken = c.get('rawToken');
    await deps.authStore.revokeSessionByTokenHash(hashToken(rawToken), clock());
    const cookieOpts = getSessionCookieOptions(c);
    deleteCookie(c, SESSION_COOKIE_NAME, {
      path: cookieOpts.path,
      secure: cookieOpts.secure,
      sameSite: cookieOpts.sameSite,
      ...(cookieOpts.secure ? { partitioned: true } : {}),
    });
    return c.json({ ok: true });
  });

  app.get('/api/auth/session', async (c) => {
    const cookieToken = extractSessionCookieToken(c.req.header('cookie'));
    const raw = cookieToken;
    if (!raw) {
      return c.json({ authenticated: false, user: null });
    }
    const resolved = await deps.authStore.resolveToken(hashToken(raw), clock());
    if (!resolved) {
      return c.json({ authenticated: false, user: null });
    }
    const user = await deps.authStore.getUserById(resolved.userId);
    if (!user) {
      return c.json({ authenticated: false, user: null });
    }
    return c.json({ authenticated: true, user });
  });

  app.get('/api/sessions', requireAuth(deps.authStore, clock), sessionOnly, async (c) => {
    const { userId, tokenId } = c.get('auth');
    const sessions = await deps.authStore.listActiveSessions(userId, clock());
    return c.json({
      sessions: sessions.map((s) => ({
        ...s,
        isCurrent: s.id === tokenId,
      })),
    });
  });

  app.delete('/api/sessions/:id', requireAuth(deps.authStore, clock), sessionOnly, async (c) => {
    const { userId, tokenId } = c.get('auth');
    const sessionId = c.req.param('id');
    const revoked = await deps.authStore.revokeSessionById(userId, sessionId, clock());
    if (!revoked) {
      return c.json({ error: { code: 'NOT_FOUND', message: 'Session not found' } }, 404);
    }
    const revokedCurrent = sessionId === tokenId;
    if (revokedCurrent) {
      const cookieOpts = getSessionCookieOptions(c);
      deleteCookie(c, SESSION_COOKIE_NAME, {
        path: cookieOpts.path,
        secure: cookieOpts.secure,
        sameSite: cookieOpts.sameSite,
        ...(cookieOpts.secure ? { partitioned: true } : {}),
      });
    }
    return c.json({ ok: true, revokedCurrent });
  });

  app.get('/api/profile', requireAuth(deps.authStore, clock), async (c) => {
    const { userId } = c.get('auth');
    const user = await deps.authStore.getUserById(userId);
    if (!user) {
      return c.json({ error: { code: 'NOT_FOUND', message: 'User not found' } }, 404);
    }
    return c.json({ user });
  });

  app.patch('/api/profile', requireAuth(deps.authStore, clock), sessionOnly, async (c) => {
    const { userId } = c.get('auth');
    const body = await c.req.json().catch(() => null);
    const parsed = profilePatchSchema.safeParse(body);
    if (!parsed.success) {
      return c.json(
        { error: { code: 'VALIDATION_ERROR', message: 'Invalid profile update', details: parsed.error.flatten() } },
        400,
      );
    }

    const patch = { ...parsed.data };
    if (patch.city && (patch.lat === undefined || patch.lng === undefined)) {
      const center = CITY_CENTERS[patch.city];
      patch.lat = patch.lat ?? center.lat;
      patch.lng = patch.lng ?? center.lng;
    }

    const updated = await deps.authStore.updateProfile(userId, patch);
    if (!updated) {
      return c.json({ error: { code: 'NOT_FOUND', message: 'User not found' } }, 404);
    }
    return c.json({ user: updated });
  });

  app.get('/api/tokens', requireAuth(deps.authStore, clock), sessionOnly, async (c) => {
    const { userId } = c.get('auth');
    const tokens = await deps.authStore.listMcpTokens(userId);
    return c.json({ tokens });
  });

  app.post('/api/tokens', requireAuth(deps.authStore, clock), sessionOnly, async (c) => {
    const { userId } = c.get('auth');
    const body = await c.req.json().catch(() => ({}));
    const parsed = createTokenSchema.safeParse(body);
    if (!parsed.success) {
      return c.json(
        { error: { code: 'VALIDATION_ERROR', message: 'Invalid token request' } },
        400,
      );
    }

    const rawToken = generateOpaqueToken('tg_mcp');
    const summary = await deps.authStore.createMcpToken(
      userId,
      parsed.data.label,
      hashToken(rawToken),
      rawToken.slice(0, 14),
    );
    return c.json({ ...summary, token: rawToken }, 201);
  });

  app.delete('/api/tokens/:id', requireAuth(deps.authStore, clock), sessionOnly, async (c) => {
    const { userId } = c.get('auth');
    const tokenId = c.req.param('id');
    const revoked = await deps.authStore.revokeMcpToken(userId, tokenId, clock());
    if (!revoked) {
      return c.json({ error: { code: 'NOT_FOUND', message: 'Token not found' } }, 404);
    }
    return c.json({ ok: true });
  });

  app.post('/api/eval/token', async (c) => {
    const rl = evalLimiter.check(`eval:${getClientIp(c)}`, clock().getTime());
    if (!rl.allowed) {
      c.header('Retry-After', String(rl.retryAfterSec));
      return c.json(
        { error: { code: 'RATE_LIMITED', message: 'Too many eval token requests', retryAfterSec: rl.retryAfterSec } },
        429,
      );
    }

    const body = await c.req.json().catch(() => null);
    const parsed = evalTokenSchema.safeParse(body);
    if (!parsed.success) {
      return c.json(
        { error: { code: 'VALIDATION_ERROR', message: 'Invalid eval token payload', details: parsed.error.flatten() } },
        400,
      );
    }

    const now = clock();
    await deps.authStore.purgeExpiredEvalUsers(new Date(now.getTime() - EVAL_USER_TTL_MS));

    const { diet, allergens, city, budget } = parsed.data;
    const center = CITY_CENTERS[city];
    const evalId = crypto.randomUUID();
    const passwordHash = await hashPassword(crypto.randomBytes(24).toString('hex'));

    const user = await deps.authStore.createUser({
      email: `eval-${evalId}@eval.twiggy.local`,
      passwordHash,
      name: `Eval ${city}`,
      phone: '',
      addressText: center.label,
      city,
      lat: center.lat,
      lng: center.lng,
      diet,
      allergens,
      budgetPaise: budget !== undefined ? budget * 100 : null,
      isEval: true,
      createdAt: now,
    });

    const rawToken = generateOpaqueToken('tg_eval');
    await deps.authStore.createMcpToken(
      user.id,
      `eval-${city}`,
      hashToken(rawToken),
      rawToken.slice(0, 14),
    );

    return c.json({ token: rawToken }, 201);
  });

  return app;
}
