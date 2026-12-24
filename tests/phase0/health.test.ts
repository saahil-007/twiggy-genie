import { describe, expect, it } from 'vitest';
import { createApp } from '../../src/server/app.ts';

describe('Phase 0 GET /api/health', () => {
  it('returns 200 with ok=true and datasetPresent=true when DB is unconfigured', async () => {
    const app = createApp({ checkDb: async () => ({ status: 'unconfigured' }) });
    const res = await app.request('/api/health');
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toEqual({
      ok: true,
      service: 'twiggy-genie',
      db: 'unconfigured',
      datasetPresent: true,
    });
  });

  it('returns 200 with db=connected when DB check succeeds', async () => {
    const app = createApp({ checkDb: async () => ({ status: 'connected' }) });
    const res = await app.request('/api/health');
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.ok).toBe(true);
    expect(body.db).toBe('connected');
  });

  it('returns 503 when DB check reports an error', async () => {
    const app = createApp({
      checkDb: async () => ({ status: 'error', message: 'connection refused' }),
    });
    const res = await app.request('/api/health');
    expect(res.status).toBe(503);
    const body = await res.json();
    expect(body.ok).toBe(false);
    expect(body.db).toBe('error');
    expect(body.error).toBe('connection refused');
  });
});
