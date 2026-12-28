import { useQuery } from "@tanstack/react-query";
import { useSession } from "@/entities/session";
import { useDateFormatter } from "@/shared/lib/client";
import { Link, Loading } from "@/shared/ui";

export function DealSummary({ id }: { id: string }) {
  const date = useDateFormatter();
  const { api, org, user, href } = useSession();
  const q = useQuery({
    queryKey: ["deal", user.id, org.id, id],
    queryFn: ({ signal }) =>
      api("get", "/deals/{auctionId}", { params: { auctionId: id }, signal }),
  });
  if (!q.data || q.error) return <Loading error={q.error} />;

  return (
    <div id="deal" className="stack">
      <p>
        Контрагент: <strong>{q.data.counterparty}</strong>
      </p>
      <time>Расчёт: {date(q.data.settledAt)}</time>
      {q.data.transactionId && (
        <Link href={href("/wallet?auctionId=" + id)}>Проводки по сделке →</Link>
      )}
    </div>
  );
}
