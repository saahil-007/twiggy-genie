import { Hono } from 'hono';
import { z } from 'zod';
import { CITY_CENTERS, haversineKm } from '../domain/eta.ts';
import { getClientIp } from './middleware.ts';
import { SlidingWindowRateLimiter } from './rate-limit.ts';

const CITY_NAMES = ['Bengaluru', 'Mumbai', 'Delhi', 'Hyderabad', 'Pune', 'Chennai'] as const;

const searchQuerySchema = z.object({
  q: z.string().trim().min(3).max(160),
  city: z.enum(CITY_NAMES).optional(),
});

const reverseQuerySchema = z.object({
  lat: z.coerce.number().min(-90).max(90),
  lng: z.coerce.number().min(-180).max(180),
});

export interface GeocodedAddress {
  displayName: string;
  lat: number;
  lng: number;
  city: (typeof CITY_NAMES)[number] | null;
  distanceFromCityCenterKm: number | null;
}

interface NominatimItem {
  display_name?: string;
  lat?: string;
  lon?: string;
  address?: Record<string, string | undefined>;
}

const CACHE_TTL_MS = 10 * 60 * 1000;
const MAX_CACHE_ENTRIES = 200;
const searchCache = new Map<string, { expiresAt: number; results: GeocodedAddress[] }>();
const reverseCache = new Map<string, { expiresAt: number; result: GeocodedAddress }>();

function detectCity(
  address: Record<string, string | undefined> | undefined,
  lat: number,
  lng: number,
): (typeof CITY_NAMES)[number] | null {
  const hay = [
    address?.city,
    address?.town,
    address?.state_district,
    address?.county,
    address?.state,
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();

  if (hay.includes('bengaluru') || hay.includes('bangalore')) return 'Bengaluru';
  if (hay.includes('mumbai') || hay.includes('bombay')) return 'Mumbai';
  if (hay.includes('delhi')) return 'Delhi';
  if (hay.includes('hyderabad')) return 'Hyderabad';
  if (hay.includes('pune')) return 'Pune';
  if (hay.includes('chennai') || hay.includes('madras')) return 'Chennai';

  // Fallback to closest supported city center if within 60km
  let bestCity: (typeof CITY_NAMES)[number] | null = null;
  let bestDist = Infinity;
  for (const name of CITY_NAMES) {
    const c = CITY_CENTERS[name];
    const d = haversineKm(lat, lng, c.lat, c.lng);
    if (d < bestDist) {
      bestDist = d;
      bestCity = name;
    }
  }
  return bestDist <= 60 ? bestCity : null;
}

function mapNominatim(item: NominatimItem, biasCity?: (typeof CITY_NAMES)[number]): GeocodedAddress | null {
  const lat = Number(item.lat);
  const lng = Number(item.lon);
  const displayName = item.display_name?.trim();
  if (!displayName || !Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  const detected = detectCity(item.address, lat, lng);
  const refCity = biasCity ?? detected;
  const refCenter = refCity ? CITY_CENTERS[refCity] : null;
  const distKm = refCenter
    ? Math.round(haversineKm(lat, lng, refCenter.lat, refCenter.lng) * 10) / 10
    : null;
  return {
    displayName,
    lat: Number(lat.toFixed(6)),
    lng: Number(lng.toFixed(6)),
    city: detected,
    distanceFromCityCenterKm: distKm,
  };
}

function pruneMapCache<V extends { expiresAt: number }>(
  cache: Map<string, V>,
  now: number,
): void {
  if (cache.size < MAX_CACHE_ENTRIES) return;
  for (const [k, v] of cache.entries()) {
    if (v.expiresAt <= now) cache.delete(k);
  }
  if (cache.size >= MAX_CACHE_ENTRIES) {
    const firstKey = cache.keys().next().value;
    if (firstKey) cache.delete(firstKey);
  }
}

export function createGeocodeRoutes(opts: {
  fetchImpl?: typeof fetch;
  rateLimiter?: SlidingWindowRateLimiter;
} = {}) {
  const app = new Hono();
  const fetchFn = opts.fetchImpl ?? fetch;
  const geocodeLimiter =
    opts.rateLimiter ??
    new SlidingWindowRateLimiter({ windowMs: 60_000, maxRequests: 30 });

  app.get('/api/geocode', async (c) => {
    const rl = geocodeLimiter.check(`geo:${getClientIp(c)}`);
    if (!rl.allowed) {
      c.header('Retry-After', String(rl.retryAfterSec));
      return c.json(
        { error: { code: 'RATE_LIMITED', message: 'Too many address lookups. Try again in a moment.' } },
        429,
      );
    }

    const parsed = searchQuerySchema.safeParse({
      q: c.req.query('q'),
      city: c.req.query('city') || undefined,
    });
    if (!parsed.success) {
      return c.json(
        {
          error: {
            code: 'VALIDATION_ERROR',
            message: 'Enter at least 3 characters for a real street, area, or pincode.',
          },
        },
        400,
      );
    }

    const { q, city } = parsed.data;
    const queryText = city && !q.toLowerCase().includes(city.toLowerCase()) ? `${q}, ${city}, India` : `${q}, India`;
    const cacheKey = `${city ?? 'any'}:${queryText.toLowerCase()}`;
    const now = Date.now();
    const cached = searchCache.get(cacheKey);
    if (cached && cached.expiresAt > now) {
      return c.json({ results: cached.results, source: 'nominatim-cache' });
    }

    const url = new URL('https://nominatim.openstreetmap.org/search');
    url.searchParams.set('format', 'jsonv2');
    url.searchParams.set('addressdetails', '1');
    url.searchParams.set('countrycodes', 'in');
    url.searchParams.set('limit', '5');
    url.searchParams.set('q', queryText);

    try {
      const res = await fetchFn(url.toString(), {
        headers: {
          'User-Agent': 'TwiggyGenie/1.0 (https://github.com/saahil-007/twiggy-genie)',
          'Accept-Language': 'en-IN,en;q=0.8',
        },
        signal: AbortSignal.timeout(5000),
      });
      if (!res.ok) {
        return c.json(
          {
            error: {
              code: 'GEOCODE_UNAVAILABLE',
              message: 'Address lookup service is temporarily busy. Try again in a moment.',
            },
          },
          502,
        );
      }
      const raw = (await res.json()) as unknown;
      const items = Array.isArray(raw) ? (raw as NominatimItem[]) : [];
      const results = items
        .map((item) => mapNominatim(item, city))
        .filter((x): x is GeocodedAddress => x !== null);

      pruneMapCache(searchCache, now);
      searchCache.set(cacheKey, { expiresAt: now + CACHE_TTL_MS, results });
      return c.json({ results, source: 'openstreetmap-nominatim' });
    } catch {
      return c.json(
        {
          error: {
            code: 'GEOCODE_UNAVAILABLE',
            message: 'Could not verify address right now. Please try again shortly.',
          },
        },
        502,
      );
    }
  });

  app.get('/api/geocode/reverse', async (c) => {
    const rl = geocodeLimiter.check(`geo:${getClientIp(c)}`);
    if (!rl.allowed) {
      c.header('Retry-After', String(rl.retryAfterSec));
      return c.json(
        { error: { code: 'RATE_LIMITED', message: 'Too many address lookups. Try again in a moment.' } },
        429,
      );
    }

    const parsed = reverseQuerySchema.safeParse({
      lat: c.req.query('lat'),
      lng: c.req.query('lng'),
    });
    if (!parsed.success) {
      return c.json(
        { error: { code: 'VALIDATION_ERROR', message: 'Valid lat and lng coordinates are required.' } },
        400,
      );
    }

    const { lat, lng } = parsed.data;
    const revKey = `${lat.toFixed(4)},${lng.toFixed(4)}`;
    const now = Date.now();
    const cached = reverseCache.get(revKey);
    if (cached && cached.expiresAt > now) {
      return c.json({ result: cached.result, source: 'nominatim-cache' });
    }

    const url = new URL('https://nominatim.openstreetmap.org/reverse');
    url.searchParams.set('format', 'jsonv2');
    url.searchParams.set('addressdetails', '1');
    url.searchParams.set('lat', String(lat));
    url.searchParams.set('lon', String(lng));

    try {
      const res = await fetchFn(url.toString(), {
        headers: {
          'User-Agent': 'TwiggyGenie/1.0 (https://github.com/saahil-007/twiggy-genie)',
          'Accept-Language': 'en-IN,en;q=0.8',
        },
        signal: AbortSignal.timeout(5000),
      });
      if (!res.ok) {
        return c.json(
          { error: { code: 'GEOCODE_UNAVAILABLE', message: 'Reverse geocoding temporarily unavailable.' } },
          502,
        );
      }
      const item = (await res.json()) as NominatimItem;
      const mapped = mapNominatim(item);
      if (!mapped) {
        return c.json(
          { error: { code: 'NOT_FOUND', message: 'No Indian street address found for those coordinates.' } },
          404,
        );
      }
      pruneMapCache(reverseCache, now);
      reverseCache.set(revKey, { expiresAt: now + CACHE_TTL_MS, result: mapped });
      return c.json({ result: mapped, source: 'openstreetmap-nominatim' });
    } catch {
      return c.json(
        { error: { code: 'GEOCODE_UNAVAILABLE', message: 'Could not look up your location right now.' } },
        502,
      );
    }
  });

  return app;
}
