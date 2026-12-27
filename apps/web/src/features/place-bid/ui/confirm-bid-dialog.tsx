import type { Schema } from "@/shared/api";
import { money } from "@/shared/lib/money";
import { Button, TrainingNotice } from "@/shared/ui";

export function ConfirmBidDialog({
  dialog,
  organization,
  card,
  amount,
  available,
  disabled,
  onConfirm,
}: {
  dialog: { current: HTMLDialogElement | null };
  organization: string;
  card: Schema["Card"];
  amount: string | null;
  available?: string;
  disabled: boolean;
  onConfirm: (amount: string) => void;
}) {
  return (
    <dialog ref={dialog} aria-labelledby="confirm-title">
      <h2 id="confirm-title">Подтвердите ставку</h2>
      <div className="stack">
        <p>
          {organization} · Лот №{card.id.slice(0, 8)}
        </p>
        <p>{card.title}</p>
        <TrainingNotice inline />
        <p className="price">{money(amount)}</p>
        <p>
          Останется доступно:{" "}
          <strong>
            {amount && available && money(String(BigInt(available) - BigInt(amount)))}
          </strong>
        </p>
        <div className="row">
          <Button variant="outline" onClick={() => dialog.current?.close()}>
            Назад
          </Button>
          <Button
            disabled={disabled}
            onClick={() => {
              if (!disabled && amount) {
                dialog.current?.close();
                onConfirm(amount);
              }
            }}
          >
            Подтвердить
          </Button>
        </div>
      </div>
    </dialog>
  );
}
