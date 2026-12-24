import { useEffect, useState } from 'react';
import { api, ApiError } from '../api.ts';
import type { McpTokenSummary, UserProfile } from '../types.ts';

interface ConnectPageProps {
  user: UserProfile | null;
  onNavigate: (path: string) => void;
}

export function ConnectPage({ user, onNavigate }: ConnectPageProps) {
  const [tokens, setTokens] = useState<McpTokenSummary[]>([]);
  const [label, setLabel] = useState('Cursor local');
  const [newRawToken, setNewRawToken] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const origin = typeof window !== 'undefined' ? window.location.origin : 'https://your-app.onrender.com';
  const mcpEndpoint = `${origin}/mcp`;
  const tokenPlaceholder = newRawToken ?? 'YOUR_MCP_TOKEN';

  const loadTokens = async () => {
    try {
      const res = await api.listTokens();
      setTokens(res.tokens);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to load tokens');
    }
  };

  useEffect(() => {
    if (user) {
      void loadTokens();
    }
  }, [user?.id]);

  if (!user) {
    return (
      <main className="mx-auto max-w-md px-4 py-12 text-center">
        <p className="text-sm text-[var(--ink-muted)]">Sign in to mint an MCP token and connect external clients.</p>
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

  const create = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const created = await api.createToken(label.trim() || 'MCP Client');
      setNewRawToken(created.token);
      setLabel('Cursor local');
      await loadTokens();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to create token');
    } finally {
      setBusy(false);
    }
  };

  const revoke = async (id: string) => {
    setBusy(true);
    setError(null);
    try {
      await api.revokeToken(id);
      await loadTokens();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to revoke token');
    } finally {
      setBusy(false);
    }
  };

  const copyText = async (key: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey(null), 1800);
    } catch {
      // Clipboard blocked in some browsers
    }
  };

  const cursorSnippet = JSON.stringify(
    {
      mcpServers: {
        'twiggy-genie': {
          url: mcpEndpoint,
          headers: {
            Authorization: `Bearer ${tokenPlaceholder}`,
          },
        },
      },
    },
    null,
    2,
  );

  const claudeDesktopSnippet = JSON.stringify(
    {
      mcpServers: {
        'twiggy-genie': {
          command: 'npx',
          args: [
            '-y',
            'mcp-remote',
            mcpEndpoint,
            '--header',
            `Authorization:Bearer ${tokenPlaceholder}`,
          ],
        },
      },
    },
    null,
    2,
  );

  return (
    <main className="mx-auto max-w-4xl px-4 py-8 sm:px-6 space-y-6">
      <div className="border border-[var(--steel-line)] bg-[var(--paper)] p-6">
        <p className="font-mono-pass text-xs text-[var(--ink-muted)]">MCP STREAMABLE HTTP</p>
        <h1 className="mt-1 font-display text-2xl text-[var(--ink)]">Connect external assistants</h1>
        <p className="mt-2 text-sm text-[var(--ink-muted)]">
          Endpoint: <code className="font-mono-pass text-[var(--ink)]">{mcpEndpoint}</code>. Tokens are 32 random bytes, stored hashed, scoped to your account, and revocable at any time.
        </p>

        <form onSubmit={(e) => void create(e)} className="mt-5 flex flex-col sm:flex-row gap-2">
          <label htmlFor="tok-label" className="sr-only">
            Token label
          </label>
          <input
            id="tok-label"
            type="text"
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            placeholder="Label (e.g. MCP Inspector, Cursor)"
            className="flex-1 min-h-[42px] border border-[var(--steel-line)] bg-[var(--paper)] px-3 py-2 text-sm"
          />
          <button
            type="submit"
            disabled={busy}
            className="min-h-[42px] bg-[var(--ink)] px-5 py-2 text-sm font-semibold text-[var(--paper)] cursor-pointer whitespace-nowrap"
          >
            {busy ? 'Minting…' : 'Create MCP token'}
          </button>
        </form>

        {newRawToken && (
          <div className="mt-4 border border-[var(--leaf)] bg-[var(--steel)] p-4">
            <p className="font-mono-pass text-xs font-semibold text-[var(--leaf)]">
              SHOWN ONCE — COPY NOW
            </p>
            <div className="mt-2 flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
              <code className="flex-1 break-all border border-[var(--steel-line)] bg-[var(--paper)] px-3 py-2 font-mono-pass text-xs">
                {newRawToken}
              </code>
              <button
                type="button"
                onClick={() => void copyText('token', newRawToken)}
                className="min-h-[40px] border border-[var(--ink)] bg-[var(--paper)] px-4 py-1.5 text-xs font-semibold cursor-pointer"
              >
                {copiedKey === 'token' ? 'Copied' : 'Copy token'}
              </button>
            </div>
          </div>
        )}

        {error && (
          <p role="alert" className="mt-4 border border-[var(--chilli)] p-3 text-xs font-semibold text-[var(--chilli)]">
            {error}
          </p>
        )}

        <div className="mt-6 border-t border-[var(--paper-rule)] pt-4">
          <h2 className="font-display text-base">Issued tokens</h2>
          {tokens.length === 0 ? (
            <p className="mt-2 text-xs text-[var(--ink-muted)]">No active or past MCP tokens.</p>
          ) : (
            <ul className="mt-2 divide-y divide-[var(--paper-rule)]">
              {tokens.map((t) => (
                <li key={t.id} className="flex items-center justify-between gap-3 py-2.5 text-xs">
                  <div>
                    <p className="font-semibold text-[var(--ink)]">{t.label}</p>
                    <p className="font-mono-pass text-[var(--ink-muted)]">
                      {t.tokenPrefix}… · {t.revokedAt ? 'Revoked' : 'Active'}
                    </p>
                  </div>
                  {!t.revokedAt && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void revoke(t.id)}
                      className="min-h-[36px] border border-[var(--chilli)] px-3 py-1 font-semibold text-[var(--chilli)] cursor-pointer"
                    >
                      Revoke
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>

      {/* Client setup snippets */}
      <div className="grid gap-6 md:grid-cols-2">
        <section className="border border-[var(--steel-line)] bg-[var(--paper)] p-5">
          <div className="flex items-center justify-between">
            <h2 className="font-display text-base">Cursor (`mcp.json`)</h2>
            <button
              type="button"
              onClick={() => void copyText('cursor', cursorSnippet)}
              className="min-h-[36px] border border-[var(--ink)] px-3 py-1 text-xs font-semibold cursor-pointer"
            >
              {copiedKey === 'cursor' ? 'Copied' : 'Copy'}
            </button>
          </div>
          <pre className="mt-3 overflow-auto border border-[var(--paper-rule)] bg-[var(--steel)] p-3 font-mono-pass text-[11px]">
            {cursorSnippet}
          </pre>
        </section>

        <section className="border border-[var(--steel-line)] bg-[var(--paper)] p-5">
          <div className="flex items-center justify-between">
            <h2 className="font-display text-base">Claude Desktop (`mcp-remote`)</h2>
            <button
              type="button"
              onClick={() => void copyText('claude', claudeDesktopSnippet)}
              className="min-h-[36px] border border-[var(--ink)] px-3 py-1 text-xs font-semibold cursor-pointer"
            >
              {copiedKey === 'claude' ? 'Copied' : 'Copy'}
            </button>
          </div>
          <pre className="mt-3 overflow-auto border border-[var(--paper-rule)] bg-[var(--steel)] p-3 font-mono-pass text-[11px]">
            {claudeDesktopSnippet}
          </pre>
        </section>
      </div>

      <section className="border border-[var(--steel-line)] bg-[var(--paper)] p-5 text-xs text-[var(--ink-muted)]">
        <p className="font-semibold text-[var(--ink)]">MCP Inspector & honest limit note</p>
        <p className="mt-1">
          In MCP Inspector, choose Streamable HTTP, paste <code className="font-mono-pass text-[var(--ink)]">{mcpEndpoint}</code>, and add the header <code className="font-mono-pass text-[var(--ink)]">Authorization: Bearer {tokenPlaceholder}</code>. Third-party assistants handle human approval via their own tool confirmation prompts; the server verifies preview integrity, not client UI prompts.
        </p>
      </section>
    </main>
  );
}
