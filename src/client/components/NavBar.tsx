import { useState } from 'react';
import { Menu, X } from 'lucide-react';
import type { UserProfile } from '../types.ts';

interface NavBarProps {
  currentPath: string;
  user: UserProfile | null;
  onNavigate: (path: string) => void;
  onLogout: () => void;
}

const NAV_LINKS = [
  { href: '/', label: 'Pass' },
  { href: '/chat', label: 'Chat' },
  { href: '/orders', label: 'Orders' },
  { href: '/profile', label: 'House rules' },
  { href: '/connect', label: 'Connect' },
];

export function NavBar({ currentPath, user, onNavigate, onLogout }: NavBarProps) {
  const [mobileOpen, setMobileOpen] = useState(false);

  const handleLinkClick = (e: React.MouseEvent<HTMLAnchorElement>, href: string) => {
    e.preventDefault();
    setMobileOpen(false);
    onNavigate(href);
  };

  return (
    <header className="sticky top-0 z-30 border-b border-[var(--steel-line)] bg-[var(--steel)]">
      <div className="mx-auto flex max-w-6xl items-center justify-between gap-8 px-4 py-3 sm:px-6">
        <a
          href="/"
          onClick={(e) => handleLinkClick(e, '/')}
          className="font-display text-lg tracking-tight text-[var(--ink)] whitespace-nowrap shrink-0"
        >
          Twiggy Genie
        </a>

        <nav aria-label="Primary" className="hidden md:flex items-center gap-6 text-sm font-semibold">
          {NAV_LINKS.map((link) => {
            const active = currentPath === link.href;
            return (
              <a
                key={link.href}
                href={link.href}
                onClick={(e) => handleLinkClick(e, link.href)}
                aria-current={active ? 'page' : undefined}
                className={`whitespace-nowrap shrink-0 py-1 transition-colors ${
                  active
                    ? 'text-[var(--ink)] underline decoration-2 underline-offset-4'
                    : 'text-[var(--ink-muted)] hover:text-[var(--ink)] hover:underline underline-offset-4'
                }`}
              >
                {link.label}
              </a>
            );
          })}
        </nav>

        <div className="flex items-center gap-3 shrink-0">
          {user ? (
            <button
              type="button"
              onClick={onLogout}
              className="min-h-[40px] px-4 py-2 text-sm font-semibold bg-[var(--ink)] text-[var(--paper)] hover:opacity-90 transition-opacity whitespace-nowrap shrink-0 cursor-pointer"
            >
              Sign out
            </button>
          ) : (
            <button
              type="button"
              onClick={() => onNavigate(currentPath === '/login' ? '/signup' : '/login')}
              className="min-h-[40px] px-4 py-2 text-sm font-semibold bg-[var(--ink)] text-[var(--paper)] hover:opacity-90 transition-opacity whitespace-nowrap shrink-0 cursor-pointer"
            >
              {currentPath === '/login' ? 'Sign up' : 'Sign in'}
            </button>
          )}

          <button
            type="button"
            aria-label={mobileOpen ? 'Close navigation menu' : 'Open navigation menu'}
            aria-expanded={mobileOpen}
            onClick={() => setMobileOpen((v) => !v)}
            className="md:hidden min-h-[44px] min-w-[44px] flex items-center justify-center border border-[var(--steel-line)] bg-[var(--paper)] text-[var(--ink)] cursor-pointer"
          >
            {mobileOpen ? <X className="h-5 w-5" aria-hidden="true" /> : <Menu className="h-5 w-5" aria-hidden="true" />}
          </button>
        </div>
      </div>

      {mobileOpen && (
        <nav
          aria-label="Mobile navigation"
          className="md:hidden border-t border-[var(--steel-line)] bg-[var(--paper)] px-4 py-2"
        >
          <ul className="flex flex-col divide-y divide-[var(--paper-rule)]">
            {NAV_LINKS.map((link) => (
              <li key={link.href}>
                <a
                  href={link.href}
                  onClick={(e) => handleLinkClick(e, link.href)}
                  className="block py-3 text-sm font-semibold text-[var(--ink)]"
                >
                  {link.label}
                </a>
              </li>
            ))}
          </ul>
        </nav>
      )}
    </header>
  );
}
