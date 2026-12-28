"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useEffect, useLayoutEffect, useMemo, useState, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { Session, type Account } from "@/entities/session";
import { restoreChoice, withOrganization } from "@/entities/organization";
import { browserSession, type SessionChange } from "@/shared/api/client";
import { Brand, Button, Link, Loading } from "@/shared/ui";
import { PageHeader, PendingPage } from "./platform-shell";
import { QueryProvider } from "./query-provider";

type Props = Pick<Account, "user" | "org" | "orgs"> & {
  children?: ReactNode;
  notice?: ReactNode;
  analytics?: boolean;
  devtools?: boolean;
  mode: "account" | "company" | "restore" | "invalid";
};

function rememberOrganization(userId: string, orgId: string) {
  try {
    sessionStorage.setItem(userId, orgId);
  } catch {
    // Явный контекст остаётся в URL даже при запрете хранилища.
  }
}

// При возврате по истории App Router может повторно отдать тот же объект из RSC.
// Старую страницу не монтируем даже на один кадр. Для каждого свежего ответа
// сервер выдаёт новый key, поэтому у него свой клиент запросов и срок жизни.
const displayed = new WeakSet<Account["user"]>();

export function SessionProvider(props: Props) {
  const router = useRouter();
  const [restored] = useState(() => displayed.has(props.user));

  useLayoutEffect(() => {
    if (restored) router.refresh();
    else displayed.add(props.user);
  }, [props.user, restored, router]);

  if (restored) return <PendingPage>Проверяем доступ…</PendingPage>;

  return (
    <QueryProvider>
      <SessionPage {...props} />
    </QueryProvider>
  );
}

function SessionPage({ user, org, orgs, mode, children, notice, analytics, devtools }: Props) {
  const router = useRouter();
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

        if (reason === "login" || reason === "membership" || reason === "role") router.refresh();
        if (reason === "logout") router.replace("/login");
        // Собственный выход завершает SignOutButton после очистки хранилища.
      }),
    [client, user, org, router],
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
      router.replace(withOrganization(location.pathname + location.search + location.hash, id));
  }, [org, orgs, user.id, mode, router]);
  useEffect(() => {
    // Не восстанавливать устаревшие роли и состояние подписок из back/forward cache.
    function refresh(event: PageTransitionEvent) {
      if (!event.persisted) return;
      session.stop();
      flushSync(() => setLeaving("checking"));
      client.clear();
      router.refresh();
    }

    window.addEventListener("pageshow", refresh);

    return () => window.removeEventListener("pageshow", refresh);
  }, [client, router, session]);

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

      router.push(withOrganization(target, id));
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
          <Link href={withOrganization("/market", org.id)}>Перейти в каталог</Link>
        )}
        {leaving === "unverified" && (
          <Button onClick={() => void session.retry()}>Проверить доступ</Button>
        )}
        <Link href="/market?org=">Выбрать организацию</Link>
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
        <Link href="/organization/new">Создать организацию</Link>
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
        devtools,
        api: session.api,
        href: (path) => withOrganization(path, org?.id),
      }}
    >
      <PageHeader />
      {notice}
      <main id="content" className="wrap">
        {children}
      </main>
    </Session.Provider>
  );
}

export function GuestRedirect() {
  const router = useRouter();

  useEffect(() => {
    const next = encodeURIComponent(location.pathname + location.search);

    router.replace(`/login?next=${next}${location.hash}`);
  }, [router]);

  return (
    <main className="wrap">
      <Link href="/login">Войти в TradeFlow</Link>
    </main>
  );
}
