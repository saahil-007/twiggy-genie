import { useCallback, useEffect, useState } from 'react';
import { MonitorSmartphone } from 'lucide-react';
import { api, ApiError } from '../api.ts';
import { HouseRules } from '../components/HouseRules.tsx';
import type { SessionSummary, UserProfile } from '../types.ts';

interface ProfilePageProps {
  user: UserProfile | null;
  onUpdated: (user: UserProfile) => void;
  onNavigate: (path: string) => void;
  onLoggedOut?: () => void;
}

export function ProfilePage({ user, onUpdated, onNavigate, onLoggedOut }: ProfilePageProps) {
  const [sessions, setSessions] = useState<SessionSummary[]>([]);
  const [sessionsLoading, setSessionsLoading] = useState(false);
  const [revokingId, setRevokingId] = useState<string | null>(null);
  const [sessionError, setSessionError] = useState<string | null>(null);

  const loadSessions = useCallback(async () => {
    if (!user) return;
    setSessionsLoading(true);
    setSessionError(null);
    try {
      const res = await api.listSessions();
      setSessions(res.sessions);
    } catch (err) {
      setSessionError(err instanceof ApiError ? err.message : 'Unable to load active sessions');
    } finally {
      setSessionsLoading(false);
    }
  }, [user]);

  useEffect(() => {
    void loadSessions();
  }, [loadSessions]);

  const handleRevokeSession = async (sessionId: string) => {
    setRevokingId(sessionId);
    setSessionError(null);
    try {
      const res = await api.revokeSession(sessionId);
      if (res.revokedCurrent) {
        onLoggedOut?.();
        return;
      }
      setSessions((prev) => prev.filter((s) => s.id !== sessionId));
    } catch (err) {
      setSessionError(err instanceof ApiError ? err.message : 'Could not revoke session');
    } finally {
      setRevokingId(null);
    }
  };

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
    <main className="mx-auto max-w-2xl px-4 py-8 sm:px-6 space-y-6">
      <HouseRules
        user={user}
        onSave={async (patch) => {
          const { user: nextUser } = await api.updateProfile(patch);
          onUpdated(nextUser);
        }}
      />

      <section
        aria-label="Active browser sessions"
        className="border border-[var(--steel-line)] bg-[var(--paper)] p-6"
      >
        <div className="flex items-center justify-between gap-2 border-b border-[var(--paper-rule)] pb-3">
          <div>
            <p className="font-mono-pass text-xs text-[var(--ink-muted)]">SECURITY · HTTPONLY SESSIONS</p>
            <h2 className="mt-0.5 font-display text-xl text-[var(--ink)] flex items-center gap-2">
              <MonitorSmartphone className="h-4 w-4 text-[var(--ink-muted)]" aria-hidden="true" />
              <span>Active browser sessions</span>
            </h2>
          </div>
          <span className="font-mono-pass text-xs text-[var(--ink-muted)]">
            {sessions.length} active
          </span>
        </div>

        <p className="mt-3 text-xs text-[var(--ink-muted)]">
          Sign out of older browsers or devices immediately. Revoking a session invalidates its cookie and bearer token at once.
        </p>

        {sessionError && (
          <p role="alert" className="mt-3 text-xs text-[var(--chilli)]">
            {sessionError}
          </p>
        )}

        <ul className="mt-4 divide-y divide-[var(--paper-rule)]">
          {sessionsLoading && sessions.length === 0 ? (
            <li className="py-3 font-mono-pass text-xs text-[var(--ink-muted)]">
              Loading sessions…
            </li>
          ) : sessions.length === 0 ? (
            <li className="py-3 text-xs text-[var(--ink-muted)]">No active sessions found.</li>
          ) : (
            sessions.map((ses) => (
              <li
                key={ses.id}
                className="flex flex-wrap items-center justify-between gap-3 py-3 text-xs"
              >
                <div className="min-w-0">
                  <p className="font-semibold text-[var(--ink)] flex items-center gap-2">
                    <span>{ses.isCurrent ? 'This browser session' : 'Signed-in browser'}</span>
                    {ses.isCurrent && (
                      <span className="border border-[var(--leaf)] px-1.5 py-0.5 font-mono-pass text-[10px] text-[var(--leaf)]">
                        CURRENT
                      </span>
                    )}
                  </p>
                  <p className="mt-0.5 font-mono-pass text-[var(--ink-muted)]">
                    Started {new Date(ses.createdAt).toLocaleDateString('en-IN')} · Expires{' '}
                    {new Date(ses.expiresAt).toLocaleDateString('en-IN')}
                  </p>
                </div>

                <button
                  type="button"
                  disabled={revokingId === ses.id}
                  onClick={() => void handleRevokeSession(ses.id)}
                  className="min-h-[36px] border border-[var(--ink)] px-3 py-1 font-semibold text-[var(--ink)] hover:bg-[var(--steel)] disabled:opacity-50 cursor-pointer"
                >
                  {revokingId === ses.id ? 'Signing out…' : ses.isCurrent ? 'Sign out' : 'Revoke'}
                </button>
              </li>
            ))
          )}
        </ul>
      </section>
    </main>
  );
}
