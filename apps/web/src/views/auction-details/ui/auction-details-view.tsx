"use client";
import { useRef, useState } from "react";
import { useSession } from "@/entities/session";
import { clock, phases } from "@/entities/auction";
import { Link, Loading, Badge } from "@/shared/ui";
import { useDateFormatter } from "@/shared/lib/client";
import { money } from "@/shared/lib";
import { AuctionHistory } from "@/widgets/auction-history";
import { PriceHistory } from "@/widgets/price-history";
import { DealSummary } from "@/widgets/deal-summary";
import { TradingPanel } from "@/widgets/trading-panel";
import { useTradingSession, type AuctionProps } from "../model/use-trading-session";

export function AuctionDetailsView({ id, initial }: AuctionProps) {
  const { user, org } = useSession();
  const context = `${user.id}:${org.id}:${org.role}:${id}`;
  const first = useRef(context);

  return (
    <LiveAuction key={context} id={id} initial={first.current === context ? initial : undefined} />
  );
}

function LiveAuction(props: AuctionProps) {
  const { href, analytics, org } = useSession();
  const [showPrices, setShowPrices] = useState(false);
  const date = useDateFormatter();
  const { snapshot, error, refresh, connection, seconds, readStarted } = useTradingSession(props);
  if (!snapshot) return <Loading error={error} />;

  const { card } = snapshot;
  const delayed = !!error || connection === "offline";
  const disabled = delayed || seconds === 0 || !readStarted;
  const price =
    card.phase === "SOLD" ? "Итоговая цена" : card.bidCount ? "Текущая цена" : "Стартовая цена";
  const phase =
    seconds === 0
      ? card.phase === "SCHEDULED"
        ? "Уточняем начало"
        : "Подводим итоги"
      : phases[card.phase];
  const extended = card.initialEndsAt && card.endsAt && card.endsAt > card.initialEndsAt;

  return (
    <div className="trade">
      <section>
        <div className="row mb-3">
          <Link href={href("/market")}>← Торги</Link>
          <small>Лот №{card.id.slice(0, 8)}</small>
          <Badge variant="secondary">{card.category ?? "Без категории"}</Badge>
        </div>
        <h1 className="mb-3">{card.title}</h1>
        <p>
          {card.sellerName} · {card.city} · {card.quantity} {card.unit}
        </p>
      </section>
      <aside className="panel stack">
        <div className="split">
          <Badge variant={card.phase === "LIVE" ? "secondary" : "outline"}>{phase}</Badge>
          <span className="sync">
            {
              {
                connecting: "Подключение…",
                live: "● В эфире",
                polling: "↻ Опрос каждые 3 с",
                offline: "⚠ Нет сети",
              }[connection]
            }
          </span>
        </div>
        <div className="trade-head stack">
          <div aria-live="polite">
            <small>{price}</small>
            <p className="price" data-testid="price">
              {money(card.amountMinor)}
            </p>
          </div>
          {seconds !== null && (
            <div>
              <div className="split">
                <small>{card.phase === "SCHEDULED" ? "До начала" : "До конца торгов"}</small>
                <strong className="text-xl">{clock(seconds)}</strong>
              </div>
              <time>{date(card.phase === "SCHEDULED" ? card.startsAt : card.endsAt)}</time>
            </div>
          )}
        </div>
        {delayed && (
          <p role="alert">
            ⚠ Последнее обновление: {date(card.serverTime)}.{" "}
            <button onClick={refresh}>Повторить</button>
          </p>
        )}
        {extended && card.phase === "LIVE" && (
          <p className="warning" role="status">
            Торги продлены ставкой до {date(card.endsAt)}
          </p>
        )}
        {card.phase === "SOLD" && (
          <p className="success" role="status">
            {card.participation === "WON"
              ? "✓ Вы выиграли"
              : card.participation === "LOST"
                ? "Победил другой участник"
                : "✓ Лот продан"}
          </p>
        )}
        {card.phase === "CANCELLED" && <p>Причина отмены: {card.cancellationReason}</p>}
        <TradingPanel
          card={card}
          wallet={snapshot.wallet}
          refresh={refresh}
          disabled={disabled}
          readStarted={readStarted}
        />
        {card.phase === "SOLD" && (card.participation === "WON" || card.isSeller) && (
          <DealSummary id={card.id} />
        )}
      </aside>
      <div className="stack">
        <section className="panel stack">
          <h2 className="mb-0">О партии</h2>
          <p className="whitespace-pre-line">{card.description || "Описание не заполнено"}</p>
          <dl className="grid-fields">
            <div>
              <dt>Стартовая цена</dt>
              <dd>{money(card.startMinor)}</dd>
            </div>
            <div>
              <dt>Шаг ставки</dt>
              <dd>{money(card.stepMinor)}</dd>
            </div>
            <div>
              <dt>Начало</dt>
              <dd>{date(card.startsAt)}</dd>
            </div>
            <div>
              <dt>Продолжительность</dt>
              <dd>{card.durationSeconds ?? "—"} с</dd>
            </div>
          </dl>
        </section>
        <AuctionHistory card={card} />
        {analytics &&
          org.role === "OWNER" &&
          (card.isSeller || card.participation) &&
          card.bidCount > 0 && (
            <details className="panel" onToggle={(e) => setShowPrices(e.currentTarget.open)}>
              <summary className="font-semibold cursor-pointer">История цены</summary>
              {showPrices && <PriceHistory id={card.id} />}
            </details>
          )}
      </div>
    </div>
  );
}
