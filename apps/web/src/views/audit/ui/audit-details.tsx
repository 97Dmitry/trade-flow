import { useSession } from "@/entities/session";
import type { Schema } from "@/shared/api";
import { Link } from "@/shared/ui";

export default function AuditDetails({ event }: { event: Schema["Audit"] }) {
  const { href } = useSession();

  return (
    <>
      <p>Инициатор: {event.actorId ?? "Система"}</p>
      {event.entityType === "auction" ? (
        <Link href={href("/auctions/" + event.entityId)}>Лот №{event.entityId.slice(0, 8)}</Link>
      ) : (
        <p>
          {event.entityType}: {event.entityId}
        </p>
      )}
      <pre
        className="overflow-auto text-sm"
        data-build={process.env.NEXT_PUBLIC_WEB_BUILD ?? "local"}
      >
        {JSON.stringify(event.changes, null, 2)}
      </pre>
    </>
  );
}
