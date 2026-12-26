'use client';

import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useLayoutEffect, useMemo, useState, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { Session, type Account } from '@/entities/session';
import { restoreChoice, withOrganization } from '@/entities/organization';
import { browserSession } from '@/shared/api/client';
import { Brand, Button, Loading } from '@/shared/ui';
import { AppHeader } from '@/widgets/app-header';

type Props = Pick<Account, 'user' | 'org' | 'orgs'> & {
  children?: ReactNode;
  mode: 'account' | 'company' | 'restore' | 'invalid';
};

function rememberOrganization(userId: string, orgId: string) {
  try {
    sessionStorage.setItem(userId, orgId);
  } catch {
    // Явный контекст остаётся в URL даже при запрете хранилища.
  }
}

export function SessionProvider({ user, org, orgs, mode, children }: Props) {
  const client = useQueryClient();
  const [leaving, setLeaving] = useState(false);
  const session = useMemo(
    () =>
      browserSession(user, org, (reason) => {
        flushSync(() => setLeaving(true));
        client.clear();
        if (reason === 'membership') {
          try {
            if (sessionStorage.getItem(user.id) === org?.id) sessionStorage.removeItem(user.id);
          } catch {
            // При запрете хранилища SSR всё равно проверит org из URL.
          }
        }
        if (reason === 'login' || reason === 'membership') location.reload();
        if (reason === 'logout') location.replace('/login');
        // Собственный выход завершает SignOutButton после очистки хранилища.
      }),
    [client, user, org],
  );
  useLayoutEffect(() => {
    if (!leaving) return session.connect();
  }, [session, leaving]);
  useEffect(() => {
    if (org) rememberOrganization(user.id, org.id);
    if (mode !== 'restore') return;
    let stored: string | null;
    try {
      stored = sessionStorage.getItem(user.id);
    } catch {
      return;
    }
    const id = restoreChoice(orgs, stored);
    if (id)
      location.replace(withOrganization(location.pathname + location.search + location.hash, id));
  }, [org, orgs, user.id, mode]);
  useEffect(() => {
    // Не восстанавливать устаревшие роли и состояние подписок из back/forward cache.
    function refresh(event: PageTransitionEvent) {
      if (event.persisted) location.reload();
    }
    window.addEventListener('pageshow', refresh);
    return () => window.removeEventListener('pageshow', refresh);
  }, []);
  function select(id: string) {
    if (!id || id === org?.id || leaving) return;
    session.stop();
    flushSync(() => setLeaving(true));
    rememberOrganization(user.id, id);
    void client.cancelQueries().finally(() => {
      client.clear();
      const target =
        mode === 'restore' || mode === 'invalid'
          ? location.pathname + location.search + location.hash
          : '/market';
      location.assign(withOrganization(target, id));
    });
  }
  if (leaving) return <Loading />;
  if (mode === 'restore' || mode === 'invalid')
    return (
      <main id="content" className="wrap stack">
        <Brand />
        <h1>Выберите организацию</h1>
        {mode === 'invalid' && <p role="alert">Организация недоступна.</p>}
        {orgs.map((item) => (
          <Button key={item.id} onClick={() => select(item.id)}>
            {item.name}
          </Button>
        ))}
        <a href="/organization/new">Создать организацию</a>
      </main>
    );
  return (
    <Session.Provider
      value={{
        user,
        org,
        orgs,
        select,
        api: session.api,
        href: (path) => withOrganization(path, org?.id),
      }}
    >
      <AppHeader />
      <main id="content" className="wrap">
        {children}
      </main>
    </Session.Provider>
  );
}

export function GuestRedirect() {
  useEffect(() => {
    const next = encodeURIComponent(location.pathname + location.search);
    location.replace(`/login?next=${next}${location.hash}`);
  }, []);
  return (
    <main className="wrap">
      <a href="/login">Войти в TradeFlow</a>
    </main>
  );
}
