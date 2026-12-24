import { api } from '../api.ts';
import { HouseRules } from '../components/HouseRules.tsx';
import type { UserProfile } from '../types.ts';

interface ProfilePageProps {
  user: UserProfile | null;
  onUpdated: (user: UserProfile) => void;
  onNavigate: (path: string) => void;
}

export function ProfilePage({ user, onUpdated, onNavigate }: ProfilePageProps) {
  if (!user) {
    return (
      <main className="mx-auto max-w-md px-4 py-12 text-center">
        <p className="text-sm text-[var(--ink-muted)]">Sign in to edit your house rules ticket.</p>
        <button
          type="button"
          onClick={() => onNavigate('/login')}
          className="mt-4 min-h-[44px] bg-[var(--ink)] px-5 py-2 text-sm font-semibold text-[var(--paper)] cursor-pointer"
        >
          Sign in
        </button>
      </main>
    );
  }

  return (
    <main className="mx-auto max-w-2xl px-4 py-8 sm:px-6">
      <HouseRules
        user={user}
        onSave={async (patch) => {
          const { user: nextUser } = await api.updateProfile(patch);
          onUpdated(nextUser);
        }}
      />
    </main>
  );
}
