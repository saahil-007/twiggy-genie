import { useState } from 'react';
import { Check, Copy, ExternalLink, Minus, Plus, Users } from 'lucide-react';
import { formatRupees } from '../api.ts';
import type { CartView } from '../types.ts';

interface TicketProps {
  cart: CartView;
  maxPriceRupees?: number | null;
  onSetQuantity: (dishId: string, quantity: number) => void;
  onPreview: () => void;
  busy?: boolean;
  hasActivePreview?: boolean;
  groupShareCode?: string | null;
  groupBusy?: boolean;
  onCreateGroup?: () => void;
  onImportGroup?: () => void;
  onOpenGroup?: () => void;
}

export function Ticket({
  cart,
  maxPriceRupees,
  onSetQuantity,
  onPreview,
  busy,
  hasActivePreview,
  groupShareCode,
  groupBusy,
  onCreateGroup,
  onImportGroup,
  onOpenGroup,
}: TicketProps) {
  const [copiedGroup, setCopiedGroup] = useState(false);

  const rulesParts: string[] = [cart.constraints.diet.toUpperCase()];
  if (cart.constraints.allergens.length > 0) {
    rulesParts.push(`NO ${cart.constraints.allergens.map((a) => a.toUpperCase()).join(', ')}`);
  }
  if (maxPriceRupees) {
    rulesParts.push(`UNDER ₹${Math.round(maxPriceRupees)}`);
  }

  const sharePath = groupShareCode ? `/group/${groupShareCode}` : null;
  const fullShareUrl =
    sharePath && typeof window !== 'undefined' ? `${window.location.origin}${sharePath}` : sharePath;

  const copyShareUrl = async () => {
    if (!fullShareUrl) return;
    try {
      await navigator.clipboard.writeText(fullShareUrl);
      setCopiedGroup(true);
      window.setTimeout(() => setCopiedGroup(false), 1800);
    } catch {
      // Clipboard blocked in non-HTTPS test context
    }
  };

  return (
    <section aria-label="Cart ticket" className="w-full">
      {/* Steel rail pins */}
      <div className="flex items-center justify-between px-8" aria-hidden="true">
        <div className="h-3 w-2 border border-[var(--ink)] bg-[var(--steel)]" />
        <span className="font-mono-pass text-[10px] tracking-widest text-[var(--ink-muted)]">
          PASS RAIL
        </span>
        <div className="h-3 w-2 border border-[var(--ink)] bg-[var(--steel)]" />
      </div>

      <div className="border border-[var(--steel-line)] border-b-0 bg-[var(--paper)] p-5">
        <div className="flex items-baseline justify-between gap-2 border-b border-[var(--paper-rule)] pb-3">
          <h2 className="font-display text-lg text-[var(--ink)]">Ticket</h2>
          <span className="font-mono-pass text-xs text-[var(--ink-muted)]">
            {cart.lines.length} item{cart.lines.length === 1 ? '' : 's'}
          </span>
        </div>

        <p className="mt-3 border-b border-[var(--paper-rule)] pb-3 font-mono-pass text-xs font-semibold text-[var(--leaf)]">
          {rulesParts.join(' · ')}
        </p>

        {cart.lines.length === 0 ? (
          <p className="py-8 text-center text-sm text-[var(--ink-muted)]">
            Nothing on the ticket yet.
          </p>
        ) : (
          <div className="mt-3">
            {cart.restaurantName && (
              <p className="mb-2 text-xs font-semibold text-[var(--ink-muted)]">
                Kitchen: {cart.restaurantName}
              </p>
            )}
            <ul className="divide-y divide-[var(--paper-rule)]">
              {cart.lines.map((line) => (
                <li
                  key={line.dishId}
                  className="anim-line flex items-center justify-between gap-3 py-2.5"
                >
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-semibold text-[var(--ink)] truncate">
                      {line.name}
                    </p>
                    <p className="font-mono-pass text-xs text-[var(--ink-muted)]">
                      {formatRupees(line.unitPricePaise)} × {line.quantity}
                      {line.jainFriendly ? ' · Jain' : ` · ${line.vegType}`}
                    </p>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <div className="flex items-center border border-[var(--steel-line)]">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => onSetQuantity(line.dishId, Math.max(0, line.quantity - 1))}
                        aria-label={`Decrease quantity for ${line.name}`}
                        className="min-h-[36px] min-w-[36px] flex items-center justify-center hover:bg-[var(--steel)] disabled:opacity-50 cursor-pointer"
                      >
                        <Minus className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                      <span className="min-w-[24px] text-center font-mono-pass text-xs font-semibold">
                        {line.quantity}
                      </span>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => onSetQuantity(line.dishId, line.quantity + 1)}
                        aria-label={`Increase quantity for ${line.name}`}
                        className="min-h-[36px] min-w-[36px] flex items-center justify-center hover:bg-[var(--steel)] disabled:opacity-50 cursor-pointer"
                      >
                        <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </div>

                    <span className="min-w-[60px] text-right font-mono-pass text-sm font-semibold text-[var(--ink)]">
                      {formatRupees(line.lineTotalPaise)}
                    </span>
                  </div>
                </li>
              ))}
            </ul>

            <div className="mt-4 flex items-baseline justify-between border-t border-[var(--ink)] pt-3">
              <span className="text-sm font-semibold text-[var(--ink)]">Server total</span>
              <span className="font-display text-2xl font-mono-pass text-[var(--ink)]">
                {formatRupees(cart.totalPaise)}
              </span>
            </div>

            {!hasActivePreview && (
              <button
                type="button"
                disabled={busy}
                onClick={onPreview}
                className="mt-4 w-full min-h-[44px] bg-[var(--ink)] px-4 py-2.5 text-sm font-semibold text-[var(--paper)] hover:opacity-90 disabled:opacity-50 cursor-pointer"
              >
                {busy ? 'Preparing preview…' : 'Preview order'}
              </button>
            )}
          </div>
        )}

        {(onCreateGroup || groupShareCode) && (
          <div className="mt-4 border-t border-[var(--paper-rule)] pt-3">
            {!groupShareCode ? (
              <button
                type="button"
                disabled={groupBusy || busy}
                onClick={onCreateGroup}
                className="w-full min-h-[40px] border border-[var(--ink)] bg-[var(--paper)] px-3 py-1.5 text-xs font-semibold text-[var(--ink)] hover:bg-[var(--steel)] flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Users className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{groupBusy ? 'Creating group link…' : 'Start group order link'}</span>
              </button>
            ) : (
              <div className="space-y-2">
                <p className="font-mono-pass text-[11px] font-semibold text-[var(--ink-muted)]">
                  GROUP LINK ACTIVE · SAME DIET & ALLERGEN RULES APPLY
                </p>
                <div className="flex items-center gap-1.5">
                  <input
                    type="text"
                    readOnly
                    value={fullShareUrl ?? ''}
                    aria-label="Shareable group order link"
                    className="flex-1 min-w-0 min-h-[34px] border border-[var(--steel-line)] bg-[var(--steel)] px-2 font-mono-pass text-[11px] text-[var(--ink)]"
                  />
                  <button
                    type="button"
                    onClick={() => void copyShareUrl()}
                    aria-label="Copy group order link"
                    className="min-h-[34px] border border-[var(--ink)] px-2.5 text-xs font-semibold text-[var(--ink)] cursor-pointer flex items-center gap-1"
                  >
                    {copiedGroup ? (
                      <Check className="h-3.5 w-3.5 text-[var(--leaf)]" aria-hidden="true" />
                    ) : (
                      <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                    )}
                  </button>
                  {onOpenGroup && (
                    <button
                      type="button"
                      onClick={onOpenGroup}
                      aria-label="Open group order page"
                      className="min-h-[34px] border border-[var(--ink)] px-2.5 text-xs font-semibold text-[var(--ink)] cursor-pointer flex items-center gap-1"
                    >
                      <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  )}
                </div>
                {onImportGroup && (
                  <button
                    type="button"
                    disabled={groupBusy || busy}
                    onClick={onImportGroup}
                    className="w-full min-h-[38px] bg-[var(--ink)] px-3 py-1.5 text-xs font-semibold text-[var(--paper)] hover:opacity-90 cursor-pointer"
                  >
                    {groupBusy ? 'Syncing…' : 'Sync friends’ items to my ticket'}
                  </button>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      <div className="ticket-sawtooth" aria-hidden="true" />
    </section>
  );
}
