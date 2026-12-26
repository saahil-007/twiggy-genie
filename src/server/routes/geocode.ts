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

interface PhotonFeature {
  geometry?: { coordinates?: [number, number] };
  properties?: {
    name?: string;
    street?: string;
    housenumber?: string;
    district?: string;
    locality?: string;
    city?: string;
    town?: string;
    state?: string;
    postcode?: string;
    country?: string;
    countrycode?: string;
  };
}

const CACHE_TTL_MS = 10 * 60 * 1000;
const STALE_CACHE_TTL_MS = 60 * 60 * 1000;
const MAX_CACHE_ENTRIES = 200;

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

function buildGeocodedAddress(
  displayName: string,
  lat: number,
  lng: number,
  address: Record<string, string | undefined> | undefined,
  biasCity?: (typeof CITY_NAMES)[number],
): GeocodedAddress {
  const detected = detectCity(address, lat, lng);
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

function mapNominatim(
  item: NominatimItem,
  biasCity?: (typeof CITY_NAMES)[number],
): GeocodedAddress | null {
  const lat = Number(item.lat);
  const lng = Number(item.lon);
  const displayName = item.display_name?.trim();
  if (!displayName || !Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  return buildGeocodedAddress(displayName, lat, lng, item.address, biasCity);
}

function mapPhoton(
  feature: PhotonFeature,
  biasCity?: (typeof CITY_NAMES)[number],
): GeocodedAddress | null {
  const coords = feature.geometry?.coordinates;
  if (!coords || coords.length < 2) return null;
  const lng = Number(coords[0]);
  const lat = Number(coords[1]);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;

  const p = feature.properties ?? {};
  // Keep India matches when countrycode is supplied
  if (p.countrycode && p.countrycode.toUpperCase() !== 'IN') return null;

  const streetLine = [p.housenumber, p.street].filter(Boolean).join(' ').trim();
  const parts = [p.name, streetLine, p.locality || p.district, p.city || p.town, p.state, p.postcode]
    .map((s) => s?.trim())
    .filter((s, idx, arr): s is string => Boolean(s) && arr.indexOf(s) === idx);
  const displayName = parts.join(', ');
  if (!displayName) return null;

  return buildGeocodedAddress(
    displayName,
    lat,
    lng,
    { city: p.city, town: p.town, state: p.state },
    biasCity,
  );
}

function pruneMapCache<V extends { expiresAt: number }>(
  cache: Map<string, V>,
  now: number,
): void {
  if (cache.size < MAX_CACHE_ENTRIES) return;
  for (const [k, v] of cache.entries()) {
    if (v.expiresAt + STALE_CACHE_TTL_MS <= now) cache.delete(k);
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

  const searchCache = new Map<string, { expiresAt: number; results: GeocodedAddress[] }>();
  const reverseCache = new Map<string, { expiresAt: number; result: GeocodedAddress }>();
  const inflightSearch = new Map<
    string,
    Promise<{ ok: true; results: GeocodedAddress[]; source: string } | { ok: false }>
  >();
  const inflightReverse = new Map<
    string,
    Promise<
      | { ok: true; result: GeocodedAddress; source: string }
      | { ok: false; reason: 'NOT_FOUND' | 'UNAVAILABLE' }
    >
  >();

  const commonHeaders = {
    'User-Agent': 'TwiggyGenie/1.0 (https://github.com/saahil-007/twiggy-genie)',
    'Accept-Language': 'en-IN,en;q=0.8',
  };

  async function queryPhotonSearch(
    queryText: string,
    biasCity?: (typeof CITY_NAMES)[number],
  ): Promise<GeocodedAddress[] | null> {
    try {
      const photonUrl = new URL('https://photon.komoot.io/api/');
      photonUrl.searchParams.set('q', queryText);
      photonUrl.searchParams.set('limit', '5');
      photonUrl.searchParams.set('lang', 'en');
      if (biasCity) {
        const c = CITY_CENTERS[biasCity];
        photonUrl.searchParams.set('lat', String(c.lat));
        photonUrl.searchParams.set('lon', String(c.lng));
      }
      const res = await fetchFn(photonUrl.toString(), {
        headers: commonHeaders,
        signal: AbortSignal.timeout(5000),
      });
      if (!res.ok) return null;
      const raw = (await res.json()) as { features?: PhotonFeature[] };
      const features = Array.isArray(raw?.features) ? raw.features : [];
      return features
        .map((f) => mapPhoton(f, biasCity))
        .filter((x): x is GeocodedAddress => x !== null);
    } catch {
      return null;
    }
  }

  async function queryPhotonReverse(lat: number, lng: number): Promise<GeocodedAddress | null | undefined> {
    try {
      const photonUrl = new URL('https://photon.komoot.io/reverse');
      photonUrl.searchParams.set('lat', String(lat));
      photonUrl.searchParams.set('lon', String(lng));
      photonUrl.searchParams.set('limit', '1');
      photonUrl.searchParams.set('lang', 'en');
      const res = await fetchFn(photonUrl.toString(), {
        headers: commonHeaders,
        signal: AbortSignal.timeout(5000),
      });
      if (!res.ok) return undefined; // upstream failure
      const raw = (await res.json()) as { features?: PhotonFeature[] };
      const first = Array.isArray(raw?.features) ? raw.features[0] : undefined;
      return first ? mapPhoton(first) : null;
    } catch {
      return undefined;
    }
  }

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
    const queryText =
      city && !q.toLowerCase().includes(city.toLowerCase()) ? `${q}, ${city}, India` : `${q}, India`;
    const cacheKey = `${city ?? 'any'}:${queryText.toLowerCase()}`;
    const now = Date.now();
    const cached = searchCache.get(cacheKey);
    if (cached && cached.expiresAt > now) {
      return c.json({ results: cached.results, source: 'nominatim-cache' });
    }

    let pending = inflightSearch.get(cacheKey);
    if (!pending) {
      pending = (async () => {
        const url = new URL('https://nominatim.openstreetmap.org/search');
        url.searchParams.set('format', 'jsonv2');
        url.searchParams.set('addressdetails', '1');
        url.searchParams.set('countrycodes', 'in');
        url.searchParams.set('limit', '5');
        url.searchParams.set('q', queryText);

        try {
          const res = await fetchFn(url.toString(), {
            headers: commonHeaders,
            signal: AbortSignal.timeout(5000),
          });
          if (res.ok) {
            const raw = (await res.json()) as unknown;
            const items = Array.isArray(raw) ? (raw as NominatimItem[]) : [];
            const results = items
              .map((item) => mapNominatim(item, city))
              .filter((x): x is GeocodedAddress => x !== null);
            const t = Date.now();
            pruneMapCache(searchCache, t);
            searchCache.set(cacheKey, { expiresAt: t + CACHE_TTL_MS, results });
            return { ok: true as const, results, source: 'openstreetmap-nominatim' };
          }
        } catch {
          // Fall through to Photon OSM mirror
        }

        const photonResults = await queryPhotonSearch(queryText, city);
        if (photonResults !== null) {
          const t = Date.now();
          pruneMapCache(searchCache, t);
          searchCache.set(cacheKey, { expiresAt: t + CACHE_TTL_MS, results: photonResults });
          return { ok: true as const, results: photonResults, source: 'openstreetmap-photon' };
        }

        return { ok: false as const };
      })().finally(() => {
        inflightSearch.delete(cacheKey);
      });
      inflightSearch.set(cacheKey, pending);
    }

    const outcome = await pending;
    if (outcome.ok) {
      return c.json({ results: outcome.results, source: outcome.source });
    }

    if (cached && cached.expiresAt + STALE_CACHE_TTL_MS > now) {
      return c.json({ results: cached.results, source: 'nominatim-stale-cache' });
    }

    return c.json(
      {
        error: {
          code: 'GEOCODE_UNAVAILABLE',
          message: 'Address lookup service is temporarily busy. Try again in a moment.',
        },
      },
      502,
    );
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

    let pending = inflightReverse.get(revKey);
    if (!pending) {
      pending = (async () => {
        const url = new URL('https://nominatim.openstreetmap.org/reverse');
        url.searchParams.set('format', 'jsonv2');
        url.searchParams.set('addressdetails', '1');
        url.searchParams.set('lat', String(lat));
        url.searchParams.set('lon', String(lng));

        try {
          const res = await fetchFn(url.toString(), {
            headers: commonHeaders,
            signal: AbortSignal.timeout(5000),
          });
          if (res.ok) {
            const item = (await res.json()) as NominatimItem;
            const mapped = mapNominatim(item);
            if (!mapped) {
              return { ok: false as const, reason: 'NOT_FOUND' as const };
            }
            const t = Date.now();
            pruneMapCache(reverseCache, t);
            reverseCache.set(revKey, { expiresAt: t + CACHE_TTL_MS, result: mapped });
            return { ok: true as const, result: mapped, source: 'openstreetmap-nominatim' };
          }
        } catch {
          // Fall through to Photon OSM mirror
        }

        const photonResult = await queryPhotonReverse(lat, lng);
        if (photonResult === null) {
          return { ok: false as const, reason: 'NOT_FOUND' as const };
        }
        if (photonResult) {
          const t = Date.now();
          pruneMapCache(reverseCache, t);
          reverseCache.set(revKey, { expiresAt: t + CACHE_TTL_MS, result: photonResult });
          return { ok: true as const, result: photonResult, source: 'openstreetmap-photon' };
        }

        return { ok: false as const, reason: 'UNAVAILABLE' as const };
      })().finally(() => {
        inflightReverse.delete(revKey);
      });
      inflightReverse.set(revKey, pending);
    }

    const outcome = await pending;
    if (outcome.ok) {
      return c.json({ result: outcome.result, source: outcome.source });
    }
    if (outcome.reason === 'NOT_FOUND') {
      return c.json(
        { error: { code: 'NOT_FOUND', message: 'No Indian street address found for those coordinates.' } },
        404,
      );
    }

    if (cached && cached.expiresAt + STALE_CACHE_TTL_MS > now) {
      return c.json({ result: cached.result, source: 'nominatim-stale-cache' });
    }

    return c.json(
      { error: { code: 'GEOCODE_UNAVAILABLE', message: 'Reverse geocoding temporarily unavailable.' } },
      502,
    );
  });

  return app;
}
