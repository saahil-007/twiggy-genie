import { useCallback, useEffect, useState } from 'react';
import { api, ApiError, setStoredToken } from './client/api.ts';
import { NavBar } from './client/components/NavBar.tsx';
import { LoginPage, SignupPage } from './client/pages/AuthPages.tsx';
import { ChatPage } from './client/pages/ChatPage.tsx';
import { ConnectPage } from './client/pages/ConnectPage.tsx';
import { GroupOrderPage } from './client/pages/GroupOrderPage.tsx';
import { LandingPage } from './client/pages/LandingPage.tsx';
import { OrdersPage } from './client/pages/OrdersPage.tsx';
import { ProfilePage } from './client/pages/ProfilePage.tsx';
import type { UserProfile } from './client/types.ts';

function normalizePath(pathname: string): string {
  if (!pathname || pathname === '/') return '/';
  return pathname.endsWith('/') ? pathname.slice(0, -1) : pathname;
}

export default function App() {
  const [currentPath, setCurrentPath] = useState<string>(() =>
    normalizePath(typeof window !== 'undefined' ? window.location.pathname : '/'),
  );
  const [user, setUser] = useState<UserProfile | null>(null);
  const [booting, setBooting] = useState<boolean>(true);
  const [bootError, setBootError] = useState<string | null>(null);

  const navigate = useCallback((to: string) => {
    const next = normalizePath(to);
    if (typeof window !== 'undefined' && window.location.pathname !== next) {
      window.history.pushState({}, '', next);
    }
    setCurrentPath(next);
    window.scrollTo({ top: 0, behavior: 'auto' });
  }, []);

  useEffect(() => {
    const onPop = () => {
      setCurrentPath(normalizePath(window.location.pathname));
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  const hydrateSession = useCallback(async (attempt = 0): Promise<void> => {
    setBootError(null);
    try {
      const res = await api.getSession();
      if (!res.user) {
        setStoredToken(null);
      }
      setUser(res.user);
      setBooting(false);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        setStoredToken(null);
        setUser(null);
        setBooting(false);
        return;
      }
      if (attempt < 1) {
        window.setTimeout(() => {
          void hydrateSession(attempt + 1);
        }, 1200);
        return;
      }
      setBootError('Could not reach the server to verify your session. Your login is preserved.');
      setBooting(false);
    }
  }, []);

  useEffect(() => {
    void hydrateSession(0);
  }, [hydrateSession]);

  const handleAuthSuccess = (res: { token: string; user: UserProfile }) => {
    setStoredToken(res.token);
    setUser(res.user);
    navigate('/chat');
  };

  const handleLogout = async () => {
    try {
      await api.logout();
    } catch {
      // Ignore logout transport failure
    }
    setStoredToken(null);
    setUser(null);
    navigate('/');
  };

  const renderPage = () => {
    if (booting) {
      return (
        <main className="mx-auto max-w-2xl px-4 py-12 text-center">
          <p className="font-mono-pass text-xs text-[var(--ink-muted)]">LOADING KITCHEN PASS…</p>
        </main>
      );
    }

    switch (currentPath) {
      case '/':
        return <LandingPage user={user} onNavigate={navigate} />;
      case '/login':
        return <LoginPage onSuccess={handleAuthSuccess} onNavigate={navigate} />;
      case '/signup':
        return <SignupPage onSuccess={handleAuthSuccess} onNavigate={navigate} />;
      case '/chat':
        return <ChatPage user={user} onNavigate={navigate} />;
      case '/orders':
        return <OrdersPage user={user} onNavigate={navigate} />;
      case '/profile':
        return (
          <ProfilePage
            user={user}
            onUpdated={setUser}
            onNavigate={navigate}
            onLoggedOut={() => {
              setStoredToken(null);
              setUser(null);
              navigate('/login');
            }}
          />
        );
      case '/connect':
        return <ConnectPage user={user} onNavigate={navigate} />;
      default: {
        if (currentPath.startsWith('/group/')) {
          const shareCode = decodeURIComponent(currentPath.slice('/group/'.length).split('/')[0] ?? '');
          if (shareCode) {
            return <GroupOrderPage shareCode={shareCode} user={user} onNavigate={navigate} />;
          }
        }
        return (
          <main className="mx-auto max-w-md px-4 py-12 text-center">
            <div className="border border-[var(--steel-line)] bg-[var(--paper)] p-6">
              <p className="font-mono-pass text-xs text-[var(--ink-muted)]">404 · PASS NOT FOUND</p>
              <h1 className="mt-1 font-display text-2xl text-[var(--ink)]">Unknown counter</h1>
              <button
                type="button"
                onClick={() => navigate('/')}
                className="mt-4 min-h-[44px] bg-[var(--ink)] px-5 py-2 text-sm font-semibold text-[var(--paper)] cursor-pointer"
              >
                Back to Pass
              </button>
            </div>
          </main>
        );
      }
    }
  };

  return (
    <div className="min-h-screen flex flex-col">
      <NavBar
        currentPath={currentPath}
        user={user}
        onNavigate={navigate}
        onLogout={() => void handleLogout()}
      />
      {bootError && (
        <div
          role="alert"
          className="mx-auto mt-3 max-w-4xl px-4 flex flex-wrap items-center justify-between gap-2 border border-[var(--haldi)] bg-[var(--paper)] py-2.5 text-xs"
        >
          <span className="text-[var(--ink)]">{bootError}</span>
          <button
            type="button"
            onClick={() => {
              setBooting(true);
              void hydrateSession(0);
            }}
            className="min-h-[32px] border border-[var(--ink)] px-3 py-1 font-semibold cursor-pointer"
          >
            Retry
          </button>
        </div>
      )}
      <div className="flex-1">{renderPage()}</div>
    </div>
  );
}
