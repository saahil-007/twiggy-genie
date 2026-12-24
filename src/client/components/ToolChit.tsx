import { useState } from 'react';
import { ChevronDown, ChevronUp } from 'lucide-react';
import type { ToolChit as ToolChitData } from '../types.ts';

interface ToolChitProps {
  chit: ToolChitData;
}

export function ToolChit({ chit }: ToolChitProps) {
  const [flipped, setFlipped] = useState(false);

  return (
    <div className="anim-chit shrink-0">
      <button
        type="button"
        onClick={() => setFlipped((v) => !v)}
        aria-expanded={flipped}
        className={`min-h-[40px] px-3 py-1.5 text-left font-mono-pass text-xs border transition-colors cursor-pointer flex items-center gap-2 whitespace-nowrap ${
          chit.isError
            ? 'bg-[var(--paper)] border-[var(--chilli)] text-[var(--chilli)]'
            : 'bg-[var(--paper)] border-[var(--steel-line)] text-[var(--ink)] hover:border-[var(--ink)]'
        }`}
      >
        <span aria-hidden="true" className="text-[10px]">
          {chit.isError ? 'HELD' : 'OK'}
        </span>
        <span>{chit.label}</span>
        <span className="text-[var(--ink-muted)]">{chit.durationMs}ms</span>
        {flipped ? (
          <ChevronUp className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        ) : (
          <ChevronDown className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        )}
      </button>

      {flipped && (
        <div className="mt-1.5 w-80 max-w-[90vw] border border-[var(--steel-line)] bg-[var(--paper)] p-3 font-mono-pass text-xs text-[var(--ink)] shadow-sm">
          <div className="mb-1 flex items-center justify-between border-b border-[var(--paper-rule)] pb-1 font-semibold">
            <span>{chit.toolName}</span>
            <span>{chit.durationMs} ms</span>
          </div>
          <p className="mt-1 text-[11px] font-semibold text-[var(--ink-muted)]">Input</p>
          <pre className="mt-0.5 max-h-28 overflow-auto whitespace-pre-wrap break-all text-[11px]">
            {JSON.stringify(chit.input, null, 2)}
          </pre>
          <p className="mt-2 text-[11px] font-semibold text-[var(--ink-muted)]">Output</p>
          <pre className="mt-0.5 max-h-40 overflow-auto whitespace-pre-wrap break-all text-[11px]">
            {JSON.stringify(chit.output, null, 2)}
          </pre>
        </div>
      )}
    </div>
  );
}
