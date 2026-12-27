import type { Schema } from "@/shared/api";
import { money } from "@/shared/lib/money";
import { useDateFormatter } from "@/shared/lib/date";
import { Button } from "@/shared/ui";
import { useBidHistory } from "../model/use-bid-history";

export function AuctionHistory({ card }: { card: Schema["Card"] }) {
  const date = useDateFormatter();
  const { page, busy, more, feedback, gap } = useBidHistory(card);

  return (
    <section className="panel">
      <h2>История ставок · {card.bidCount}</h2>
      {page.items.length ? (
        <table>
          <thead>
            <tr>
              <th>Время</th>
              <th>Участник</th>
              <th>Ставка</th>
            </tr>
          </thead>
          <tbody>
            {page.items.map((b) => (
              <tr key={b.id}>
                <td>
                  <time>{date(b.acceptedAt)}</time>
                </td>
                <td>{b.isMine ? "Ваша компания" : b.alias}</td>
                <td className="amount font-semibold">{money(b.amountMinor)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p>Ставок пока нет</p>
      )}
      {page.nextCursor && (
        <Button variant="outline" disabled={busy} onClick={more}>
          {gap
            ? busy
              ? "Восстанавливаем историю…"
              : "Восстановить историю"
            : "Более ранние ставки"}
        </Button>
      )}
      {feedback}
    </section>
  );
}
