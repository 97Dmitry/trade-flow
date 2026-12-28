"use client";

import { usePathname } from "next/navigation";
import { useContext, useLayoutEffect, useRef, useState } from "react";
import { AnalyticsLink } from "@/features/report-period";
import { SwitchOrganization } from "@/features/switch-organization";
import { SignOutButton } from "@/features/sign-out";
import { Session, type Account } from "@/entities/session";
import { withOrganization } from "@/entities/organization";
import { Brand, Link } from "@/shared/ui";

export type Menu = Pick<NonNullable<Account["org"]>, "id" | "role"> &
  Pick<Account, "analytics" | "devtools">;

function UnreadIndicator() {
  return (
    <span data-testid="unread-notifications">
      <span aria-hidden="true"> ●</span>
      <span className="sr-only">Есть непрочитанные уведомления</span>
    </span>
  );
}

function Navigation({ menu, unread }: { menu: Menu; unread: boolean }) {
  const path = usePathname();
  const links = [
    ["market", "Торги"],
    ["workspace", "Мои лоты"],
    ["notifications", "Уведомления"],
  ];
  if (menu.role === "OWNER" || menu.role === "TRADER") links.push(["wallet", "Кошелёк"]);

  if (menu.role === "OWNER") {
    links.push(["reports", "Отчёты"]);
    if (menu.analytics) links.push(["reports/analytics", "Аналитика"]);
    links.push(["audit", "Аудит"]);
  }

  links.push(["organization", "Организация"]);
  if (menu.role === "OWNER" && menu.devtools) links.push(["devtools", "DevTools"]);

  return links.map(([key, label]) =>
    key === "reports/analytics" ? (
      <AnalyticsLink key={key} orgId={menu.id} current={path === "/" + key}>
        {label}
      </AnalyticsLink>
    ) : (
      <Link
        key={key}
        href={withOrganization("/" + key, menu.id)}
        aria-current={path === "/" + key ? "page" : undefined}
      >
        {label}
        {key === "notifications" && unread && <UnreadIndicator />}
      </Link>
    ),
  );
}

export function AppHeader({ menu, unread }: { menu?: Menu; unread: boolean }) {
  const account = useContext(Session);
  const profile = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState<number>();

  // На узком экране блок компании занимает несколько строк. На время
  // проверки сохраняем его высоту, чтобы ссылки не уехали из-под пальца.
  useLayoutEffect(() => {
    const row = profile.current;
    if (!row || !account) return;

    const observer = new ResizeObserver(() => setHeight(row.offsetHeight));

    observer.observe(row);

    return () => observer.disconnect();
  }, [account]);

  if (!account && !menu) return null;

  return (
    <header className="bar">
      <div className="wrap">
        <div
          className="split py-4"
          ref={profile}
          style={{ minHeight: account ? undefined : height }}
        >
          <Brand href={withOrganization("/market", menu?.id)} />
          {account && (
            <div className="row">
              {account.org && <SwitchOrganization />}
              <small>{account.user.displayName}</small>
              <SignOutButton key={account.user.id} />
            </div>
          )}
        </div>
        {menu && (
          <nav>
            <Navigation menu={menu} unread={unread} />
          </nav>
        )}
      </div>
    </header>
  );
}
