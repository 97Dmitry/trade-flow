import { useSession } from "@/entities/session";
import { usePublishAuction, PublishAuctionButton } from "@/features/publish-auction";
import { useCancelAuction, CancelAuctionForm } from "@/features/cancel-auction";
import { Button, Link } from "@/shared/ui";
import type { Schema } from "@/shared/api";

type SellerProps = {
  card: Schema["Card"];
  disabled: boolean;
  refresh: () => void;
  readStarted: number;
};

export function SellerPanel(props: SellerProps) {
  const { href } = useSession();
  const { card, disabled } = props;
  const snapshot = {
    version: card.version,
    disabled,
    refresh: props.refresh,
    readStarted: props.readStarted,
  };
  const publish = usePublishAuction(card.id, snapshot);
  const cancel = useCancelAuction(card.id, snapshot);
  const blocked = disabled || publish.blocked || cancel.blocked;

  return (
    <>
      <p>Ваша партия · Принято ставок: {card.bidCount}</p>
      {card.canEdit && (
        <>
          {!blocked && (
            <Link href={href("/auctions/" + card.id + "/edit")}>Редактировать черновик</Link>
          )}
          <PublishAuctionButton card={card} disabled={blocked} onConfirm={publish.confirm} />
        </>
      )}
      {card.canCancel ? (
        <CancelAuctionForm
          expectedVersion={card.version}
          disabled={blocked}
          onConfirm={cancel.confirm}
        />
      ) : (
        card.status === "PUBLISHED" && (
          <small>
            Отмена недоступна:{" "}
            {card.bidCount ? "есть принятые ставки" : "проверьте роль и срок торгов"}.
          </small>
        )
      )}
      {publish.error && <p role="alert">{publish.error}</p>}
      {cancel.error && <p role="alert">{cancel.error}</p>}
      {(publish.expired || cancel.expired) && (
        <p role="status">Срок защиты истёк. Проверяем состояние лота…</p>
      )}
      {publish.pending && (
        <Button variant="outline" disabled={disabled || publish.busy} onClick={publish.retry}>
          Проверить публикацию
        </Button>
      )}
      {cancel.pending && (
        <>
          <p>Причина в исходном запросе: {cancel.pending.reason}</p>
          <Button variant="outline" disabled={disabled || cancel.busy} onClick={cancel.retry}>
            Проверить отмену
          </Button>
        </>
      )}
      {publish.accepted !== undefined && <p role="status">Публикация подтверждена</p>}
      {cancel.accepted !== undefined && <p role="status">Отмена подтверждена</p>}
    </>
  );
}
