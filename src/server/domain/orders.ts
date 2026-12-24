import crypto from 'node:crypto';
import type { Diet, OrderStatus } from '../db/schema.ts';
import type { OrderRecord, OrderTimelineEvent } from './types.ts';

export const AMOUNT_CONFIRMATION_THRESHOLD_PAISE = 200_000; // ₹2,000.00
export const CONFIRMATION_TTL_MS = 5 * 60 * 1000; // 5 minutes

export function computeCartHash(input: {
  userId: string;
  restaurantId: string;
  lines: Array<{ dishId: string; quantity: number; unitPricePaise: number }>;
  addressText: string;
  constraints: { diet: Diet; allergens: string[] };
}): string {
  const normalized = {
    userId: input.userId,
    restaurantId: input.restaurantId,
    lines: [...input.lines]
      .sort((a, b) => a.dishId.localeCompare(b.dishId))
      .map((l) => ({
        dishId: l.dishId,
        quantity: l.quantity,
        unitPricePaise: l.unitPricePaise,
      })),
    addressText: input.addressText,
    constraints: {
      diet: input.constraints.diet,
      allergens: [...input.constraints.allergens].sort(),
    },
  };
  return crypto.createHash('sha256').update(JSON.stringify(normalized)).digest('hex');
}

export function deriveSimulatedLifecycle(
  order: Pick<OrderRecord, 'status' | 'placedAt' | 'cancelledAt' | 'prepMinutes' | 'travelMinutes'>,
  now: Date,
  simSpeed = 1,
): { status: OrderStatus; events: OrderTimelineEvent[] } {
  const speed = simSpeed > 0 ? simSpeed : 1;
  const placedMs = order.placedAt.getTime();
  const effectiveNowMs =
    order.status === 'CANCELLED' && order.cancelledAt ? order.cancelledAt.getTime() : now.getTime();

  const acceptedAtMs = placedMs + Math.round(60_000 / speed);
  const preparingAtMs = placedMs + Math.round(180_000 / speed);
  const outAtMs = placedMs + Math.round((Math.max(4, order.prepMinutes) * 60_000) / speed);
  const deliveredAtMs =
    placedMs + Math.round(((Math.max(4, order.prepMinutes) + Math.max(1, order.travelMinutes)) * 60_000) / speed);

  const schedule: Array<{ status: OrderStatus; atMs: number }> = [
    { status: 'PLACED', atMs: placedMs },
    { status: 'ACCEPTED', atMs: acceptedAtMs },
    { status: 'PREPARING', atMs: preparingAtMs },
    { status: 'OUT_FOR_DELIVERY', atMs: outAtMs },
    { status: 'DELIVERED', atMs: deliveredAtMs },
  ];

  const events: OrderTimelineEvent[] = [];
  let currentStatus: OrderStatus = 'PLACED';

  for (const step of schedule) {
    if (effectiveNowMs >= step.atMs) {
      events.push({ status: step.status, occurredAt: new Date(step.atMs).toISOString() });
      currentStatus = step.status;
    }
  }

  if (order.status === 'CANCELLED' && order.cancelledAt) {
    events.push({ status: 'CANCELLED', occurredAt: order.cancelledAt.toISOString() });
    currentStatus = 'CANCELLED';
  }

  return { status: currentStatus, events };
}
