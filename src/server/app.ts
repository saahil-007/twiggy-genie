import fs from 'node:fs';
import path from 'node:path';
import { Hono } from 'hono';
import { checkDbHealth, getSql, type DbHealth } from './db/index.ts';
import { PostgresAuthStore, type AuthStore } from './domain/auth.ts';
import { PostgresDomainStore } from './domain/pg-store.ts';
import type { DomainStore } from './domain/store.ts';
import { TwiggyDomainService } from './domain/service.ts';
import type { ModelCandidate } from './agent/providers.ts';
import { GenieService } from './agent/service.ts';
import { createChatRoutes } from './routes/chat.ts';
import { createAuthRoutes } from './routes/auth.ts';
import { createCommerceRoutes } from './routes/commerce.ts';
import { createGeocodeRoutes } from './routes/geocode.ts';
import { createGroupRoutes } from './routes/group.ts';
import type { SlidingWindowRateLimiter } from './routes/rate-limit.ts';
import { createMcpRoutes } from './mcp/server.ts';

export interface AppDeps {
  checkDb?: () => Promise<DbHealth>;
  getSeedCounts?: () => Promise<{ restaurants: number; dishes: number } | null>;
  dataDir?: string;
  authStore?: AuthStore;
  domainStore?: DomainStore;
  clock?: () => Date;
  simSpeed?: number;
  evalRateLimiter?: SlidingWindowRateLimiter;
  authRateLimiter?: SlidingWindowRateLimiter;
  geocodeRateLimiter?: SlidingWindowRateLimiter;
  groupRateLimiter?: SlidingWindowRateLimiter;
  geocodeFetch?: typeof fetch;
  weatherFetch?: typeof fetch;
  orderStreamIntervalMs?: number;
  genieModels?: ModelCandidate[];
  mcpUrl?: string;
}

export function createApp(deps: AppDeps = {}) {
  const app = new Hono();
  const checkDb = deps.checkDb ?? (() => checkDbHealth());
  const dataDir = deps.dataDir ?? process.env.DATA_DIR ?? 'data/twiggy_genie_v1';
  const sql = getSql();

  app.use('*', async (c, next) => {
    await next();
    c.header('X-Content-Type-Options', 'nosniff');
    c.header('Referrer-Policy', 'strict-origin-when-cross-origin');
    c.header('Permissions-Policy', 'camera=(), microphone=(self), geolocation=(self)');
  });

  app.onError((err, c) => {
    console.error('Unhandled server error:', err instanceof Error ? err.message : err);
    return c.json(
      {
        error: {
          code: 'INTERNAL_ERROR',
          message: 'Unexpected server error. Please try again.',
        },
      },
      500,
    );
  });

  app.all('/.well-known/*', (c) =>
    c.json(
      {
        error: {
          code: 'NOT_FOUND',
          message:
            'OAuth discovery is not used; authenticate directly with Authorization: Bearer <token> on /mcp.',
        },
      },
      404,
    ),
  );

  const getSeedCounts =
    deps.getSeedCounts ??
    (async () => {
      if (!sql) return null;
      try {
        const [{ count: r }] = await sql<[{ count: string }]>`SELECT COUNT(*)::text AS count FROM restaurants`;
        const [{ count: d }] = await sql<[{ count: string }]>`SELECT COUNT(*)::text AS count FROM dishes`;
        return { restaurants: Number(r), dishes: Number(d) };
      } catch {
        return null;
      }
    });

  app.get('/api/health', async (c) => {
    const db = await checkDb();
    const datasetPresent =
      fs.existsSync(path.resolve(dataDir, 'restaurants.json')) &&
      fs.existsSync(path.resolve(dataDir, 'dishes.json')) &&
      fs.existsSync(path.resolve(dataDir, 'intents.json'));

    if (db.status === 'error') {
      return c.json(
        {
          ok: false,
          service: 'twiggy-genie',
          db: db.status,
          error: db.message,
          datasetPresent,
        },
        503,
      );
    }

    const seeded = db.status === 'connected' ? await getSeedCounts() : null;

    return c.json({
      ok: true,
      service: 'twiggy-genie',
      db: db.status,
      datasetPresent,
      ...(seeded ? { seeded } : {}),
    });
  });

  app.route(
    '/',
    createGeocodeRoutes({
      fetchImpl: deps.geocodeFetch,
      rateLimiter: deps.geocodeRateLimiter,
    }),
  );

  const authStore = deps.authStore ?? (sql ? new PostgresAuthStore(sql) : null);
  const domainStore = deps.domainStore ?? (sql ? new PostgresDomainStore(sql) : null);

  if (authStore && domainStore) {
    const domain = new TwiggyDomainService(domainStore, {
      clock: deps.clock,
      simSpeed: deps.simSpeed,
    });
    const genie = new GenieService({
      domain,
      mcpUrl: deps.mcpUrl,
      mcpFetch: deps.genieModels
        ? async (input, init) => app.request(input instanceof Request ? input : new Request(input, init))
        : undefined,
      models: deps.genieModels,
    });
    app.route(
      '/',
      createAuthRoutes({
        authStore,
        evalRateLimiter: deps.evalRateLimiter,
        authRateLimiter: deps.authRateLimiter,
        clock: deps.clock,
      }),
    );
    app.route(
      '/',
      createCommerceRoutes({
        authStore,
        domain,
        clock: deps.clock,
        weatherFetch: deps.weatherFetch,
        orderStreamIntervalMs: deps.orderStreamIntervalMs,
      }),
    );
    app.route(
      '/',
      createGroupRoutes({
        authStore,
        domain,
        clock: deps.clock,
        rateLimiter: deps.groupRateLimiter,
      }),
    );
    app.route(
      '/',
      createMcpRoutes({
        authStore,
        domain,
        clock: deps.clock,
      }),
    );
    app.route(
      '/',
      createChatRoutes({
        authStore,
        genie,
        clock: deps.clock,
      }),
    );
  }

  return app;
}
