'use client';
import { useState, useRef } from 'react';
import { useForm } from 'react-hook-form';
import { useQuery } from '@tanstack/react-query';
import { ApiError, type Schema } from '@/shared/api';
import { useSession } from '@/shared/auth';
import { Loading, useAction, Button, Field, FieldGroup, FieldLabel, Input } from '@/shared/ui';
import { decimal, minor, money } from '@/shared/lib/format';

function localDate(iso?: string | null) {
  if (!iso) return '';
  const d = new Date(iso);
  return new Date(+d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}
type Fields = {
  title: string;
  description: string;
  city: string;
  categoryId: string;
  quantity: string;
  unit: string;
  start: string;
  step: string;
  duration: string;
  startsAt: string;
};
function Draft({
  initial,
  categories,
}: {
  initial?: Schema['Card'];
  categories: Schema['Category'][];
}) {
  const { api } = useSession(),
    action = useAction();
  const [version, setVersion] = useState(initial?.version),
    [conflict, warn] = useState(false);
  const [latest, setLatest] = useState<Schema['Card']>();
  const attempt = useRef<{ key: string; signature: string } | null>(null);
  const { register, handleSubmit, watch } = useForm<Fields>({
    defaultValues: {
      title: initial?.title,
      description: initial?.description ?? '',
      city: initial?.city ?? '',
      categoryId: initial?.categoryId ?? '',
      quantity: String(initial?.quantity ?? ''),
      unit: initial?.unit ?? '',
      start: decimal(initial?.startMinor),
      step: decimal(initial?.stepMinor),
      duration: String(initial?.durationSeconds ?? ''),
      startsAt: localDate(initial?.startsAt),
    },
  });
  const fields = watch();
  function price(raw: string) {
    if (!raw) return undefined;
    const amount = minor(raw);
    if (!amount || amount === '0' || BigInt(amount) > 100000000000000n)
      throw Error('Введите положительную цену и шаг в рублях, до двух знаков после запятой.');
    return amount;
  }
  async function save(d: Fields) {
    const body = {
      title: d.title.trim(),
      description: d.description.trim() || undefined,
      city: d.city.trim() || undefined,
      categoryId: d.categoryId || undefined,
      unit: d.unit.trim() || undefined,
      quantity: d.quantity ? Number(d.quantity) : undefined,
      startMinor: price(d.start),
      stepMinor: price(d.step),
      durationSeconds: d.duration ? Number(d.duration) : undefined,
      startsAt: d.startsAt ? new Date(d.startsAt).toISOString() : 'now',
    };
    const signature = JSON.stringify({ body, version });
    if (attempt.current?.signature !== signature)
      attempt.current = { signature, key: crypto.randomUUID() };
    const { key } = attempt.current;
    try {
      const saved =
        initial && version
          ? await api('patch', '/auctions/{id}', {
              params: { id: initial.id },
              body: { ...body, expectedVersion: version },
              key,
            })
          : await api('post', '/auctions', { key, body });
      location.assign('/auctions/' + saved.id);
    } catch (e) {
      if (e instanceof ApiError && e.data.code === 'VERSION_CONFLICT') {
        warn(true);
        return;
      }
      throw e;
    }
  }
  return (
    <form className="trade" onSubmit={handleSubmit((d) => action.run(() => save(d)))}>
      <section className="panel stack">
        <h2>Партия</h2>
        <FieldGroup>
          <Field>
            <FieldLabel htmlFor="title">Название *</FieldLabel>
            <Input id="title" {...register('title')} required minLength={5} maxLength={140} />
          </Field>
          <Field>
            <FieldLabel htmlFor="description">Описание</FieldLabel>
            <textarea
              id="description"
              rows={4}
              minLength={20}
              maxLength={5000}
              {...register('description')}
            />
          </Field>
          <div className="grid-fields">
            <label>
              Категория
              <select {...register('categoryId')}>
                <option value="">Выберите категорию</option>
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.label}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Город
              <Input {...register('city')} minLength={2} maxLength={80} />
            </label>
            <label>
              Количество
              <Input type="number" min={1} max={1000000} {...register('quantity')} />
            </label>
            <label>
              Единица измерения
              <Input placeholder="шт." {...register('unit')} maxLength={20} />
            </label>
          </div>
        </FieldGroup>
        <h2 className="mt-4">Условия торгов</h2>
        <div className="grid-fields">
          <label>
            Цена всей партии, ₽<Input inputMode="decimal" {...register('start')} />
          </label>
          <label>
            Минимальный шаг, ₽<Input inputMode="decimal" {...register('step')} />
          </label>
          <label>
            Продолжительность, с
            <Input
              type="number"
              min={120}
              max={604800}
              placeholder="От 120 до 604800"
              {...register('duration')}
            />
          </label>
          <label>
            Начало по местному времени
            <Input type="datetime-local" {...register('startsAt')} />
          </label>
        </div>
        <small>Без даты торги начнутся сразу после публикации.</small>
      </section>
      <aside className="panel stack">
        <p className="kicker">Предпросмотр</p>
        <h2>{fields.title || 'Новый лот'}</h2>
        <p>
          {fields.city} · {fields.quantity} {fields.unit}
        </p>
        <div className="trade-head">
          <small>Стартовая цена</small>
          <p className="price">{money(minor(fields.start ?? ''))}</p>
          <small>Шаг {money(minor(fields.step ?? ''))}</small>
        </div>
        <p>Для черновика достаточно названия. Перед публикацией заполните все условия.</p>
        {conflict && initial && (
          <div className="warning stack" role="alert">
            Лот изменился. Ваш ввод сохранён.
            <Button
              type="button"
              variant="outline"
              onClick={() =>
                action.run(async () =>
                  setLatest(await api('get', '/auctions/{id}', { params: { id: initial.id } })),
                )
              }
            >
              Перечитать данные
            </Button>
            {latest && (
              <>
                <p>
                  Версия {latest.version}: {latest.title}, {money(latest.startMinor)}.{' '}
                  <a href={'/auctions/' + latest.id} target="_blank" rel="noreferrer">
                    Сравнить
                  </a>
                </p>
                {latest.canEdit && (
                  <Button
                    type="button"
                    onClick={() => {
                      setVersion(latest.version);
                      warn(false);
                      setLatest(undefined);
                    }}
                  >
                    Использовать мой ввод
                  </Button>
                )}
              </>
            )}
          </div>
        )}
        {action.feedback}
        <Button disabled={action.busy || conflict}>Сохранить черновик</Button>
      </aside>
    </form>
  );
}

export function LotEditor({ id }: { id?: string }) {
  const { api, org } = useSession();
  const query = useQuery({
    queryKey: ['draft', org.id, id],
    queryFn: async ({ signal }) => {
      const [categories, initial] = await Promise.all([
        api('get', '/categories', { signal }),
        id ? api('get', '/auctions/{id}', { params: { id }, signal }) : undefined,
      ]);
      return { categories: categories.items, initial };
    },
  });
  if (!query.data || query.error) return <Loading error={query.error} />;
  if (!['OWNER', 'MANAGER'].includes(org.role) || (id && !query.data.initial?.canEdit))
    return <p role="alert">Редактирование недоступно</p>;
  return (
    <>
      <h1>{id ? 'Редактирование лота' : 'Новый лот'}</h1>
      <Draft {...query.data} />
    </>
  );
}
