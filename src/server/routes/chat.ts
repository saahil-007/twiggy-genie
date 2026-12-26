import { Hono } from 'hono';
import { z } from 'zod';
import type { GenieService } from '../agent/service.ts';
import type { AuthStore } from '../domain/auth.ts';
import { handleRouteError, requireAuth, type AppEnvVariables } from './middleware.ts';
import { SlidingWindowRateLimiter } from './rate-limit.ts';

const chatRequestSchema = z.object({
  message: z.string().trim().min(1).max(1200),
  history: z
    .array(
      z.object({
        role: z.enum(['user', 'assistant']),
        text: z.string().max(1500),
      }),
    )
    .max(20)
    .optional(),
  pendingConfirmationId: z.string().nullable().optional(),
  awaitingAmountConfirmation: z.boolean().optional(),
  sessionAllergens: z.array(z.string().trim().min(1).max(40)).max(20).optional(),
});

export function createChatRoutes(deps: {
  authStore: AuthStore;
  genie: GenieService;
  clock?: () => Date;
  chatRateLimiter?: SlidingWindowRateLimiter;
}) {
  const app = new Hono<{ Variables: AppEnvVariables }>();
  const authMiddleware = requireAuth(deps.authStore, deps.clock);
  const clock = deps.clock ?? (() => new Date());
  const chatLimiter =
    deps.chatRateLimiter ??
    new SlidingWindowRateLimiter({ windowMs: 60_000, maxRequests: 30 });

  app.post('/api/chat', authMiddleware, async (c) => {
    const { userId } = c.get('auth');
    const rawToken = c.get('rawToken');

    const rl = chatLimiter.check(`chat:${userId}`, clock().getTime());
    if (!rl.allowed) {
      c.header('Retry-After', String(rl.retryAfterSec));
      return c.json(
        { error: { code: 'RATE_LIMITED', message: 'Too many chat turns. Pause for a moment.' } },
        429,
      );
    }

    const body = await c.req.json().catch(() => null);
    const parsed = chatRequestSchema.safeParse(body);
    if (!parsed.success) {
      return c.json(
        { error: { code: 'VALIDATION_ERROR', message: 'Invalid chat message', details: parsed.error.flatten() } },
        400,
      );
    }

    const user = await deps.authStore.getUserById(userId);
    if (!user) {
      return c.json({ error: { code: 'NOT_FOUND', message: 'User not found' } }, 404);
    }

    const wantsStream =
      c.req.query('stream') === '1' ||
      (c.req.header('accept') ?? '').includes('text/event-stream');

    if (wantsStream) {
      const encoder = new TextEncoder();
      let closed = false;
      const stream = new ReadableStream({
        async start(controller) {
          const sendEvent = (event: string, data: unknown) => {
            if (closed) return;
            try {
              controller.enqueue(
                encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`),
              );
            } catch {
              closed = true;
            }
          };
          try {
            const response = await deps.genie.runTurn(user, rawToken, parsed.data, {
              onChit: (chit) => sendEvent('chit', chit),
              onTextDelta: (delta) => sendEvent('text', { delta }),
            });
            sendEvent('done', response);
          } catch (err) {
            const message = err instanceof Error ? err.message : 'Unable to complete chat turn';
            sendEvent('error', {
              error: {
                code: 'CHAT_ERROR',
                message,
                nextStep: 'Please retry your message or browse kitchens directly.',
              },
            });
          } finally {
            if (!closed) {
              closed = true;
              try {
                controller.close();
              } catch {
                // Already closed
              }
            }
          }
        },
        cancel() {
          closed = true;
        },
      });
      return new Response(stream, {
        status: 200,
        headers: {
          'content-type': 'text/event-stream; charset=utf-8',
          'cache-control': 'no-cache, no-transform',
          'x-accel-buffering': 'no',
        },
      });
    }

    try {
      const response = await deps.genie.runTurn(user, rawToken, parsed.data);
      return c.json(response, 200);
    } catch (err) {
      return handleRouteError(c, err);
    }
  });

  return app;
}
