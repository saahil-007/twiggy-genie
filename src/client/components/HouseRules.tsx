import { useState } from 'react';
import { AddressPicker, type VerifiedAddressValue } from './AddressPicker.tsx';
import type { City, Diet, UserProfile } from '../types.ts';

const CITIES: City[] = ['Bengaluru', 'Mumbai', 'Delhi', 'Hyderabad', 'Pune', 'Chennai'];
const DIETS: Array<{ value: Diet; label: string }> = [
  { value: 'veg', label: 'Vegetarian' },
  { value: 'jain', label: 'Jain (no onion/garlic/root veg)' },
  { value: 'eggetarian', label: 'Eggetarian' },
  { value: 'nonveg', label: 'Non-vegetarian' },
];
const COMMON_ALLERGENS = ['peanut', 'tree_nut', 'dairy', 'gluten', 'soy', 'egg', 'shellfish', 'sesame'];

interface HouseRulesProps {
  user: UserProfile;
  onSave: (patch: Partial<Omit<UserProfile, 'id' | 'email'>>) => Promise<void>;
}

export function HouseRules({ user, onSave }: HouseRulesProps) {
  const [name, setName] = useState(user.name);
  const [phone, setPhone] = useState(user.phone);
  const [city, setCity] = useState<City>(user.city);
  const [address, setAddress] = useState<VerifiedAddressValue>({
    addressText: user.addressText,
    lat: Number.isFinite(user.lat) ? user.lat : null,
    lng: Number.isFinite(user.lng) ? user.lng : null,
    city: user.city,
  });
  const [diet, setDiet] = useState<Diet>(user.diet);
  const [allergens, setAllergens] = useState<string[]>(user.allergens);
  const [customAllergen, setCustomAllergen] = useState('');
  const [budgetRupees, setBudgetRupees] = useState(
    user.budgetPaise ? String(Math.round(user.budgetPaise / 100)) : '',
  );
  const [saving, setSaving] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const toggleAllergen = (item: string) => {
    setAllergens((prev) =>
      prev.includes(item) ? prev.filter((a) => a !== item) : [...prev, item],
    );
  };

  const addCustom = () => {
    const clean = customAllergen.trim().toLowerCase();
    if (!clean) return;
    if (!allergens.includes(clean)) {
      setAllergens((prev) => [...prev, clean]);
    }
    setCustomAllergen('');
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setStatusMsg(null);
    setErrorMsg(null);
    try {
      const budgetNum = budgetRupees.trim() ? Number(budgetRupees.trim()) : null;
      await onSave({
        name: name.trim(),
        phone: phone.trim(),
        city,
        addressText: address.addressText.trim(),
        ...(address.lat !== null && address.lng !== null
          ? { lat: address.lat, lng: address.lng }
          : {}),
        diet,
        allergens,
        budgetPaise: budgetNum && Number.isFinite(budgetNum) && budgetNum > 0 ? Math.round(budgetNum * 100) : null,
      });
      setStatusMsg('House rules updated.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to save house rules');
    } finally {
      setSaving(false);
    }
  };

  return (
    <form
      onSubmit={(e) => void submit(e)}
      className="border border-[var(--steel-line)] bg-[var(--paper)] p-6"
    >
      <div className="border-b border-[var(--paper-rule)] pb-3">
        <p className="font-mono-pass text-xs text-[var(--ink-muted)]">HOUSE RULES TICKET</p>
        <h1 className="font-display text-2xl text-[var(--ink)]">Dietary & delivery standing rules</h1>
      </div>

      <div className="mt-5 grid gap-4 sm:grid-cols-2">
        <div>
          <label htmlFor="hr-name" className="block text-xs font-semibold text-[var(--ink)]">
            Name
          </label>
          <input
            id="hr-name"
            type="text"
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="mt-1 w-full min-h-[42px] border border-[var(--steel-line)] bg-[var(--paper)] px-3 py-2 text-sm"
          />
        </div>

        <div>
          <label htmlFor="hr-phone" className="block text-xs font-semibold text-[var(--ink)]">
            Phone
          </label>
          <input
            id="hr-phone"
            type="tel"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            className="mt-1 w-full min-h-[42px] border border-[var(--steel-line)] bg-[var(--paper)] px-3 py-2 text-sm font-mono-pass"
          />
        </div>

        <div>
          <label htmlFor="hr-city" className="block text-xs font-semibold text-[var(--ink)]">
            City
          </label>
          <select
            id="hr-city"
            value={city}
            onChange={(e) => setCity(e.target.value as City)}
            className="mt-1 w-full min-h-[42px] border border-[var(--steel-line)] bg-[var(--paper)] px-3 py-2 text-sm"
          >
            {CITIES.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label htmlFor="hr-budget" className="block text-xs font-semibold text-[var(--ink)]">
            Default soft budget (₹)
          </label>
          <input
            id="hr-budget"
            type="number"
            min={50}
            value={budgetRupees}
            onChange={(e) => setBudgetRupees(e.target.value)}
            placeholder="e.g. 350"
            className="mt-1 w-full min-h-[42px] border border-[var(--steel-line)] bg-[var(--paper)] px-3 py-2 text-sm font-mono-pass"
          />
        </div>
      </div>

      <div className="mt-4">
        <AddressPicker
          id="hr-address"
          city={city}
          value={address}
          onChange={setAddress}
          onCityDetected={setCity}
        />
      </div>

      <fieldset className="mt-5">
        <legend className="text-xs font-semibold text-[var(--ink)]">Dietary rule (server enforced)</legend>
        <div className="mt-2 grid gap-2 sm:grid-cols-2">
          {DIETS.map((d) => (
            <label
              key={d.value}
              className={`min-h-[44px] flex items-center gap-2.5 border px-3 py-2 text-sm cursor-pointer ${
                diet === d.value
                  ? 'border-[var(--ink)] bg-[var(--steel)] font-semibold'
                  : 'border-[var(--steel-line)] bg-[var(--paper)]'
              }`}
            >
              <input
                type="radio"
                name="diet"
                value={d.value}
                checked={diet === d.value}
                onChange={() => setDiet(d.value)}
              />
              <span>{d.label}</span>
            </label>
          ))}
        </div>
      </fieldset>

      <fieldset className="mt-5">
        <legend className="text-xs font-semibold text-[var(--ink)]">
          Excluded allergens (strict server block — session may only tighten, never loosen)
        </legend>
        <div className="mt-2 flex flex-wrap gap-2">
          {Array.from(new Set([...COMMON_ALLERGENS, ...allergens])).map((item) => {
            const active = allergens.includes(item);
            return (
              <button
                key={item}
                type="button"
                aria-pressed={active}
                onClick={() => toggleAllergen(item)}
                className={`min-h-[40px] px-3 py-1.5 font-mono-pass text-xs border cursor-pointer whitespace-nowrap ${
                  active
                    ? 'border-[var(--chilli)] bg-[var(--ink)] text-[var(--paper)]'
                    : 'border-[var(--steel-line)] bg-[var(--paper)] text-[var(--ink)]'
                }`}
              >
                {active ? `NO ${item.toUpperCase()}` : item}
              </button>
            );
          })}
        </div>

        <div className="mt-3 flex gap-2">
          <input
            type="text"
            value={customAllergen}
            onChange={(e) => setCustomAllergen(e.target.value)}
            placeholder="Add other allergen (e.g. mustard)"
            aria-label="Custom allergen"
            className="flex-1 min-h-[40px] border border-[var(--steel-line)] bg-[var(--paper)] px-3 py-1.5 text-xs"
          />
          <button
            type="button"
            onClick={addCustom}
            className="min-h-[40px] border border-[var(--ink)] px-3 py-1.5 text-xs font-semibold text-[var(--ink)] hover:bg-[var(--steel)] cursor-pointer"
          >
            Add
          </button>
        </div>
      </fieldset>

      {errorMsg && (
        <p role="alert" className="mt-4 border border-[var(--chilli)] p-3 text-xs font-semibold text-[var(--chilli)]">
          {errorMsg}
        </p>
      )}
      {statusMsg && (
        <p role="status" className="mt-4 border border-[var(--leaf)] p-3 text-xs font-semibold text-[var(--leaf)]">
          {statusMsg}
        </p>
      )}

      <div className="mt-5 flex justify-end">
        <button
          type="submit"
          disabled={saving}
          className="min-h-[44px] bg-[var(--ink)] px-6 py-2.5 text-sm font-semibold text-[var(--paper)] hover:opacity-90 disabled:opacity-50 cursor-pointer"
        >
          {saving ? 'Saving…' : 'Save house rules'}
        </button>
      </div>
    </form>
  );
}
