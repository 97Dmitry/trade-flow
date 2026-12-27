import { Button, Field, FieldLabel, Input } from "@/shared/ui";

export function CancelAuctionForm({
  expectedVersion,
  disabled,
  onConfirm,
}: {
  expectedVersion: number;
  disabled: boolean;
  onConfirm: (body: { expectedVersion: number; reason: string }) => void;
}) {
  return (
    <details>
      <summary className="cursor-pointer">Отменить лот</summary>
      <form
        className="stack mt-3"
        onSubmit={(e) => {
          e.preventDefault();
          const reason = String(new FormData(e.currentTarget).get("reason")).trim();

          if (!disabled && confirm("Отменить лот без возможности восстановления?")) {
            onConfirm({ expectedVersion, reason });
          }
        }}
      >
        <Field>
          <FieldLabel htmlFor="reason">Причина отмены</FieldLabel>
          <Input
            name="reason"
            id="reason"
            required
            minLength={5}
            maxLength={500}
            disabled={disabled}
          />
        </Field>
        <Button variant="destructive" disabled={disabled}>
          Подтвердить отмену
        </Button>
      </form>
    </details>
  );
}
