"use client";

import { useSearchParams } from "next/navigation";
import {
  createContext,
  Suspense,
  useContext,
  useLayoutEffect,
  useReducer,
  type ReactNode,
} from "react";
import { Session, useAccount, useSession, type Account } from "@/entities/session";
import { useNotifications } from "@/entities/notification";
import { AppHeader, type Menu } from "@/widgets/app-header";
import { LoadingRows, Skeleton } from "@/shared/ui";

type Page = { account: Account; unread: boolean };
type Binding = Page | { pending: string | null } | null;
type Header = { page?: Page; menu?: Menu; pending?: boolean };
const SetHeader = createContext<((binding: Binding) => void) | null>(null);

// В ожидании ответа для той же компании оставляем только ссылки. Имя,
// список членств, признак уведомлений и клиент API живут вместе со страницей.
function bind({ menu }: Header, next: Binding): Header {
  if (!next) return { menu };
  if ("pending" in next) return next.pending === menu?.id ? { menu, pending: true } : {};

  const { org, analytics, devtools } = next.account;

  return { page: next, menu: org && { id: org.id, role: org.role, analytics, devtools } };
}

// Общий layout не получает searchParams. Контекст для меню даёт только
// проверенная сервером страница, в том числе при смене org в том же разделе.
export function PlatformShell({ children }: { children: ReactNode }) {
  const [{ page, menu, pending }, setHeader] = useReducer(bind, {});

  return (
    <SetHeader.Provider value={setHeader}>
      <Session.Provider value={page?.account ?? null}>
        <AppHeader menu={page || pending ? menu : undefined} unread={page?.unread ?? false} />
      </Session.Provider>
      {children}
    </SetHeader.Provider>
  );
}

function PendingHeader() {
  const ids = useSearchParams().getAll("org");
  const org = ids.length === 1 ? ids[0] : null;
  const setHeader = useContext(SetHeader);

  useLayoutEffect(() => {
    if (!setHeader) return;
    setHeader({ pending: org });

    return () => setHeader(null);
  }, [setHeader, org]);

  return null;
}

export function PendingPage({ children }: { children: ReactNode }) {
  return (
    <main className="wrap stack" id="content">
      <Suspense fallback={null}>
        <PendingHeader />
      </Suspense>
      <Skeleton className="h-9 w-2/5 max-w-72" />
      <div className="panel">
        <LoadingRows label={children} />
      </div>
      <div className="panel stack" aria-hidden="true">
        {[1, 2, 3].map((row) => (
          <div key={row} className="split">
            <Skeleton className="h-6 w-1/2" />
            <Skeleton className="h-6 w-1/4" />
          </div>
        ))}
      </div>
    </main>
  );
}

function HeaderBinding({ unread = false }: { unread?: boolean }) {
  const account = useAccount();
  const setHeader = useContext(SetHeader);

  useLayoutEffect(() => {
    if (!setHeader) return;
    setHeader({ account, unread });

    return () => setHeader(null);
  }, [setHeader, account, unread]);

  return null;
}

function CompanyHeader() {
  const unread = useNotifications(useSession(), { unread: true });

  return <HeaderBinding unread={!unread.error && !!unread.data?.items.length} />;
}

export function PageHeader() {
  return useAccount().org ? <CompanyHeader /> : <HeaderBinding />;
}
