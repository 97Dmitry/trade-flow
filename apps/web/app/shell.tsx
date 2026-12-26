'use client';
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { createClient, ApiError, type Schema } from './shared/api';
import { Session } from './shared/auth';
import { Button, Loading, useAction } from './shared/ui';
import { roles } from './shared/lib/format';
function Brand() {
  return (
    <a className="brand" href="/market">
      <svg viewBox="0 0 40 40" aria-hidden>
        <rect width="40" height="40" rx="11" fill="#204fd5" />
        <path d="M8 12h24L19 29H9l9-12H8Z" fill="white" />
        <path d="M24 29l8-10v10Z" fill="#8ffadc" />
      </svg>
      TradeFlow
    </a>
  );
}
export function Shell({ children }: { children: ReactNode }) {
  const [client] = useState(
    () => new QueryClient({ defaultOptions: { queries: { retry: false } } }),
  );
  const [path, set] = useState('');
  useEffect(() => {
    set(location.pathname);
  }, []);
  return (
    <QueryClientProvider client={client}>
      {path ? (
        <Frame path={path}>{children}</Frame>
      ) : (
        <div className="wrap py-6">
          <Brand />
        </div>
      )}
    </QueryClientProvider>
  );
}
function Frame({ path, children }: { path: string; children: ReactNode }) {
  const anon = path === '/login' || path === '/register',
    a = useAction();
  const q = useQuery({
    queryKey: ['session'],
    enabled: !anon,
    queryFn: async ({ signal }) => {
      const api = createClient();
      try {
        const user = await api('get', '/me', { signal }),
          orgs: Schema['Organization'][] = [];
        let cursor: string | undefined;
        do {
          const page = await api('get', '/organizations/mine', { query: { cursor }, signal });
          orgs.push(...page.items);
          cursor = page.nextCursor ?? undefined;
        } while (cursor);
        return { user, orgs };
      } catch (e) {
        if (e instanceof ApiError && e.status === 401)
          location.replace(
            '/login?next=' + encodeURIComponent(path + location.search) + location.hash,
          );
        throw e;
      }
    },
  });
  const selected = q.data && sessionStorage.getItem(q.data.user.id);
  const org = selected ? q.data?.orgs.find((o) => o.id === selected) : q.data?.orgs[0];
  const needsOrg = path !== '/invite' && path !== '/organization/new';
  const onboarding = q.data && !q.data.orgs.length && needsOrg;
  useEffect(() => {
    if (onboarding) location.replace('/organization/new');
  }, [onboarding]);
  const csrfToken = q.data?.user.csrfToken;
  const api = useMemo(
    () => createClient({ csrfToken, organizationId: org?.id }),
    [csrfToken, org?.id],
  );
  if (anon)
    return (
      <main className="wrap">
        <Brand />
        {children}
      </main>
    );
  if (!q.data || q.error || onboarding)
    return (
      <main className="wrap">
        <Loading error={q.error} />
      </main>
    );
  const { user, orgs } = q.data;
  function select(id: string) {
    sessionStorage.setItem(user.id, id);
    location.assign('/market');
  }
  if (!org && needsOrg)
    return (
      <main className="wrap stack">
        <Brand />
        <h1>Выберите организацию</h1>
        <p>Прежняя организация недоступна.</p>
        {orgs.map((o) => (
          <Button key={o.id} onClick={() => select(o.id)}>
            {o.name}
          </Button>
        ))}
      </main>
    );
  const owner = org?.role === 'OWNER',
    links = [
      ['market', 'Торги'],
      ['workspace', 'Мои лоты'],
      ['notifications', 'Уведомления'],
    ];
  if (owner || org?.role === 'TRADER') links.push(['wallet', 'Кошелёк']);
  if (owner) links.push(['reports', 'Отчёты'], ['audit', 'Аудит']);
  links.push(['organization', 'Организация']);
  return (
    <>
      <header className="bar">
        <div className="wrap">
          <div className="split py-4">
            <Brand />
            <div className="row">
              {org && (
                <select
                  aria-label="Организация"
                  value={org.id}
                  onChange={(e) => select(e.target.value)}
                >
                  {orgs.map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.name} · {roles[o.role]}
                    </option>
                  ))}
                </select>
              )}
              <small>{user.displayName}</small>
              <Button
                variant="outline"
                disabled={a.busy}
                onClick={() =>
                  a.run(async () => {
                    await api('post', '/auth/logout', {});
                    sessionStorage.clear();
                    location.assign('/login');
                  })
                }
              >
                Выйти
              </Button>
            </div>
          </div>
          {org && (
            <nav>
              {links.map(([key, name]) => (
                <a
                  key={key}
                  href={'/' + key}
                  aria-current={path === '/' + key ? 'page' : undefined}
                >
                  {name}
                </a>
              ))}
            </nav>
          )}
        </div>
      </header>
      <main className="wrap">
        {a.feedback}
        <Session.Provider
          key={`${user.id}:${org?.id}:${org?.role}`}
          value={{ api, user, org, select }}
        >
          {children}
        </Session.Provider>
      </main>
    </>
  );
}
