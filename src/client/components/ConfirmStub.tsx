import { useEffect, useState } from 'react';
import { formatRupees } from '../api.ts';
import type { OrderPreview } from '../types.ts';

interface ConfirmStubProps {
  preview: OrderPreview;
  onConfirm: (confirmAmountPaise?: number) => Promise<void>;
  onRefreshPreview: () => void;
  busy?: boolean;
}

export function ConfirmStub({ preview, onConfirm, onRefreshPreview, busy }: ConfirmStubProps) {
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [typedAmount, setTypedAmount] = useState('');
  const [tearing, setTearing] = useState(false);

  useEffect(() => {
    setTypedAmount('');
    setNowMs(Date.now());
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [preview.confirmationId]);

  const expiresMs = new Date(preview.expiresAt).getTime();
  const remainingSec = Math.max(0, Math.floor((expiresMs - nowMs) / 1000));
  const expired = remainingSec <= 0;

  const mins = String(Math.floor(remainingSec / 60)).padStart(2, '0');
  const secs = String(remainingSec % 60).padStart(2, '0');

  const expectedRupees = Math.round(preview.totalPaise / 100);
  const parsedTyped = Number(typedAmount.replace(/[,₹\s]/g, ''));
  const amountMatches =
    !preview.requiresAmountConfirmation ||
    (Number.isFinite(parsedTyped) && Math.round(parsedTyped * 100) === preview.totalPaise);

  const handleConfirm = async () => {
    if (expired || !amountMatches || busy) return;
    setTearing(true);
    try {
      await onConfirm(preview.requiresAmountConfirmation ? preview.totalPaise : undefined);
    } finally {
      setTearing(false);
    }
  };

  return (
    <section
      aria-label="Order confirmation stub"
      className={`mt-4 border border-[var(--steel-line)] bg-[var(--paper)] p-5 ${
        expired ? 'opacity-70' : ''
      } ${tearing ? 'anim-tear' : ''}`}
    >
      <div className="ticket-perforation mb-3 pt-3 flex items-center justify-between gap-2">
        <span className="font-mono-pass text-xs font-semibold uppercase text-[var(--ink)]">
          CONFIRMATION STUB
        </span>
        <span
          className={`font-mono-pass text-xs font-semibold ${
            expired ? 'text-[var(--chilli)]' : 'text-[var(--ink-muted)]'
          }`}
        >
          {expired ? 'EXPIRED' : `Valid ${mins}:${secs}`}
        </span>
      </div>

      <div className="space-y-1 text-xs text-[var(--ink-muted)]">
        <p>
          <span className="font-semibold text-[var(--ink)]">Kitchen:</span> {preview.restaurantName}
        </p>
        <p>
          <span className="font-semibold text-[var(--ink)]">Deliver to:</span> {preview.addressText}
        </p>
        <p className="font-mono-pass">
          ETA ~{preview.etaMinutes} min · {preview.constraints.diet.toUpperCase()}
          {preview.constraints.allergens.length > 0
            ? ` · NO ${preview.constraints.allergens.join(', ').toUpperCase()}`
            : ''}
        </p>
      </div>

      {expired ? (
        <div className="mt-4 border border-[var(--chilli)] p-3">
          <p className="text-xs font-semibold text-[var(--chilli)]">
            Prices may have changed. Preview again.
          </p>
          <button
            type="button"
            onClick={onRefreshPreview}
            disabled={busy}
            className="mt-2 w-full min-h-[44px] bg-[var(--ink)] px-4 py-2 text-sm font-semibold text-[var(--paper)] cursor-pointer"
          >
            Preview again
          </button>
        </div>
      ) : (
        <div className="mt-4">
          {preview.exceedsProfileBudget && preview.budgetWarning && (
            <p className="mb-3 border border-[var(--haldi)] bg-[var(--steel)] px-3 py-2 text-xs text-[var(--ink)]">
              Note: {preview.budgetWarning}
            </p>
          )}
          {preview.requiresAmountConfirmation && (
            <div className="mb-3 border border-[var(--haldi)] bg-[var(--paper)] p-3">
              <label
                htmlFor="confirm-amount-input"
                className="block text-xs font-semibold text-[var(--ink)]"
              >
                Order exceeds ₹2,000. Type exact total ({expectedRupees}) to unlock confirmation:
              </label>
              <input
                id="confirm-amount-input"
                type="text"
                inputMode="numeric"
                value={typedAmount}
                onChange={(e) => setTypedAmount(e.target.value)}
                placeholder={String(expectedRupees)}
                className="mt-2 w-full min-h-[40px] border border-[var(--ink)] bg-[var(--paper)] px-3 py-2 font-mono-pass text-sm text-[var(--ink)]"
              />
            </div>
          )}

          <button
            type="button"
            disabled={!amountMatches || busy}
            onClick={() => void handleConfirm()}
            className="w-full min-h-[44px] bg-[var(--leaf)] px-4 py-2.5 text-sm font-semibold text-[var(--paper)] hover:opacity-90 disabled:opacity-45 cursor-pointer"
          >
            {busy ? 'Confirming…' : `Confirm order, ${formatRupees(preview.totalPaise)}`}
          </button>
        </div>
      )}
    </section>
  );
}
