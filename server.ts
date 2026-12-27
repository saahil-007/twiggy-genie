import 'dotenv/config';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { getRequestListener, serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { createApp } from './src/server/app.ts';
import { getSql } from './src/server/db/index.ts';
import { ensureBootstrapped } from './src/server/db/seed.ts';
import { purgeExpiredState } from './src/server/db/cleanup.ts';

const CLEANUP_INTERVAL_MS = 15 * 60 * 1000;

const sql = getSql();
const bootstrapPromise = sql
  ? ensureBootstrapped(sql)
      .then((counts) => {
        console.log(`Database ready: ${counts.restaurants} restaurants, ${counts.dishes} dishes`);
        return purgeExpiredState(sql).catch((err: unknown) => {
          console.error('Initial cleanup failed:', err instanceof Error ? err.message : err);
        });
      })
      .catch((err: unknown) => {
        console.error('Database bootstrap failed:', err instanceof Error ? err.message : err);
      })
  : Promise.resolve();

if (sql) {
  const timer = setInterval(() => {
    void purgeExpiredState(sql).catch((err: unknown) => {
      console.error('Periodic cleanup failed:', err instanceof Error ? err.message : err);
    });
  }, CLEANUP_INTERVAL_MS);
  timer.unref();
}

const isProd = process.env.NODE_ENV === 'production';
const port = isProd ? Number(process.env.PORT || 3000) : 3000;
const app = createApp({
  getSeedCounts: async () => {
    await bootstrapPromise;
    if (!sql) return null;
    try {
      const [{ count: r }] = await sql<[{ count: string }]>`SELECT COUNT(*)::text AS count FROM restaurants`;
      const [{ count: d }] = await sql<[{ count: string }]>`SELECT COUNT(*)::text AS count FROM dishes`;
      return { restaurants: Number(r), dishes: Number(d) };
    } catch {
      return null;
    }
  },
});

if (isProd) {
  app.use('/*', serveStatic({ root: './dist' }));
  app.get('*', (c) => {
    const html = fs.readFileSync(path.resolve('dist/index.html'), 'utf8');
    return c.html(html);
  });

  serve({ fetch: app.fetch, port, hostname: '0.0.0.0' }, () => {
    console.log(`Twiggy Genie listening on http://0.0.0.0:${port}`);
  });
} else {
  const { createServer: createViteServer } = await import('vite');
  const vite = await createViteServer({
    server: { middlewareMode: true },
    appType: 'spa',
  });
  const honoListener = getRequestListener(app.fetch);

  const server = http.createServer((req, res) => {
    const url = req.url ?? '/';
    if (
      url.startsWith('/api') ||
      url.startsWith('/mcp') ||
      url.startsWith('/.well-known') ||
      url === '/demo' ||
      url.startsWith('/docs/assets/')
    ) {
      void honoListener(req, res);
      return;
    }
    vite.middlewares(req, res);
  });

  server.listen(port, '0.0.0.0', () => {
    console.log(`Twiggy Genie dev server listening on http://0.0.0.0:${port}`);
  });
}
