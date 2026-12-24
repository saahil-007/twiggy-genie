import { formatRupees } from '../api.ts';
import type { OrderStatus, TrackedOrder } from '../types.ts';

interface TiffinProps {
  order: TrackedOrder;
  onCancel?: (orderId: string) => void;
  onRefresh?: (orderId: string) => void;
  busy?: boolean;
}

const TIERS: Array<{ status: OrderStatus; label: string }> = [
  { status: 'PLACED', label: 'Placed' },
  { status: 'ACCEPTED', label: 'Accepted by kitchen' },
  { status: 'PREPARING', label: 'Preparing on line' },
  { status: 'OUT_FOR_DELIVERY', label: 'Out for delivery' },
  { status: 'DELIVERED', label: 'Delivered' },
];

export function Tiffin({ order, onCancel, onRefresh, busy }: TiffinProps) {
  const eventMap = new Map((order.timeline ?? []).map((e) => [e.status, e.occurredAt]));
  const isCancelled = order.status === 'CANCELLED';
  const isDelivered = order.status === 'DELIVERED';
  const canCancel = order.status === 'PLACED' || order.status === 'ACCEPTED';

  return (
    <section
      aria-label={`Order ${order.orderId} tiffin tracker`}
      aria-live="polite"
      className="mt-4 border border-[var(--steel-line)] bg-[var(--paper)] p-5"
    >
      {/* Tiffin handle */}
      <div className="mb-3 flex items-center justify-between border-b border-[var(--paper-rule)] pb-3">
        <div>
          <span className="font-mono-pass text-xs text-[var(--ink-muted)]">
            {isDelivered ? 'HANDLE CLOSED · DELIVERED' : isCancelled ? 'ORDER CANCELLED' : 'STEEL TIFFIN LIVE'}
          </span>
          <h3 className="font-display text-base text-[var(--ink)]">{order.orderId}</h3>
        </div>
        <div className="text-right font-mono-pass">
          <p className="text-sm font-semibold text-[var(--ink)]">{formatRupees(order.totalPaise)}</p>
          <p className="text-xs text-[var(--ink-muted)]">ETA {order.etaMinutes} min</p>
        </div>
      </div>

      {/* 5-tier stack */}
      <ol className="space-y-1.5" aria-label="Order progress tiers">
        {TIERS.map((tier, idx) => {
          const occurredAt = eventMap.get(tier.status);
          const isCurrent = order.status === tier.status;
          const reached = Boolean(occurredAt);
          return (
            <li
              key={tier.status}
              className={`anim-tiffin flex items-center justify-between border px-3 py-2 text-xs ${
                isCurrent
                  ? 'border-[var(--ink)] bg-[var(--steel)] font-semibold text-[var(--ink)]'
                  : reached
                    ? 'border-[var(--leaf)] bg-[var(--paper)] text-[var(--ink)]'
                    : 'border-[var(--paper-rule)] bg-[var(--paper)] text-[var(--ink-muted)]'
              }`}
            >
              <span className="flex items-center gap-2">
                <span className="font-mono-pass">{idx + 1}.</span>
                <span>{tier.label}</span>
              </span>
              <span className="font-mono-pass text-[11px]">
                {occurredAt
                  ? new Date(occurredAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
                  : 'Pending'}
              </span>
            </li>
          );
        })}
      </ol>

      {isCancelled && (
        <p className="mt-3 border border-[var(--chilli)] px-3 py-2 text-xs font-semibold text-[var(--chilli)]">
          Cancelled on{' '}
          {eventMap.get('CANCELLED')
            ? new Date(eventMap.get('CANCELLED')!).toLocaleTimeString()
            : 'request'}
          .
        </p>
      )}

      <div className="mt-3 flex flex-wrap items-center gap-2">
        {onRefresh && !isDelivered && !isCancelled && (
          <button
            type="button"
            disabled={busy}
            onClick={() => onRefresh(order.orderId)}
            className="min-h-[40px] border border-[var(--ink)] bg-[var(--paper)] px-3 py-1.5 text-xs font-semibold text-[var(--ink)] hover:bg-[var(--steel)] cursor-pointer"
          >
            Refresh status
          </button>
        )}
        {onCancel && canCancel && (
          <button
            type="button"
            disabled={busy}
            onClick={() => onCancel(order.orderId)}
            className="min-h-[40px] border border-[var(--chilli)] bg-[var(--paper)] px-3 py-1.5 text-xs font-semibold text-[var(--chilli)] hover:bg-[var(--steel)] cursor-pointer"
          >
            Cancel order
          </button>
        )}
      </div>
    </section>
  );
}
