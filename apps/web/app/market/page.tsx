'use client';
import { useQuery } from '@tanstack/react-query';
import { useSession } from '@/shared/auth';
import { Loading, NextPage, params, Badge, Button, Input } from '@/shared/ui';
import { date, minor, money, phases } from '@/shared/lib/format';

export default function Market() {
  const { api, org } = useSession();
  const p = params(),
    field = (key: string) => p.get(key)?.trim() || undefined;
  const phase = field('phase'),
    sort = field('sort');
  const min = minor(field('min') ?? ''),
    max = minor(field('max') ?? '');
  const invalid =
    (field('min') && !min) || (field('max') && !max) || (min && max && BigInt(min) > BigInt(max));
  const categories = useQuery({
    queryKey: ['categories', org.id],
    queryFn: ({ signal }) => api('get', '/categories', { signal }),
  });
  const lots = useQuery({
    queryKey: ['market', org.id, p.toString()],
    enabled: !invalid,
    refetchInterval: 15000,
    queryFn: ({ signal }) =>
      api('get', '/auctions', {
        signal,
        query: {
          cursor: field('cursor'),
          q: field('q'),
          city: field('city'),
          category: field('category'),
          minPriceMinor: min ?? undefined,
          maxPriceMinor: max ?? undefined,
          phase:
            phase === 'LIVE' || phase === 'SCHEDULED' || phase === 'SETTLING' ? phase : undefined,
          sort:
            sort === 'price_asc' || sort === 'price_desc' || sort === 'newest'
              ? sort
              : 'ending_soon',
        },
      }),
  });
  return (
    <div className="stack">
      <div className="split">
        <div>
          <p className="kicker">{org.name}</p>
          <h1 className="mb-0">Биржа лотов</h1>
        </div>
        {['OWNER', 'MANAGER'].includes(org.role) && (
          <Button asChild>
            <a href="/auctions/new">＋ Создать лот</a>
          </Button>
        )}
      </div>
      <form className="panel stack">
        <div className="grid-fields">
          <label>
            Поиск
            <Input
              type="search"
              defaultValue={field('q')}
              name="q"
              placeholder="Название или описание"
            />
          </label>
          <label>
            Категория
            <select
              name="category"
              key={categories.data?.items.length}
              defaultValue={field('category')}
            >
              <option value="">Все категории</option>
              {categories.data?.items.map((c) => (
                <option value={c.code} key={c.id}>
                  {c.label}
                </option>
              ))}
            </select>
          </label>
          <label>
            Город
            <Input defaultValue={field('city')} name="city" placeholder="Любой" />
          </label>
          <label>
            Статус
            <select name="phase" defaultValue={phase}>
              <option value="">Все открытые</option>
              <option value="LIVE">Идут торги</option>
              <option value="SCHEDULED">Запланированы</option>
              <option value="SETTLING">Подведение итогов</option>
            </select>
          </label>
        </div>
        <div className="grid-fields">
          <label>
            Цена от, ₽<Input name="min" defaultValue={field('min')} inputMode="decimal" />
          </label>
          <label>
            Цена до, ₽<Input name="max" defaultValue={field('max')} inputMode="decimal" />
          </label>
          <label>
            Сортировка
            <select name="sort" defaultValue={sort}>
              <option value="ending_soon">Скоро закончатся</option>
              <option value="newest">Сначала новые</option>
              <option value="price_asc">Сначала дешевле</option>
              <option value="price_desc">Сначала дороже</option>
            </select>
          </label>
          <div className="row self-end">
            <Button>Применить</Button>
            <a href="/market">Сбросить</a>
          </div>
        </div>
        {invalid && (
          <p role="alert">
            Проверьте диапазон цен в рублях. Допустимо до двух знаков после запятой.
          </p>
        )}
        {categories.error && <Loading error={categories.error} />}
      </form>
      {!invalid &&
        (!lots.data || lots.error ? (
          <Loading error={lots.error} />
        ) : lots.data.items.length ? (
          <>
            <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
              {lots.data.items.map((l) => (
                <a href={'/auctions/' + l.id} className="listing" key={l.id}>
                  <div className="split">
                    <Badge variant={l.phase === 'LIVE' ? 'secondary' : 'outline'}>
                      {phases[l.phase]}
                    </Badge>
                    <small>{l.city}</small>
                  </div>
                  <div className="grow">
                    <small>
                      {l.category} · {l.quantity} {l.unit}
                    </small>
                    <h2 className="my-2">{l.title}</h2>
                    <p>{l.sellerName}</p>
                  </div>
                  <div className="border-t pt-4">
                    <small>
                      {l.bidCount ? 'Текущая' : 'Стартовая'} цена · Ставок: {l.bidCount}
                    </small>
                    <p className="text-2xl font-bold">{money(l.amountMinor)}</p>
                  </div>
                  <div className="split">
                    <time>
                      {l.phase === 'SCHEDULED'
                        ? 'Старт ' + date(l.startsAt)
                        : 'До ' + date(l.endsAt)}
                    </time>
                    <span className="text-primary">Открыть →</span>
                  </div>
                </a>
              ))}
            </div>
            <NextPage cursor={lots.data.nextCursor} />
          </>
        ) : (
          <p className="panel">
            Открытых лотов по этим условиям нет. <a href="/market">Показать все</a>
          </p>
        ))}
    </div>
  );
}
