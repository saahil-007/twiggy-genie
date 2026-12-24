import type { Context, MiddlewareHandler } from 'hono';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import { hashToken, type AuthResolution, type AuthStore } from '../domain/auth.ts';
import { DomainError } from '../domain/types.ts';

export type AppEnvVariables = {
  auth: AuthResolution;
  rawToken: string;
};

export const SESSION_COOKIE_NAME = 'tg_session';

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

export function requireAuth(
  authStore: AuthStore,
  clock: () => Date = () => new Date(),
  opts: { allowCookie?: boolean } = { allowCookie: true },
): MiddlewareHandler<{ Variables: AppEnvVariables }> {
  return async (c, next) => {
    const bearer = extractBearerToken(c.req.header('authorization'));
    const cookieToken =
      opts.allowCookie !== false ? extractSessionCookieToken(c.req.header('cookie')) : null;
    const raw = bearer ?? cookieToken;
    if (!raw) {
      return c.json(
        { error: { code: 'UNAUTHORIZED', message: 'Missing authentication token' } },
        401,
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
    await next();
  };
}

export function domainErrorStatus(code: DomainError['code']): ContentfulStatusCode {
  switch (code) {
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
