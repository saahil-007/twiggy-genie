import { useState } from 'react';
import { HoldStamp } from '../components/HoldStamp.tsx';
import { OptionRow } from '../components/OptionRow.tsx';
import { Rail } from '../components/Rail.tsx';
import type { ToolChit, UserProfile } from '../types.ts';

interface LandingPageProps {
  user: UserProfile | null;
  onNavigate: (path: string) => void;
}

const SAMPLE_CHITS: ToolChit[] = [
  {
    id: 'sample-search',
    toolName: 'search_restaurants',
    label: 'search: 3 kitchens, 5 fit',
    input: { veg: true, max_price: 300, max_eta_min: 30, spice: 3, exclude_allergens: ['peanut'] },
    output: { count: 3, open_only: true, scrubbed_descriptions: true },
    isError: false,
    durationMs: 42,
  },
  {
    id: 'sample-add',
    toolName: 'add_to_cart',
    label: 'add_to_cart: ALLERGEN_BLOCKED',
    input: { dish_id: 'D0044', quantity: 1 },
    output: { error: { code: 'ALLERGEN_BLOCKED', message: 'Peanut Chutney Bowl contains peanut' } },
    isError: true,
    errorCode: 'ALLERGEN_BLOCKED',
    durationMs: 18,
  },
];

export function LandingPage({ user, onNavigate }: LandingPageProps) {
  const [sampleQty, setSampleQty] = useState(1);

  return (
    <main className="mx-auto max-w-6xl px-4 py-8 sm:px-6 sm:py-12">
      <div className="grid gap-8 lg:grid-cols-12 items-start">
        <div className="lg:col-span-7">
          <p className="font-mono-pass text-xs text-[var(--ink-muted)]">
            SAMPLE PASS · SIX INDIAN CITIES · MCP /mcp
          </p>
          <h1 className="mt-2 font-display text-3xl sm:text-5xl text-[var(--ink)] text-balance">
            Everything the ordering agent does leaves paper.
          </h1>
          <p className="mt-4 max-w-xl text-base text-[var(--ink-muted)]">
            Genie searches open kitchens across Bengaluru, Mumbai, Delhi, Hyderabad, Pune, and Chennai through the MCP server. Every dish is checked by server rules at add, preview, and place—and Genie never holds the place-order tool.
          </p>

          <div className="mt-6">
            <button
              type="button"
              onClick={() => onNavigate(user ? '/chat' : '/signup')}
              className="min-h-[48px] bg-[var(--ink)] px-7 py-3 text-base font-semibold text-[var(--paper)] hover:opacity-90 cursor-pointer"
            >
              Order something
            </button>
          </div>

          <div className="mt-10 border-t border-[var(--steel-line)] pt-6">
            <p className="text-right font-semibold text-[var(--ink)]">
              something spicy under ₹300 in 30 minutes, no peanuts, I’m vegetarian
            </p>
            <div className="mt-4">
              <Rail chits={SAMPLE_CHITS} />
              <p className="text-sm text-[var(--ink)]">
                Sample pass: two open kitchens match your rules. Peanut dishes stay stamped off your ticket.
              </p>
              <HoldStamp
                hold={{
                  dishId: 'D0044',
                  code: 'ALLERGEN_BLOCKED',
                  reason: 'Peanut Chutney Bowl contains peanut (blocked by house rules)',
                  nextStep: 'Try Paneer 65 or Mysore Masala Dosa instead.',
                }}
              />
              <OptionRow
                option={{
                  index: 1,
                  restaurantId: 'R001',
                  restaurantName: 'Sample Kitchen',
                  dishId: 'D0001',
                  dishName: 'Paneer 65 (Sample)',
                  vegType: 'veg',
                  jainFriendly: false,
                  priceRupees: 240,
                  etaMinutes: 26,
                  spiceLevel: 4,
                  whyFits: 'Veg · spice 4/5 · no peanut',
                }}
                onAdd={() => setSampleQty((q) => q + 1)}
              />
            </div>
          </div>
        </div>

        {/* Sample hanging ticket */}
        <aside aria-label="Sample ticket preview" className="lg:col-span-5">
          <div className="flex items-center justify-between px-8" aria-hidden="true">
            <div className="h-3 w-2 border border-[var(--ink)] bg-[var(--steel)]" />
            <span className="font-mono-pass text-[10px] tracking-widest text-[var(--ink-muted)]">
              SAMPLE PASS
            </span>
            <div className="h-3 w-2 border border-[var(--ink)] bg-[var(--steel)]" />
          </div>

          <div className="border border-[var(--steel-line)] border-b-0 bg-[var(--paper)] p-5">
            <div className="flex items-baseline justify-between border-b border-[var(--paper-rule)] pb-3">
              <h2 className="font-display text-lg">Sample Ticket</h2>
              <span className="font-mono-pass text-xs text-[var(--ink-muted)]">NOT A REAL ORDER</span>
            </div>
            <p className="mt-3 border-b border-[var(--paper-rule)] pb-3 font-mono-pass text-xs font-semibold text-[var(--leaf)]">
              VEG · NO PEANUTS · UNDER ₹300
            </p>
            <div className="mt-3 flex items-baseline justify-between text-sm">
              <div>
                <p className="font-semibold text-[var(--ink)]">{sampleQty} × Paneer 65 (Sample)</p>
                <p className="font-mono-pass text-xs text-[var(--ink-muted)]">no peanuts checked</p>
              </div>
              <span className="font-mono-pass font-semibold">₹{sampleQty * 240}</span>
            </div>
            <div className="mt-4 flex items-baseline justify-between border-t border-[var(--ink)] pt-3">
              <span className="text-sm font-semibold">Sample total</span>
              <span className="font-display text-2xl font-mono-pass">₹{sampleQty * 240}</span>
            </div>
          </div>
          <div className="ticket-sawtooth" aria-hidden="true" />
        </aside>
      </div>
    </main>
  );
}
