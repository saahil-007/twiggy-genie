import type { GenieOption } from '../types.ts';

interface OptionRowProps {
  option: GenieOption;
  onAdd: (option: GenieOption) => void;
  disabled?: boolean;
}

function dietTextMark(option: GenieOption): string {
  if (option.jainFriendly) return 'JAIN / VEG';
  if (option.vegType === 'veg') return 'VEG';
  if (option.vegType === 'egg') return 'EGG';
  return 'NON-VEG';
}

export function OptionRow({ option, onAdd, disabled }: OptionRowProps) {
  return (
    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-[var(--steel-line)] py-3">
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline gap-2.5">
          <span className="font-mono-pass text-sm font-semibold text-[var(--ink)]">
            {option.index}.
          </span>
          <span className="font-semibold text-[var(--ink)] truncate">
            {option.dishName}
          </span>
          <span
            className={`font-mono-pass text-xs font-semibold whitespace-nowrap ${
              option.vegType === 'veg' ? 'text-[var(--leaf)]' : 'text-[var(--ink-muted)]'
            }`}
          >
            {dietTextMark(option)}
          </span>
        </div>
        <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[var(--ink-muted)] pl-6">
          <span>{option.restaurantName}</span>
          <span aria-hidden="true">·</span>
          <span>{option.whyFits}</span>
        </div>
      </div>

      <div className="flex items-center justify-between sm:justify-end gap-4 pl-6 sm:pl-0 shrink-0">
        <div className="text-right font-mono-pass text-sm">
          <span className="font-semibold text-[var(--ink)]">₹{Math.round(option.priceRupees)}</span>
          <span className="mx-2 text-[var(--ink-muted)]">/</span>
          <span className="text-[var(--ink-muted)]">{option.etaMinutes} min</span>
        </div>

        <button
          type="button"
          disabled={disabled}
          onClick={() => onAdd(option)}
          className="min-h-[40px] px-4 py-2 text-xs font-semibold bg-[var(--ink)] text-[var(--paper)] hover:opacity-90 disabled:opacity-50 cursor-pointer whitespace-nowrap shrink-0"
        >
          Add #{option.index}
        </button>
      </div>
    </div>
  );
}
