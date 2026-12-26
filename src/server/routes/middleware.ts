import type { Context, MiddlewareHandler } from 'hono';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import { hashToken, type AuthResolution, type AuthStore } from '../domain/auth.ts';
import { DomainError } from '../domain/types.ts';

export type AppEnvVariables = {
  auth: AuthResolution;
  rawToken: string;
  authSource: 'bearer' | 'cookie';
};

export const SESSION_COOKIE_NAME = 'tg_session';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

function isProxyTrusted(): boolean {
  return (
    process.env.TRUST_PROXY === 'true' ||
    process.env.RENDER === 'true' ||
    process.env.NODE_ENV === 'test' ||
    process.env.VITEST === 'true'
  );
}

export function getClientIp(c: Context): string {
  if (isProxyTrusted()) {
    const forwarded = c.req.header('x-forwarded-for')?.split(',')[0]?.trim();
    if (forwarded) return forwarded;
    const realIp = c.req.header('x-real-ip')?.trim();
    if (realIp) return realIp;
  }
  const incoming = (c.env as { incoming?: { socket?: { remoteAddress?: string } } } | undefined)?.incoming;
  const socketIp = incoming?.socket?.remoteAddress?.trim();
  return socketIp || 'local';
}

function getExpectedHost(c: Context): string | null {
  const host = c.req.header('host')?.trim().toLowerCase();
  if (host) return host;
  if (isProxyTrusted()) {
    const xfHost = c.req.header('x-forwarded-host')?.split(',')[0]?.trim().toLowerCase();
    if (xfHost) return xfHost;
  }
  try {
    return new URL(c.req.url).host.toLowerCase();
  } catch {
    return null;
  }
}

function urlMatchesHost(rawUrl: string, expectedHost: string): boolean {
  if (!rawUrl || rawUrl === 'null') return false;
  try {
    return new URL(rawUrl).host.toLowerCase() === expectedHost;
  } catch {
    return false;
  }
}

export function isTrustedCookieMutation(c: Context): boolean {
  if (SAFE_METHODS.has(c.req.method.toUpperCase())) return true;

  const secFetchSite = c.req.header('sec-fetch-site')?.trim().toLowerCase();
  if (secFetchSite && secFetchSite !== 'same-origin' && secFetchSite !== 'none') {
    return false;
  }

  const expectedHost = getExpectedHost(c);
  if (!expectedHost) return false;

  const origin = c.req.header('origin')?.trim();
  if (origin !== undefined) {
    return urlMatchesHost(origin, expectedHost);
  }

  const referer = c.req.header('referer')?.trim();
  if (referer !== undefined) {
    return urlMatchesHost(referer, expectedHost);
  }

  if (secFetchSite === 'same-origin') {
    return true;
  }

  if (c.req.header('x-requested-with')?.trim() === 'TwiggyPass') {
    return true;
  }

  return false;
}

export function extractBearerToken(header: string | undefined): string | null {
  if (!header) return null;
  const match = /^Bearer\s+([^\s]+)$/i.exec(header.trim());
  return match ? match[1] : null;
}

export function extractSessionCookieToken(cookieHeader: string | undefined): string | null {
  if (!cookieHeader) return null;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    if (key === SESSION_COOKIE_NAME) {
      const value = part.slice(idx + 1).trim();
      return value ? decodeURIComponent(value) : null;
    }
  }
  return null;
}

export async function resolveOptionalAuth(
  c: Context,
  authStore: AuthStore,
  clock: () => Date = () => new Date(),
): Promise<AuthResolution | null> {
  const bearer = extractBearerToken(c.req.header('authorization'));
  if (bearer) {
    return authStore.resolveToken(hashToken(bearer), clock());
  }
  const cookieToken = extractSessionCookieToken(c.req.header('cookie'));
  if (!cookieToken || !isTrustedCookieMutation(c)) {
    return null;
  }
  return authStore.resolveToken(hashToken(cookieToken), clock());
}

export function requireAuth(
  authStore: AuthStore,
  clock: () => Date = () => new Date(),
  opts: { allowCookie?: boolean } = { allowCookie: true },
): MiddlewareHandler<{ Variables: AppEnvVariables }> {
  return async (c, next) => {
    const bearer = extractBearerToken(c.req.header('authorization'));
    const cookieToken =
      !bearer && opts.allowCookie !== false
        ? extractSessionCookieToken(c.req.header('cookie'))
        : null;
    const raw = bearer ?? cookieToken;
    if (!raw) {
      return c.json(
        { error: { code: 'UNAUTHORIZED', message: 'Missing authentication token' } },
        401,
      );
    }

    const authSource: 'bearer' | 'cookie' = bearer ? 'bearer' : 'cookie';
    if (authSource === 'cookie' && !isTrustedCookieMutation(c)) {
      return c.json(
        {
          error: {
            code: 'CSRF_REJECTED',
            message: 'Cross-origin cookie mutation blocked',
            nextStep: 'Reload the page or submit from the application origin.',
          },
        },
        403,
      );
    }

    const resolved = await authStore.resolveToken(hashToken(raw), clock());
    if (!resolved) {
      return c.json(
        { error: { code: 'UNAUTHORIZED', message: 'Invalid, expired, or revoked token' } },
        401,
      );
    }

    c.set('auth', resolved);
    c.set('rawToken', raw);
    c.set('authSource', authSource);
    await next();
  };
}

export function requireSessionAuth(): MiddlewareHandler<{ Variables: AppEnvVariables }> {
  return async (c, next) => {
    const auth = c.get('auth');
    if (!auth || auth.tokenKind !== 'session') {
      return c.json(
        {
          error: {
            code: 'FORBIDDEN',
            message: 'This action requires a web session token rather than an MCP or eval token.',
          },
        },
        403,
      );
    }
    await next();
  };
}

export function domainErrorStatus(code: DomainError['code']): ContentfulStatusCode {
  switch (code) {
    case 'FORBIDDEN':
      return 403;
    case 'NOT_FOUND':
      return 404;
    case 'CART_CONFLICT':
    case 'NOT_CANCELLABLE':
      return 409;
    default:
      return 400;
  }
}

export function handleRouteError(c: Context, err: unknown) {
  if (err instanceof DomainError) {
    return c.json(
      {
        error: {
          code: err.code,
          message: err.message,
          nextStep: err.nextStep,
          ...(err.details ? { details: err.details } : {}),
        },
      },
      domainErrorStatus(err.code),
    );
  }
  throw err;
}
