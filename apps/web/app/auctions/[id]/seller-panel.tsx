import type { Schema } from '@/shared/api';
import { useSession } from '@/shared/auth';
import { useAction, Button, Field, FieldLabel, Input } from '@/shared/ui';
import { money } from '@/shared/lib/format';

export function SellerPanel({
  card,
  refresh,
  disabled,
}: {
  card: Schema['Card'];
  refresh: () => void;
  disabled: boolean;
}) {
  const { api } = useSession(),
    action = useAction();
  const params = { id: card.id },
    expectedVersion = card.version;
  return (
    <>
      <p>Ваша партия · Принято ставок: {card.bidCount}</p>
      {card.canEdit && (
        <>
          <a href={'/auctions/' + card.id + '/edit'}>Редактировать черновик</a>
          <Button
            disabled={action.busy || disabled}
            onClick={() => {
              if (
                confirm(
                  `Опубликовать лот «${card.title}»? Стартовая цена ${money(card.startMinor)}. После публикации изменения запрещены.`,
                )
              )
                void action.run(async () => {
                  await api('post', '/auctions/{id}/publish', {
                    params,
                    key: crypto.randomUUID(),
                    body: { expectedVersion },
                  });
                  location.reload();
                });
            }}
          >
            Опубликовать
          </Button>
        </>
      )}
      {card.canCancel ? (
        <details>
          <summary className="cursor-pointer">Отменить лот</summary>
          <form
            className="stack mt-3"
            onSubmit={(e) => {
              e.preventDefault();
              const reason = String(new FormData(e.currentTarget).get('reason'));
              if (confirm('Отменить лот без возможности восстановления?'))
                void action.run(async () => {
                  await api('post', '/auctions/{id}/cancel', {
                    params,
                    key: crypto.randomUUID(),
                    body: { expectedVersion, reason },
                  });
                  refresh();
                });
            }}
          >
            <Field>
              <FieldLabel htmlFor="reason">Причина отмены</FieldLabel>
              <Input name="reason" id="reason" required minLength={5} maxLength={500} />
            </Field>
            <Button variant="destructive" disabled={action.busy || disabled}>
              Подтвердить отмену
            </Button>
          </form>
        </details>
      ) : (
        card.status === 'PUBLISHED' && (
          <small>
            Отмена недоступна:{' '}
            {card.bidCount ? 'есть принятые ставки' : 'проверьте роль и срок торгов'}.
          </small>
        )
      )}
      {action.feedback}
    </>
  );
}
