import "server-only";
import { randomUUID } from "node:crypto";
import { cache, type ReactNode } from "react";
import { redirect } from "next/navigation";
import { organizations } from "@/entities/organization";
import { currentSession } from "@/entities/session/server";
import { serverApi } from "@/shared/api/server";
import { ApiError, type Api, type Schema } from "@/shared/api";
import { Link, TrainingNotice } from "@/shared/ui";
import { GuestRedirect, SessionProvider } from "./session-provider";

type Search = Record<string, string | string[] | undefined>;
export type PageSearch = { searchParams: Promise<Search> };
export type LotPage = PageSearch & { params: Promise<{ id: string }> };

export function devtoolsEnabled() {
  return process.env.TRADEFLOW_MODE === "demo" && process.env.DEVTOOLS_ENABLED === "true";
}

export function queryString(search: Search) {
  const result = new URLSearchParams();

  for (const [key, value] of Object.entries(search)) {
    if (value !== undefined) for (const item of [value].flat()) result.append(key, item);
  }

  return result.toString();
}

export function staleCursor(error: unknown, query: string, key: "cursor" | "holds") {
  const params = new URLSearchParams(query);

  if (
    !(error instanceof ApiError) ||
    error.status !== 400 ||
    error.data.code !== "INVALID_CURSOR" ||
    !params.has(key)
  )
    throw error;

  params.delete(key);

  return (
    <section className="panel stack">
      <h1>Ссылка на страницу устарела</h1>
      <Link href={"?" + params}>Вернуться на первую страницу</Link>
    </section>
  );
}

const loadAccount = cache(async () => {
  const user = await currentSession();
  if (!user) return null;

  const api = await serverApi();
  if (!api) return null;

  try {
    return { user, orgs: await organizations(api) };
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) return null;
    throw error;
  }
});

export async function accountPage(children: ReactNode) {
  const account = await loadAccount();
  if (!account) return <GuestRedirect />;

  return (
    <SessionProvider key={randomUUID()} {...account} mode="account">
      {children}
    </SessionProvider>
  );
}

export async function companyPage(
  searchParams: Promise<Search>,
  render: (api: Api, query: string, userId: string) => ReactNode | Promise<ReactNode>,
  roles?: readonly Schema["Organization"]["role"][],
) {
  const [account, search] = await Promise.all([loadAccount(), searchParams]);
  if (!account) return <GuestRedirect />;
  if (!account.orgs.length && search.org === undefined) redirect("/organization/new");

  const org = account.orgs.find((item) => item.id === search.org);
  if (!org)
    return (
      <SessionProvider
        key={randomUUID()}
        {...account}
        mode={search.org === undefined ? "restore" : "invalid"}
      />
    );
  if (roles && !roles.includes(org.role))
    return (
      <SessionProvider
        key={randomUUID()}
        {...account}
        org={org}
        mode="company"
        analytics={process.env.ANALYTICS_ENABLED === "true"}
        devtools={devtoolsEnabled()}
        notice={<TrainingNotice />}
      >
        <h1>Недостаточно прав</h1>
        <p>Этот раздел недоступен для вашей роли в компании «{org.name}».</p>
        <Link href={`/market?org=${org.id}`}>Перейти в каталог</Link>
      </SessionProvider>
    );

  const api = await serverApi(org.id);
  if (!api) return <GuestRedirect />;

  let content: ReactNode;

  try {
    content = await render(api, queryString(search), account.user.id);
  } catch (error) {
    // Членство или сеанс могли отозвать между проверкой и чтением данных.
    if (error instanceof ApiError && error.status === 401) return <GuestRedirect />;

    if (error instanceof ApiError && error.status === 403) {
      return (
        <main className="wrap">
          <h1>Организация недоступна</h1>
          <Link href="/market">Выбрать организацию</Link>
        </main>
      );
    }

    throw error;
  }

  return (
    <SessionProvider
      key={randomUUID()}
      {...account}
      org={org}
      mode="company"
      analytics={process.env.ANALYTICS_ENABLED === "true"}
      devtools={devtoolsEnabled()}
      notice={<TrainingNotice />}
    >
      {content}
    </SessionProvider>
  );
}
