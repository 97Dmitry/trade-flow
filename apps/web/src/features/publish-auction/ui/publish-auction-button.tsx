import type { Schema } from "@/shared/api";
import { money } from "@/shared/lib/money";
import { Button } from "@/shared/ui";

export function PublishAuctionButton({
  card,
  disabled,
  onConfirm,
}: {
  card: Schema["Card"];
  disabled: boolean;
  onConfirm: (body: { expectedVersion: number }) => void;
}) {
  return (
    <Button
      disabled={disabled}
      onClick={() => {
        if (
          confirm(
            `Опубликовать лот «${card.title}»? Стартовая цена ${money(card.startMinor)}. Учебные средства. После публикации изменения запрещены.`,
          )
        ) {
          onConfirm({ expectedVersion: card.version });
        }
      }}
    >
      Опубликовать
    </Button>
  );
}
