import "server-only";
import { cache, type ReactNode } from "react";
import { redirect } from "next/navigation";
import { organizations } from "@/entities/organization";
import { currentSession } from "@/entities/session/server";
import { serverApi } from "@/shared/api/server";
import { ApiError, type Api, type Schema } from "@/shared/api";
import { TrainingNotice } from "@/shared/ui";
import { GuestRedirect, SessionProvider } from "./session-provider";

type Search = Record<string, string | string[] | undefined>;
export type PageSearch = { searchParams: Promise<Search> };
export type LotPage = PageSearch & { params: Promise<{ id: string }> };

export function queryString(search: Search) {
  const result = new URLSearchParams();

  for (const [key, value] of Object.entries(search)) {
    if (value !== undefined) for (const item of [value].flat()) result.append(key, item);
  }

  return result.toString();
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
    <SessionProvider {...account} mode="account">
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
    return <SessionProvider {...account} mode={search.org === undefined ? "restore" : "invalid"} />;
  if (roles && !roles.includes(org.role))
    return (
      <SessionProvider
        key={`${account.user.id}:${org.id}:${org.role}`}
        {...account}
        org={org}
        mode="company"
        analytics={process.env.ANALYTICS_ENABLED === "true"}
        notice={<TrainingNotice />}
      >
        <h1>Недостаточно прав</h1>
        <p>Этот раздел недоступен для вашей роли в компании «{org.name}».</p>
        <a href={`/market?org=${org.id}`}>Перейти в каталог</a>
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
          <a href="/market">Выбрать организацию</a>
        </main>
      );
    }

    throw error;
  }

  return (
    <SessionProvider
      key={`${account.user.id}:${org.id}:${org.role}`}
      {...account}
      org={org}
      mode="company"
      analytics={process.env.ANALYTICS_ENABLED === "true"}
      notice={<TrainingNotice />}
    >
      {content}
    </SessionProvider>
  );
}
