import { useEffect, useRef, useState } from 'react';
import { useSession } from '@/shared/auth';
import { decimal, minor, money } from '@/shared/lib/format';
import { Button, Field, FieldLabel, Input } from '@/shared/ui';
import type { Snapshot } from './model/snapshot';
import { useBid } from './model/use-bid';

export function BidPanel({
  snapshot: { card, wallet },
  disabled,
  refresh,
}: {
  snapshot: Snapshot;
  disabled: boolean;
  refresh: () => void;
}) {
  const { org } = useSession(),
    bid = useBid(card.id, refresh);
  const [value, setValue] = useState(''),
    [changed, notify] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const amount = minor(value),
    minimum = card.nextMinAmountMinor;
  const available = wallet?.availableMinor;
  const low = !!(amount && minimum && BigInt(amount) < BigInt(minimum));
  const high = !!(amount && available && BigInt(amount) > BigInt(available));
  const invalid = !amount || low || high || !card.canBid || disabled || !wallet || !!bid.intent;
  useEffect(() => {
    if (dialog.current?.open) {
      dialog.current.close();
      notify(true);
    }
  }, [card.version, wallet?.version, disabled]);
  return (
    <>
      {wallet && (
        <dl className="split">
          <dt>Доступно</dt>
          <dd className="amount font-semibold" data-testid="available">
            {money(available)}
          </dd>
        </dl>
      )}
      <div aria-live="polite">
        {bid.outcome && (
          <p className={bid.outcome.ok ? 'success' : 'warning'}>
            {bid.outcome.ok ? '✓ ' : '⚠ '}
            {bid.outcome.message}
          </p>
        )}
        {bid.intent && (
          <div className="warning stack">
            <p>Проверяем ставку · {money(bid.intent.amountMinor)}</p>
            <Button variant="outline" disabled={bid.busy || !navigator.onLine} onClick={bid.retry}>
              Проверить ещё раз
            </Button>
          </div>
        )}
        {card.isLeading && (
          <p className="success">✓ Вы лидируете · В резерве {money(card.amountMinor)}</p>
        )}
        {card.participation === 'OUTBID' && <p className="warning">↗ Вашу ставку перебили</p>}
        {changed && (
          <p className="warning">Условия изменились. Проверьте сумму и подтвердите заново.</p>
        )}
      </div>
      {card.canBid && wallet && (
        <form
          className="stack"
          onSubmit={(e) => {
            e.preventDefault();
            if (!invalid) {
              notify(false);
              dialog.current?.showModal();
            }
          }}
        >
          <Field data-invalid={!!value && (!amount || low || high)}>
            <FieldLabel htmlFor="amount">Ставка за всю партию, ₽</FieldLabel>
            <Input
              id="amount"
              required
              inputMode="decimal"
              autoComplete="off"
              value={value}
              aria-describedby="minimum"
              aria-invalid={!!value && (!amount || low || high)}
              onChange={(e) => setValue(e.target.value)}
              disabled={!!bid.intent}
            />
            <small id="minimum">
              Минимум {money(minimum)} · Шаг {money(card.stepMinor)}
            </small>
            {value && (!amount || low || high) && (
              <p role="alert">
                {low
                  ? `Новый минимум: ${money(minimum)}`
                  : high
                    ? 'Недостаточно доступных средств'
                    : 'Укажите сумму с точностью до копейки'}
              </p>
            )}
          </Field>
          <Button
            type="button"
            variant="outline"
            disabled={!!bid.intent || disabled}
            onClick={() => setValue(decimal(minimum))}
          >
            Подставить минимум
          </Button>
          <Button disabled={invalid}>Сделать ставку</Button>
        </form>
      )}
      {!card.canBid && !card.isLeading && card.phase === 'LIVE' && (
        <p>
          Только просмотр ·{' '}
          {minimum ? 'Ставки для этой учётной записи недоступны' : 'Достигнут предел цены'}
        </p>
      )}
      <dialog ref={dialog} aria-labelledby="confirm-title">
        <h2 id="confirm-title">Подтвердите ставку</h2>
        <div className="stack">
          <p>
            {org.name} · Лот №{card.id.slice(0, 8)}
          </p>
          <p>{card.title}</p>
          <p className="price">{money(amount)}</p>
          <p>
            Останется доступно:{' '}
            <strong>
              {amount && available && money(String(BigInt(available) - BigInt(amount)))}
            </strong>
          </p>
          <div className="row">
            <Button variant="outline" onClick={() => dialog.current?.close()}>
              Назад
            </Button>
            <Button
              disabled={invalid}
              onClick={() => {
                if (!invalid && amount) {
                  dialog.current?.close();
                  bid.confirm(amount);
                }
              }}
            >
              Подтвердить
            </Button>
          </div>
        </div>
      </dialog>
    </>
  );
}
