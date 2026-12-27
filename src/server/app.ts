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

  const WALKTHROUGH_ASSETS: Record<string, string> = {
    'twiggy-genie-walkthrough.mp4': 'video/mp4',
    'walkthrough-preview.webp': 'image/webp',
    'walkthrough-poster.png': 'image/png',
  };

  app.get('/docs/assets/:filename', (c) => {
    const filename = c.req.param('filename');
    const mime = WALKTHROUGH_ASSETS[filename];
    if (!mime) return c.notFound();
    const filePath = path.resolve('docs/assets', filename);
    if (!fs.existsSync(filePath)) return c.notFound();

    const stat = fs.statSync(filePath);
    const total = stat.size;
    const rangeHeader = c.req.header('range');
    const baseHeaders: Record<string, string> = {
      'Content-Type': mime,
      'Accept-Ranges': 'bytes',
      'Cache-Control': 'public, max-age=3600',
    };

    if (rangeHeader) {
      const m = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim());
      if (!m) {
        return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${total}` } });
      }
      const start = m[1] ? Number(m[1]) : 0;
      const end = m[2] ? Math.min(Number(m[2]), total - 1) : total - 1;
      if (Number.isNaN(start) || Number.isNaN(end) || start > end || start >= total) {
        return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${total}` } });
      }
      const chunkSize = end - start + 1;
      const nodeStream = fs.createReadStream(filePath, { start, end });
      const webStream = new ReadableStream({
        start(controller) {
          nodeStream.on('data', (chunk) => controller.enqueue(chunk));
          nodeStream.on('end', () => controller.close());
          nodeStream.on('error', (err) => controller.error(err));
        },
        cancel() {
          nodeStream.destroy();
        },
      });
      return new Response(webStream, {
        status: 206,
        headers: {
          ...baseHeaders,
          'Content-Range': `bytes ${start}-${end}/${total}`,
          'Content-Length': String(chunkSize),
        },
      });
    }

    const nodeStream = fs.createReadStream(filePath);
    const webStream = new ReadableStream({
      start(controller) {
        nodeStream.on('data', (chunk) => controller.enqueue(chunk));
        nodeStream.on('end', () => controller.close());
        nodeStream.on('error', (err) => controller.error(err));
      },
      cancel() {
        nodeStream.destroy();
      },
    });
    return new Response(webStream, {
      status: 200,
      headers: {
        ...baseHeaders,
        'Content-Length': String(total),
      },
    });
  });

  app.get('/demo', (c) =>
    c.html(`<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>Twiggy Genie · Product &amp; Architecture Walkthrough</title>
  <style>
    body{margin:0;background:#ecece6;color:#161614;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;}
    main{max-width:1080px;margin:0 auto;padding:28px 20px;}
    header{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:12px;border-bottom:2px solid #161614;padding-bottom:14px;margin-bottom:20px;}
    h1{font-family:Georgia,serif;font-size:26px;margin:0;}
    nav{display:flex;gap:12px;font-family:ui-monospace,Menlo,monospace;font-size:13px;}
    a{color:#161614;text-decoration:none;border:1.5px solid #161614;background:#fbf7f0;padding:6px 12px;font-weight:600;}
    a:hover{background:#161614;color:#fbf7f0;}
    .player{border:2px solid #161614;background:#161614;box-shadow:8px 8px 0 rgba(22,22,20,.14);}
    video{display:block;width:100%;aspect-ratio:16/9;}
    .meta{margin-top:14px;font-family:ui-monospace,Menlo,monospace;font-size:12px;color:#57534e;display:flex;flex-wrap:wrap;justify-content:space-between;gap:8px;}
  </style>
</head>
<body>
  <main>
    <header>
      <h1>Twiggy Genie · Live Product Walkthrough</h1>
      <nav>
        <a href="/">Open App</a>
        <a href="/chat">Try Genie</a>
        <a href="/connect">Connect MCP</a>
      </nav>
    </header>
    <div class="player">
      <video controls playsinline preload="metadata" poster="/docs/assets/walkthrough-poster.png">
        <source src="/docs/assets/twiggy-genie-walkthrough.mp4" type="video/mp4" />
      </video>
    </div>
    <p class="meta">
      <span>1080p H.264 + AAC · Real Browser UI Capture + Animated Diagrams</span>
      <span>6 Scenes: Pass Rail · Geo-ETA · SSE Guardrails · SHA-256 Checkout · Group Pass · MCP</span>
    </p>
  </main>
</body>
</html>`),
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
