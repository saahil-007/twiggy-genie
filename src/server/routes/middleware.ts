import type { Context, MiddlewareHandler } from 'hono';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import { hashToken, type AuthResolution, type AuthStore } from '../domain/auth.ts';
import { DomainError } from '../domain/types.ts';

export type AppEnvVariables = {
  auth: AuthResolution;
  rawToken: string;
};

export function extractBearerToken(header: string | undefined): string | null {
  if (!header) return null;
  const match = /^Bearer\s+([^\s]+)$/i.exec(header.trim());
  return match ? match[1] : null;
}

export function requireAuth(
  authStore: AuthStore,
  clock: () => Date = () => new Date(),
): MiddlewareHandler<{ Variables: AppEnvVariables }> {
  return async (c, next) => {
    const raw = extractBearerToken(c.req.header('authorization'));
    if (!raw) {
      return c.json(
        { error: { code: 'UNAUTHORIZED', message: 'Missing Bearer token' } },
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
