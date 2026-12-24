import { useEffect, useState } from 'react';
import { api, ApiError, formatRupees } from '../api.ts';
import { Tiffin } from '../components/Tiffin.tsx';
import type { TrackedOrder, UserProfile } from '../types.ts';

interface OrdersPageProps {
  user: UserProfile | null;
  onNavigate: (path: string) => void;
}

export function OrdersPage({ user, onNavigate }: OrdersPageProps) {
  const [orders, setOrders] = useState<TrackedOrder[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadOrders = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.listOrders();
      setOrders(res.orders);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to load orders');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (user) {
      void loadOrders();
    } else {
      setLoading(false);
    }
  }, [user?.id]);

  if (!user) {
    return (
      <main className="mx-auto max-w-md px-4 py-12 text-center">
        <p className="text-sm text-[var(--ink-muted)]">Sign in to view past order stubs on the spike.</p>
        <button
          type="button"
          onClick={() => onNavigate('/login')}
          className="mt-4 min-h-[44px] bg-[var(--ink)] px-5 py-2 text-sm font-semibold text-[var(--paper)] cursor-pointer"
        >
          Sign in
        </button>
      </main>
    );
  }

  const handleRefresh = async (orderId: string) => {
    setBusyId(orderId);
    try {
      const { order } = await api.trackOrder(orderId);
      setOrders((prev) => prev.map((o) => (o.orderId === orderId ? order : o)));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to refresh order');
    } finally {
      setBusyId(null);
    }
  };

  const handleCancel = async (orderId: string) => {
    setBusyId(orderId);
    setError(null);
    try {
      const { order } = await api.cancelOrder(orderId);
      setOrders((prev) => prev.map((o) => (o.orderId === orderId ? order : o)));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to cancel order');
    } finally {
      setBusyId(null);
    }
  };

  const handleOrderAgain = async (order: TrackedOrder) => {
    if (!order.lines || order.lines.length === 0) return;
    setBusyId(order.orderId);
    setError(null);
    try {
      for (let i = 0; i < order.lines.length; i++) {
        const line = order.lines[i];
        await api.addToCart({
          dishId: line.dishId,
          quantity: line.quantity,
          replaceCart: i === 0,
        });
      }
      onNavigate('/chat');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to reorder safely');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <main className="mx-auto max-w-4xl px-4 py-8 sm:px-6">
      <div className="flex items-baseline justify-between border-b border-[var(--steel-line)] pb-4">
        <div>
          <p className="font-mono-pass text-xs text-[var(--ink-muted)]">BILL SPIKE</p>
          <h1 className="font-display text-2xl text-[var(--ink)]">Past stubs & live tiffins</h1>
        </div>
        <button
          type="button"
          onClick={() => void loadOrders()}
          className="min-h-[40px] border border-[var(--ink)] bg-[var(--paper)] px-3 py-1.5 text-xs font-semibold cursor-pointer"
        >
          Refresh all
        </button>
      </div>

      {error && (
        <p role="alert" className="mt-4 border border-[var(--chilli)] bg-[var(--paper)] p-3 text-xs font-semibold text-[var(--chilli)]">
          {error}
        </p>
      )}

      {loading ? (
        <p className="py-12 text-center text-sm text-[var(--ink-muted)]">Loading order stubs…</p>
      ) : orders.length === 0 ? (
        <div className="mt-8 border border-[var(--steel-line)] bg-[var(--paper)] p-8 text-center">
          <p className="text-sm text-[var(--ink-muted)]">No stubs on the spike yet.</p>
          <button
            type="button"
            onClick={() => onNavigate('/chat')}
            className="mt-4 min-h-[44px] bg-[var(--ink)] px-5 py-2 text-sm font-semibold text-[var(--paper)] cursor-pointer"
          >
            Start an order
          </button>
        </div>
      ) : (
        <div className="mt-6 space-y-6">
          {orders.map((order) => (
            <article
              key={order.orderId}
              className="border border-[var(--steel-line)] bg-[var(--paper)] p-5"
            >
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--paper-rule)] pb-3">
                <div>
                  <span className="font-mono-pass text-xs text-[var(--ink-muted)]">
                    {order.restaurantId} · {order.status}
                  </span>
                  <h2 className="font-display text-lg text-[var(--ink)]">{order.orderId}</h2>
                </div>
                <div className="flex items-center gap-3">
                  <span className="font-mono-pass text-base font-semibold">
                    {formatRupees(order.totalPaise)}
                  </span>
                  <button
                    type="button"
                    disabled={busyId === order.orderId || order.lines.length === 0}
                    onClick={() => void handleOrderAgain(order)}
                    className="min-h-[40px] bg-[var(--ink)] px-4 py-1.5 text-xs font-semibold text-[var(--paper)] hover:opacity-90 disabled:opacity-50 cursor-pointer"
                  >
                    Order again
                  </button>
                </div>
              </div>

              <ul className="mt-3 space-y-1 text-sm">
                {order.lines.map((l) => (
                  <li key={l.dishId} className="flex justify-between font-mono-pass text-xs">
                    <span>
                      {l.quantity} × {l.name}
                    </span>
                    <span>{formatRupees(l.unitPricePaise * l.quantity)}</span>
                  </li>
                ))}
              </ul>

              <Tiffin
                order={order}
                busy={busyId === order.orderId}
                onRefresh={(id) => void handleRefresh(id)}
                onCancel={(id) => void handleCancel(id)}
              />
            </article>
          ))}
        </div>
      )}
    </main>
  );
}
