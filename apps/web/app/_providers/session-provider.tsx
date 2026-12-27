"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useLayoutEffect, useMemo, useState, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { Session, type Account } from "@/entities/session";
import { restoreChoice, withOrganization } from "@/entities/organization";
import { browserSession, type SessionChange } from "@/shared/api/client";
import { Brand, Button, Loading } from "@/shared/ui";
import { AppHeader } from "@/widgets/app-header";

type Props = Pick<Account, "user" | "org" | "orgs"> & {
  children?: ReactNode;
  notice?: ReactNode;
  analytics?: boolean;
  mode: "account" | "company" | "restore" | "invalid";
};

function rememberOrganization(userId: string, orgId: string) {
  try {
    sessionStorage.setItem(userId, orgId);
  } catch {
    // Явный контекст остаётся в URL даже при запрете хранилища.
  }
}

export function SessionProvider({ user, org, orgs, mode, children, notice, analytics }: Props) {
  const client = useQueryClient();
  const [leaving, setLeaving] = useState<SessionChange | "select">();
  const session = useMemo(
    () =>
      browserSession(user, org, (reason) => {
        flushSync(() => setLeaving(reason));
        if (org && ["checking", "role", "membership"].includes(reason)) {
          const scope = {
            predicate: ({ queryKey }: { queryKey: readonly unknown[] }) =>
              queryKey[1] === user.id && queryKey[2] === org.id,
          };

          void client.cancelQueries(scope);
          client.removeQueries(scope);
        } else if (["login", "logout", "signed-out"].includes(reason)) client.clear();

        if (reason === "membership") {
          try {
            if (sessionStorage.getItem(user.id) === org?.id) sessionStorage.removeItem(user.id);
          } catch {
            // При запрете хранилища SSR всё равно проверит org из URL.
          }
        }

        if (reason === "login" || reason === "membership" || reason === "role") location.reload();
        if (reason === "logout") location.replace("/login");
        // Собственный выход завершает SignOutButton после очистки хранилища.
      }),
    [client, user, org],
  );

  useLayoutEffect(() => session.connect(), [session]);
  useEffect(() => {
    if (org) rememberOrganization(user.id, org.id);
    if (mode !== "restore") return;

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

    window.addEventListener("pageshow", refresh);

    return () => window.removeEventListener("pageshow", refresh);
  }, []);

  function select(id: string) {
    if (!id || id === org?.id || leaving) return;
    session.stop();
    flushSync(() => setLeaving("select"));
    rememberOrganization(user.id, id);
    void client.cancelQueries().finally(() => {
      client.clear();
      const target =
        mode === "restore" || mode === "invalid"
          ? location.pathname + location.search + location.hash
          : "/market";

      location.assign(withOrganization(target, id));
    });
  }

  if (leaving === "checking")
    return (
      <main className="wrap" role="status">
        Проверяем доступ…
      </main>
    );
  if (leaving === "unverified" || leaving === "restricted")
    return (
      <main className="wrap stack">
        <h1 role="alert">
          {leaving === "restricted" ? "Действие недоступно" : "Не удалось проверить доступ"}
        </h1>
        {leaving === "restricted" && org && (
          <a href={withOrganization("/market", org.id)}>Перейти в каталог</a>
        )}
        {leaving === "unverified" && (
          <Button onClick={() => void session.retry()}>Проверить доступ</Button>
        )}
        <a href="/market?org=">Выбрать организацию</a>
      </main>
    );
  if (leaving) return <Loading />;
  if (mode === "restore" || mode === "invalid")
    return (
      <main id="content" className="wrap stack">
        <Brand />
        <h1>Выберите организацию</h1>
        {mode === "invalid" && <p role="alert">Организация недоступна.</p>}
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
        analytics,
        api: session.api,
        href: (path) => withOrganization(path, org?.id),
      }}
    >
      <AppHeader />
      {notice}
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
