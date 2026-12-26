import type { ReactNode } from 'react';
import { params, useAction } from './request';
import { Button } from './button';
import { Input } from './input';

export function readPeriod() {
  const p = params();
  function read(name: string) {
    const text = p.get(name);
    if (!text) return undefined;
    const d = new Date(text + 'T00:00');
    if (!Number.isFinite(+d)) return undefined;
    if (name === 'to') d.setDate(d.getDate() + 1);
    return d.toISOString();
  }
  return { from: read('from'), to: read('to') };
}
export function Period({
  children,
  download,
}: {
  children?: ReactNode;
  download?: () => Promise<string>;
}) {
  const p = params(),
    a = useAction();
  return (
    <form className="panel stack">
      <div className="grid-fields">
        <label>
          С даты
          <Input name="from" type="date" defaultValue={p.get('from') ?? ''} />
        </label>
        <label>
          По дату включительно
          <Input name="to" type="date" defaultValue={p.get('to') ?? ''} />
        </label>
        {children}
      </div>
      <div className="row">
        <Button>Применить</Button>
        <a href={location.pathname}>Сбросить</a>
        {download && (
          <Button
            type="button"
            disabled={a.busy}
            variant="outline"
            onClick={() =>
              a.run(async () => {
                const link = document.createElement('a');
                link.href = URL.createObjectURL(
                  new Blob([await download()], { type: 'text/csv;charset=utf-8' }),
                );
                link.download = `tradeflow-${location.pathname.slice(1)}.csv`;
                link.click();
                setTimeout(() => URL.revokeObjectURL(link.href), 1000);
              })
            }
          >
            Скачать CSV
          </Button>
        )}
      </div>
      {a.feedback}
    </form>
  );
}
export function Metrics({ items }: { items: [string, string | number][] }) {
  return (
    <dl className="metrics">
      {items.map(([name, value]) => (
        <div className="panel" key={name}>
          <dt>{name}</dt>
          <dd className="mt-2 text-2xl font-bold amount">{value}</dd>
        </div>
      ))}
    </dl>
  );
}
