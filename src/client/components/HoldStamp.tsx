import type { BlockedHold } from '../types.ts';

interface HoldStampProps {
  hold: BlockedHold;
}

export function HoldStamp({ hold }: HoldStampProps) {
  return (
    <div
      role="status"
      className="anim-stamp my-3 border-2 border-[var(--chilli)] bg-[var(--paper)] p-3 text-[var(--ink)]"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <span className="font-mono-pass text-xs font-semibold tracking-wider text-[var(--chilli)] uppercase">
          HELD · {hold.code.replace(/_/g, ' ')}
        </span>
        {hold.dishId && (
          <span className="font-mono-pass text-xs text-[var(--ink-muted)]">
            Dish {hold.dishId}
          </span>
        )}
      </div>
      <p className="mt-1 text-sm font-semibold text-[var(--ink)]">{hold.reason}</p>
      <p className="mt-0.5 text-xs text-[var(--ink-muted)]">{hold.nextStep}</p>
    </div>
  );
}
