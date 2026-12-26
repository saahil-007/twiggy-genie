import { useCallback, useEffect, useState } from 'react';
import { Check, Copy, Plus, Search, Trash2 } from 'lucide-react';
import { api, ApiError, formatRupees } from '../api.ts';
import type { GroupOrderView, SearchResultRestaurant, UserProfile } from '../types.ts';

interface GroupOrderPageProps {
  shareCode: string;
  user: UserProfile | null;
  onNavigate: (path: string) => void;
}

export function GroupOrderPage({ shareCode, user, onNavigate }: GroupOrderPageProps) {
  const [group, setGroup] = useState<GroupOrderView | null>(null);
  const [restaurants, setRestaurants] = useState<SearchResultRestaurant[]>([]);
  const [guestName, setGuestName] = useState(() => (user?.name ? user.name : ''));
  const [guestKey] = useState(() =>
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? `gk_${crypto.randomUUID()}`
      : `gk_${Math.random().toString(36).slice(2)}${Date.now()}`,
  );
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<{ message: string; nextStep?: string } | null>(null);

  const loadGroupMenu = useCallback(
    async (searchText?: string) => {
      try {
        const res = await api.getGroupOrderMenu(shareCode, searchText);
        setGroup(res.group);
        setRestaurants(res.restaurants);
        setError(null);
      } catch (err) {
        setError({
          message: err instanceof ApiError ? err.message : 'Unable to load shared group link',
          nextStep: err instanceof ApiError ? err.nextStep : undefined,
        });
      } finally {
        setLoading(false);
      }
    },
    [shareCode],
  );

  useEffect(() => {
    void loadGroupMenu();
  }, [loadGroupMenu]);

  // Live poll shared link state every 3.5 seconds while open
  useEffect(() => {
    if (!group || group.status !== 'OPEN') return;
    const id = window.setInterval(() => {
      void api
        .getGroupOrder(shareCode)
        .then((res) => setGroup(res.group))
        .catch(() => {
          // Ignore transient poll issue
        });
    }, 3500);
    return () => window.clearInterval(id);
  }, [group?.status, shareCode]);

  const handleAdd = async (dishId: string, quantity: number) => {
    const cleanName = guestName.trim();
    if (!cleanName) {
      setError({ message: 'Enter your name first so the host knows whose dish this is.' });
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await api.addGroupOrderItem(shareCode, {
        guestName: cleanName,
        dishId,
        quantity,
        guestKey,
      });
      setGroup(res.group);
      if (restaurants.length > 1 && res.group.restaurantId) {
        void loadGroupMenu(query.trim() || undefined);
      }
    } catch (err) {
      setError({
        message: err instanceof ApiError ? err.message : 'Could not update group order',
        nextStep: err instanceof ApiError ? err.nextStep : undefined,
      });
    } finally {
      setBusy(false);
    }
  };

  const handleRemove = async (lineGuestName: string, dishId: string) => {
    setBusy(true);
    setError(null);
    try {
      const res = await api.addGroupOrderItem(shareCode, {
        guestName: lineGuestName,
        dishId,
        quantity: 0,
        guestKey,
      });
      setGroup(res.group);
    } catch (err) {
      setError({
        message: err instanceof ApiError ? err.message : 'Could not remove item',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleHostImport = async () => {
    setBusy(true);
    setError(null);
    try {
      await api.importGroupOrder(shareCode);
      onNavigate('/chat');
    } catch (err) {
      setError({
        message: err instanceof ApiError ? err.message : 'Unable to import group order into your ticket',
        nextStep: err instanceof ApiError ? err.nextStep : undefined,
      });
    } finally {
      setBusy(false);
    }
  };

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Ignore clipboard failures
    }
  };

  if (loading) {
    return (
      <main className="mx-auto max-w-4xl px-4 py-12 text-center">
        <p className="font-mono-pass text-xs text-[var(--ink-muted)]">LOADING GROUP PASS…</p>
      </main>
    );
  }

  if (!group) {
    return (
      <main className="mx-auto max-w-md px-4 py-12 text-center">
        <div className="border border-[var(--steel-line)] bg-[var(--paper)] p-6">
          <p className="font-mono-pass text-xs text-[var(--chilli)]">GROUP LINK UNAVAILABLE</p>
          <p className="mt-2 text-sm text-[var(--ink)]">{error?.message ?? 'Group order not found.'}</p>
          <button
            type="button"
            onClick={() => onNavigate('/')}
            className="mt-4 min-h-[44px] bg-[var(--ink)] px-5 py-2 text-sm font-semibold text-[var(--paper)] cursor-pointer"
          >
            Back to Pass
          </button>
        </div>
      </main>
    );
  }

  return (
    <main className="mx-auto max-w-6xl px-4 py-6 sm:px-6">
      <div className="border-b border-[var(--steel-line)] pb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="font-mono-pass text-xs text-[var(--ink-muted)]">
            SHARED GROUP PASS · {group.city.toUpperCase()} · {group.diet.toUpperCase()}
            {group.allergens.length > 0 ? ` · NO ${group.allergens.join(', ').toUpperCase()}` : ''}
          </p>
          <h1 className="font-display text-2xl text-[var(--ink)]">{group.title}</h1>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void handleCopy()}
            className="min-h-[40px] border border-[var(--ink)] bg-[var(--paper)] px-3.5 py-1.5 text-xs font-semibold text-[var(--ink)] cursor-pointer flex items-center gap-1.5"
          >
            {copied ? <Check className="h-3.5 w-3.5 text-[var(--leaf)]" /> : <Copy className="h-3.5 w-3.5" />}
            <span>{copied ? 'Link copied' : 'Copy invite link'}</span>
          </button>

          {user && group.lines.length > 0 && group.status === 'OPEN' && (
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleHostImport()}
              className="min-h-[40px] bg-[var(--ink)] px-4 py-1.5 text-xs font-semibold text-[var(--paper)] cursor-pointer"
            >
              Import to my ticket & checkout
            </button>
          )}
        </div>
      </div>

      {error && (
        <div role="alert" className="mt-4 border border-[var(--chilli)] bg-[var(--paper)] p-3 text-xs text-[var(--chilli)]">
          <p className="font-semibold">{error.message}</p>
          {error.nextStep && <p className="mt-0.5 text-[var(--ink-muted)]">{error.nextStep}</p>}
        </div>
      )}

      <div className="mt-6 grid gap-8 lg:grid-cols-12 items-start">
        {/* Left: Friend Menu Picker */}
        <section className="lg:col-span-7 border border-[var(--steel-line)] bg-[var(--paper)] p-5">
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="group-guest-name" className="block font-mono-pass text-[11px] font-semibold text-[var(--ink-muted)]">
                YOUR NAME
              </label>
              <input
                id="group-guest-name"
                type="text"
                value={guestName}
                onChange={(e) => setGuestName(e.target.value)}
                placeholder="e.g. Aarav"
                maxLength={40}
                className="mt-1 w-full min-h-[42px] border border-[var(--ink)] bg-[var(--paper)] px-3 py-2 text-sm text-[var(--ink)]"
              />
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                void loadGroupMenu(query.trim() || undefined);
              }}
              className="flex flex-col justify-end"
            >
              <label htmlFor="group-dish-search" className="block font-mono-pass text-[11px] font-semibold text-[var(--ink-muted)]">
                FILTER SAFE DISHES
              </label>
              <div className="mt-1 flex gap-2">
                <input
                  id="group-dish-search"
                  type="text"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="dosa, paneer, biryani…"
                  className="flex-1 min-w-0 min-h-[42px] border border-[var(--steel-line)] bg-[var(--paper)] px-3 py-2 text-sm"
                />
                <button
                  type="submit"
                  aria-label="Filter group dishes"
                  className="min-h-[42px] bg-[var(--ink)] px-3.5 text-xs font-semibold text-[var(--paper)] cursor-pointer flex items-center"
                >
                  <Search className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
            </form>
          </div>

          <p className="mt-3 font-mono-pass text-[11px] text-[var(--leaf)]">
            Server guardrails active: only {group.diet} dishes
            {group.allergens.length > 0 ? ` without ${group.allergens.join(', ')}` : ''} from open {group.city} kitchens can be added.
          </p>

          <div className="mt-4 space-y-5 max-h-[540px] overflow-y-auto pr-1">
            {restaurants.map((entry) => (
              <div key={entry.restaurant.id} className="border-t border-[var(--paper-rule)] pt-4">
                <div className="flex items-baseline justify-between gap-2">
                  <h2 className="font-display text-base text-[var(--ink)]">{entry.restaurant.name}</h2>
                  <span className="font-mono-pass text-xs text-[var(--ink-muted)]">
                    {entry.restaurant.cuisine} · ★ {entry.restaurant.rating.toFixed(1)} · {entry.restaurant.etaMinutes} min
                  </span>
                </div>

                <ul className="mt-2 divide-y divide-[var(--paper-rule)]">
                  {entry.dishes.map((dish) => (
                    <li key={dish.id} className="flex items-center justify-between gap-3 py-2 text-xs">
                      <div className="min-w-0 flex-1">
                        <p className="font-semibold text-[var(--ink)] truncate">{dish.name}</p>
                        <p className="font-mono-pass text-[var(--ink-muted)]">
                          {formatRupees(dish.pricePaise)} · {dish.jainFriendly ? 'Jain' : dish.vegType} · spice {dish.spiceLevel}/5
                        </p>
                      </div>
                      <button
                        type="button"
                        disabled={busy || group.status !== 'OPEN'}
                        onClick={() => void handleAdd(dish.id, 1)}
                        className="min-h-[36px] bg-[var(--ink)] px-3 py-1 text-xs font-semibold text-[var(--paper)] hover:opacity-90 disabled:opacity-45 cursor-pointer flex items-center gap-1 whitespace-nowrap"
                      >
                        <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Add</span>
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            ))}

            {restaurants.length === 0 && (
              <p className="py-8 text-center text-xs text-[var(--ink-muted)]">
                No matching open kitchens or safe dishes found right now in {group.city}.
              </p>
            )}
          </div>
        </section>

        {/* Right: Live Group Ticket */}
        <aside className="lg:col-span-5 border border-[var(--steel-line)] bg-[var(--paper)] p-5">
          <div className="flex items-baseline justify-between border-b border-[var(--paper-rule)] pb-3">
            <h2 className="font-display text-lg text-[var(--ink)]">Table Ticket</h2>
            <span className="font-mono-pass text-xs text-[var(--ink-muted)]">
              {group.status} · {group.lines.length} line{group.lines.length === 1 ? '' : 's'}
            </span>
          </div>

          {group.restaurantName && (
            <p className="mt-3 text-xs font-semibold text-[var(--ink-muted)]">
              Kitchen locked: {group.restaurantName}
            </p>
          )}

          {group.lines.length === 0 ? (
            <p className="py-10 text-center text-sm text-[var(--ink-muted)]">
              No dishes added yet. Enter your name and add from the menu!
            </p>
          ) : (
            <ul className="mt-3 divide-y divide-[var(--paper-rule)]">
              {group.lines.map((line) => (
                <li
                  key={`${line.guestName}-${line.dishId}`}
                  className="flex items-center justify-between gap-3 py-2.5 text-xs"
                >
                  <div className="min-w-0 flex-1">
                    <p className="font-semibold text-[var(--ink)] truncate">
                      {line.dishName} × {line.quantity}
                    </p>
                    <p className="font-mono-pass text-[var(--ink-muted)]">
                      Added by {line.guestName} · {line.jainFriendly ? 'Jain' : line.vegType}
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span className="font-mono-pass font-semibold text-[var(--ink)]">
                      {formatRupees(line.lineTotalPaise)}
                    </span>
                    {group.status === 'OPEN' && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleRemove(line.guestName, line.dishId)}
                        aria-label={`Remove ${line.dishName} for ${line.guestName}`}
                        className="min-h-[32px] min-w-[32px] border border-[var(--steel-line)] flex items-center justify-center text-[var(--chilli)] cursor-pointer"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}

          <div className="mt-4 flex items-baseline justify-between border-t border-[var(--ink)] pt-3">
            <span className="text-sm font-semibold text-[var(--ink)]">Group total</span>
            <span className="font-display text-2xl font-mono-pass text-[var(--ink)]">
              {formatRupees(group.totalPaise)}
            </span>
          </div>
        </aside>
      </div>
    </main>
  );
}
