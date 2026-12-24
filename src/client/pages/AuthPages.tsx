import { useState } from 'react';
import { api, ApiError } from '../api.ts';
import type { City, Diet, UserProfile } from '../types.ts';

const CITIES: City[] = ['Bengaluru', 'Mumbai', 'Delhi', 'Hyderabad', 'Pune', 'Chennai'];
const DIETS: Array<{ value: Diet; label: string }> = [
  { value: 'veg', label: 'Vegetarian' },
  { value: 'jain', label: 'Jain' },
  { value: 'eggetarian', label: 'Eggetarian' },
  { value: 'nonveg', label: 'Non-vegetarian' },
];
const ALLERGENS = ['peanut', 'tree_nut', 'dairy', 'gluten', 'soy', 'egg', 'shellfish'];

interface AuthSuccess {
  token: string;
  user: UserProfile;
}

export function LoginPage({
  onSuccess,
  onNavigate,
}: {
  onSuccess: (res: AuthSuccess) => void;
  onNavigate: (path: string) => void;
}) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await api.login({ email: email.trim(), password });
      onSuccess(res);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to sign in');
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="mx-auto max-w-md px-4 py-10">
      <div className="border border-[var(--steel-line)] bg-[var(--paper)] p-6">
        <p className="font-mono-pass text-xs text-[var(--ink-muted)]">KITCHEN PASS SIGN IN</p>
        <h1 className="mt-1 font-display text-2xl text-[var(--ink)]">Open your pass</h1>

        <form onSubmit={(e) => void submit(e)} className="mt-5 space-y-4">
          <div>
            <label htmlFor="login-email" className="block text-xs font-semibold">
              Email
            </label>
            <input
              id="login-email"
              type="email"
              required
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="mt-1 w-full min-h-[42px] border border-[var(--steel-line)] bg-[var(--paper)] px-3 py-2 text-sm"
            />
          </div>

          <div>
            <label htmlFor="login-password" className="block text-xs font-semibold">
              Password
            </label>
            <input
              id="login-password"
              type="password"
              required
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="mt-1 w-full min-h-[42px] border border-[var(--steel-line)] bg-[var(--paper)] px-3 py-2 text-sm"
            />
          </div>

          {error && (
            <p role="alert" className="border border-[var(--chilli)] p-3 text-xs font-semibold text-[var(--chilli)]">
              {error}
            </p>
          )}

          <button
            type="submit"
            disabled={busy}
            className="w-full min-h-[44px] bg-[var(--ink)] px-4 py-2.5 text-sm font-semibold text-[var(--paper)] hover:opacity-90 disabled:opacity-50 cursor-pointer"
          >
            {busy ? 'Signing in…' : 'Sign in'}
          </button>
        </form>

        <p className="mt-5 border-t border-[var(--paper-rule)] pt-4 text-xs text-[var(--ink-muted)]">
          New to Twiggy Genie?{' '}
          <a
            href="/signup"
            onClick={(e) => {
              e.preventDefault();
              onNavigate('/signup');
            }}
            className="font-semibold text-[var(--ink)] underline underline-offset-2"
          >
            Create a kitchen pass
          </a>
        </p>
      </div>
    </main>
  );
}

export function SignupPage({
  onSuccess,
  onNavigate,
}: {
  onSuccess: (res: AuthSuccess) => void;
  onNavigate: (path: string) => void;
}) {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [city, setCity] = useState<City>('Bengaluru');
  const [addressText, setAddressText] = useState('');
  const [diet, setDiet] = useState<Diet>('veg');
  const [allergens, setAllergens] = useState<string[]>(['peanut']);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const toggleAllergen = (a: string) => {
    setAllergens((prev) => (prev.includes(a) ? prev.filter((x) => x !== a) : [...prev, a]));
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await api.signup({
        name: name.trim(),
        email: email.trim(),
        password,
        city,
        addressText: addressText.trim(),
        diet,
        allergens,
      });
      onSuccess(res);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to create pass');
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="mx-auto max-w-lg px-4 py-10">
      <div className="border border-[var(--steel-line)] bg-[var(--paper)] p-6">
        <p className="font-mono-pass text-xs text-[var(--ink-muted)]">NEW HOUSE RULES TICKET</p>
        <h1 className="mt-1 font-display text-2xl text-[var(--ink)]">Create your Kitchen Pass</h1>

        <form onSubmit={(e) => void submit(e)} className="mt-5 space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="su-name" className="block text-xs font-semibold">
                Name
              </label>
              <input
                id="su-name"
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="mt-1 w-full min-h-[42px] border border-[var(--steel-line)] bg-[var(--paper)] px-3 py-2 text-sm"
              />
            </div>

            <div>
              <label htmlFor="su-city" className="block text-xs font-semibold">
                City
              </label>
              <select
                id="su-city"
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
          </div>

          <div>
            <label htmlFor="su-email" className="block text-xs font-semibold">
              Email
            </label>
            <input
              id="su-email"
              type="email"
              required
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="mt-1 w-full min-h-[42px] border border-[var(--steel-line)] bg-[var(--paper)] px-3 py-2 text-sm"
            />
          </div>

          <div>
            <label htmlFor="su-password" className="block text-xs font-semibold">
              Password (minimum 8 characters)
            </label>
            <input
              id="su-password"
              type="password"
              required
              minLength={8}
              autoComplete="new-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="mt-1 w-full min-h-[42px] border border-[var(--steel-line)] bg-[var(--paper)] px-3 py-2 text-sm"
            />
          </div>

          <div>
            <label htmlFor="su-address" className="block text-xs font-semibold">
              Delivery address
            </label>
            <input
              id="su-address"
              type="text"
              required
              minLength={3}
              placeholder="e.g. Indiranagar 100 Feet Road"
              value={addressText}
              onChange={(e) => setAddressText(e.target.value)}
              className="mt-1 w-full min-h-[42px] border border-[var(--steel-line)] bg-[var(--paper)] px-3 py-2 text-sm"
            />
          </div>

          <fieldset>
            <legend className="text-xs font-semibold">Diet rule</legend>
            <div className="mt-1.5 grid grid-cols-2 gap-2">
              {DIETS.map((d) => (
                <label
                  key={d.value}
                  className={`min-h-[40px] flex items-center gap-2 border px-3 py-1.5 text-xs cursor-pointer ${
                    diet === d.value
                      ? 'border-[var(--ink)] bg-[var(--steel)] font-semibold'
                      : 'border-[var(--steel-line)]'
                  }`}
                >
                  <input
                    type="radio"
                    name="signup-diet"
                    value={d.value}
                    checked={diet === d.value}
                    onChange={() => setDiet(d.value)}
                  />
                  <span>{d.label}</span>
                </label>
              ))}
            </div>
          </fieldset>

          <fieldset>
            <legend className="text-xs font-semibold">Allergen exclusions</legend>
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              {ALLERGENS.map((a) => {
                const active = allergens.includes(a);
                return (
                  <button
                    key={a}
                    type="button"
                    aria-pressed={active}
                    onClick={() => toggleAllergen(a)}
                    className={`min-h-[36px] border px-2.5 py-1 font-mono-pass text-xs cursor-pointer ${
                      active
                        ? 'border-[var(--chilli)] bg-[var(--ink)] text-[var(--paper)]'
                        : 'border-[var(--steel-line)] text-[var(--ink)]'
                    }`}
                  >
                    {active ? `NO ${a.toUpperCase()}` : a}
                  </button>
                );
              })}
            </div>
          </fieldset>

          {error && (
            <p role="alert" className="border border-[var(--chilli)] p-3 text-xs font-semibold text-[var(--chilli)]">
              {error}
            </p>
          )}

          <button
            type="submit"
            disabled={busy}
            className="w-full min-h-[44px] bg-[var(--ink)] px-4 py-2.5 text-sm font-semibold text-[var(--paper)] hover:opacity-90 disabled:opacity-50 cursor-pointer"
          >
            {busy ? 'Creating pass…' : 'Create Kitchen Pass'}
          </button>
        </form>

        <p className="mt-5 border-t border-[var(--paper-rule)] pt-4 text-xs text-[var(--ink-muted)]">
          Already have a pass?{' '}
          <a
            href="/login"
            onClick={(e) => {
              e.preventDefault();
              onNavigate('/login');
            }}
            className="font-semibold text-[var(--ink)] underline underline-offset-2"
          >
            Sign in
          </a>
        </p>
      </div>
    </main>
  );
}
