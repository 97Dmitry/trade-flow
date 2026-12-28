"use client";
import { markRead } from "@/features/mark-notification-read";
import { useNotifications } from "@/entities/notification";
import { useSession } from "@/entities/session";
import { Link, Loading, NextPage, useAction, Button } from "@/shared/ui";
import { useDateFormatter } from "@/shared/lib/client";

const labels: Record<string, string> = {
  OUTBID: "Вашу ставку перебили",
  SOLD: "Лот продан",
  LOST: "Победил другой участник",
  WON: "Вы выиграли торги",
  UNSOLD: "Торги завершены без ставок",
};

export function NotificationFeed({ query }: { query: string }) {
  const date = useDateFormatter();
  const session = useSession();
  const { api, href } = session;
  const p = new URLSearchParams(query);
  const action = useAction();
  const unread = p.get("unread") === "true";
  const q = useNotifications(session, { unread, cursor: p.get("cursor") ?? undefined });

  return (
    <>
      <div className="subnav">
        <Link href={href("/notifications")} aria-current={!unread ? "page" : undefined}>
          Все
        </Link>
        <Link href={href("/notifications?unread=true")} aria-current={unread ? "page" : undefined}>
          Непрочитанные
        </Link>
      </div>
      {action.feedback}
      {!q.data || q.error ? (
        <Loading error={q.error} />
      ) : (
        <section className="panel">
          {!q.data.items.length && <p>Новых уведомлений нет</p>}
          {q.data.items.map((n) => (
            <div className="list-item split" key={n.id}>
              <div>
                <p>
                  {!n.readAt && "● "}
                  {labels[n.kind] ?? n.kind}
                </p>
                <time>{date(n.createdAt)}</time>
                {n.resourceId && (
                  <Link href={href("/auctions/" + n.resourceId)}> · Открыть лот</Link>
                )}
              </div>
              {!n.readAt && (
                <Button
                  variant="outline"
                  disabled={action.busy}
                  onClick={() =>
                    action.run(async () => {
                      await markRead(api, n.id);
                      await q.refetch();
                    })
                  }
                >
                  Прочитано
                </Button>
              )}
            </div>
          ))}
          <NextPage cursor={q.data.nextCursor} query={query} />
        </section>
      )}
    </>
  );
}
