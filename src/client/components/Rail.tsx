import type { ToolChit as ToolChitData } from '../types.ts';
import { ToolChit } from './ToolChit.tsx';

interface RailProps {
  chits: ToolChitData[];
  pendingLabel?: string | null;
}

export function Rail({ chits, pendingLabel }: RailProps) {
  if (chits.length === 0 && !pendingLabel) return null;

  return (
    <div
      aria-label="Order rail tool trace"
      className="border-b border-[var(--steel-line)] pb-3 mb-4"
    >
      <div className="mb-2 flex items-center justify-between text-xs font-mono-pass text-[var(--ink-muted)]">
        <span>RAIL TRACE</span>
        <span>{chits.length} chit{chits.length === 1 ? '' : 's'}</span>
      </div>
      <div className="flex flex-wrap items-start gap-2">
        {chits.map((chit) => (
          <ToolChit key={chit.id} chit={chit} />
        ))}
        {pendingLabel && (
          <div className="min-h-[40px] border border-[var(--haldi)] bg-[var(--paper)] px-3 py-1.5 font-mono-pass text-xs text-[var(--ink)] flex items-center">
            {pendingLabel}
          </div>
        )}
      </div>
    </div>
  );
}
