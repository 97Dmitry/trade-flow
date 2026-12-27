"use client";

import { usePathname } from "next/navigation";
import { SwitchOrganization } from "@/features/switch-organization";
import { SignOutButton } from "@/features/sign-out";
import { useAccount, useSession } from "@/entities/session";
import { useNotifications } from "@/entities/notification";
import { Brand } from "@/shared/ui";

function UnreadIndicator() {
  const unread = useNotifications(useSession(), { unread: true });
  if (unread.error || !unread.data?.items.length) return null;

  return (
    <span data-testid="unread-notifications">
      <span aria-hidden="true"> ●</span>
      <span className="sr-only">Есть непрочитанные уведомления</span>
    </span>
  );
}

export function AppHeader() {
  const { user, org, href, analytics } = useAccount();
  const path = usePathname();
  const links = [
    ["market", "Торги"],
    ["workspace", "Мои лоты"],
    ["notifications", "Уведомления"],
  ];
  if (org?.role === "OWNER" || org?.role === "TRADER") links.push(["wallet", "Кошелёк"]);

  if (org?.role === "OWNER") {
    links.push(["reports", "Отчёты"]);
    if (analytics) links.push(["reports/analytics", "Аналитика"]);
    links.push(["audit", "Аудит"]);
  }

  links.push(["organization", "Организация"]);

  return (
    <header className="bar">
      <div className="wrap">
        <div className="split py-4">
          <Brand href={href("/market")} />
          <div className="row">
            {org && <SwitchOrganization />}
            <small>{user.displayName}</small>
            <SignOutButton />
          </div>
        </div>
        {org && (
          <nav>
            {links.map(([key, label]) => (
              <a
                key={key}
                href={href("/" + key)}
                aria-current={path === "/" + key ? "page" : undefined}
              >
                {label}
                {key === "notifications" && <UnreadIndicator />}
              </a>
            ))}
          </nav>
        )}
      </div>
    </header>
  );
}
