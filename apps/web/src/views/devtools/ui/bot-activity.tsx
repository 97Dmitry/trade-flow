import { useSession } from "@/entities/session";
import { money } from "@/shared/lib";
import { useDateFormatter } from "@/shared/lib/client";
import { Badge, Link } from "@/shared/ui";
import type { BotSession } from "../model/simulation";

const reasons = {
  NO_LOTS: "Нет активных лотов",
  LIMIT: "Достигнут лимит ставок на лот",
  FUNDS: "Не хватает доступных средств у ботов",
  CEILING: "Цена выше предела ставки",
  CLOSED: "Торги уже недоступны",
  OUTBID: "Цена изменилась до приёма ставки",
  LEADER: "Покупатель уже лидирует",
  SELLER: "Продавец не может купить свой лот",
};
const failures = {
  access: "Не удалось подтвердить полномочия владельца.",
  team: "Не удалось подготовить участников.",
  publish: "Не удалось опубликовать лот.",
  bid: "Не удалось проверить или зарегистрировать ставку.",
};

export function BotActivity({ run }: { run: BotSession }) {
  const { href } = useSession();
  const date = useDateFormatter();

  return (
    <section className="panel stack min-w-0" aria-label="Журнал торгов">
      <div className="split">
        <h2 className="mb-0">{run.running ? "Ход торгов" : "Последний запуск"}</h2>
        <Badge variant="secondary">
          {run.ready} из {run.settings.count} ботов
        </Badge>
      </div>
      {run.failure && <p role="alert">Боты остановлены. {failures[run.failure]}</p>}
      <dl className="grid grid-cols-3 gap-2" aria-live="polite">
        <div>
          <dt>Лоты ботов</dt>
          <dd className="amount">{run.lots}</dd>
        </div>
        <div>
          <dt>Ставки на ваши</dt>
          <dd className="amount">{run.companyBids}</dd>
        </div>
        <div>
          <dt>На лоты ботов</dt>
          <dd className="amount">{run.bids - run.companyBids}</dd>
        </div>
      </dl>
      {run.lastLotId && <Link href={href(`/auctions/${run.lastLotId}`)}>Последний лот бота →</Link>}
      {run.events.length > 0 && (
        <ol className="divide-y">
          {run.events.map((event) => {
            const iso = new Date(event.at).toISOString();

            return (
              <li key={`${event.at}:${event.kind}:${event.group}`} className="grid gap-1 py-3">
                <div className="split">
                  <strong>
                    {event.kind === "skip"
                      ? "Пропуск"
                      : event.kind === "bid"
                        ? "Ставка"
                        : "Новый лот"}
                    {event.kind !== "skip" && ` · ${money(event.amountMinor)}`}
                  </strong>
                  <time dateTime={iso}>{date(iso)}</time>
                </div>
                <div className="wrap-anywhere">
                  {event.group === "company" ? "Ваша компания" : "Боты"}
                  {event.lot && (
                    <>
                      {" "}
                      · <Link href={href(`/auctions/${event.lot.id}`)}>{event.lot.title}</Link>
                    </>
                  )}
                </div>
                {event.kind === "skip" && <small>{reasons[event.reason]}</small>}
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}
