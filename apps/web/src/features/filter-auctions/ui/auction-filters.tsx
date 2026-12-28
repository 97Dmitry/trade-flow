import { useState } from "react";
import { useSession } from "@/entities/session";
import type { Schema } from "@/shared/api";
import { Button, Input, Link } from "@/shared/ui";

type Props = {
  query: string;
  categories: Schema["Category"][];
  invalid: boolean;
  onApply: (query: string) => void;
};

export function AuctionFilters({ query, categories, invalid, onApply }: Props) {
  const { org, href } = useSession();
  const p = new URLSearchParams(query);
  const field = (key: string) => p.get(key)?.trim() ?? "";
  const [text, setText] = useState(field("q"));
  const [sort, setSort] = useState(field("sort") || "ending_soon");

  return (
    <form
      action="/market"
      method="get"
      className="panel stack"
      onSubmit={(event) => {
        event.preventDefault();
        const filters = new URLSearchParams();

        for (const [name, value] of new FormData(event.currentTarget))
          if (typeof value === "string") filters.set(name, value);
        onApply(filters.toString());
      }}
    >
      <input type="hidden" name="org" value={org.id} />
      <div className="grid-fields">
        <label>
          Поиск
          <Input
            type="search"
            value={text}
            maxLength={160}
            onChange={(event) => {
              const value = event.currentTarget.value;

              setText(value);
              if (!value.trim() && sort === "relevance") setSort("ending_soon");
            }}
            name="q"
            placeholder="Название или описание"
          />
        </label>
        <label>
          Категория
          <select name="category" key={categories.length} defaultValue={field("category")}>
            <option value="">Все категории</option>
            {categories.map((c) => (
              <option value={c.code} key={c.id}>
                {c.label}
              </option>
            ))}
          </select>
        </label>
        <label>
          Город
          <Input maxLength={80} defaultValue={field("city")} name="city" placeholder="Любой" />
        </label>
        <label>
          Статус
          <select name="phase" defaultValue={field("phase")}>
            <option value="">Все открытые</option>
            <option value="LIVE">Идут торги</option>
            <option value="SCHEDULED">Запланированы</option>
            <option value="SETTLING">Подведение итогов</option>
          </select>
        </label>
      </div>
      <div className="grid-fields">
        <label>
          Цена от, ₽<Input name="min" defaultValue={field("min")} inputMode="decimal" />
        </label>
        <label>
          Цена до, ₽<Input name="max" defaultValue={field("max")} inputMode="decimal" />
        </label>
        <label>
          Сортировка
          <select name="sort" value={sort} onChange={(event) => setSort(event.currentTarget.value)}>
            <option value="ending_soon">Скоро закончатся</option>
            <option value="relevance" disabled={!text.trim()}>
              По релевантности
            </option>
            <option value="newest">Сначала новые</option>
            <option value="price_asc">Сначала дешевле</option>
            <option value="price_desc">Сначала дороже</option>
          </select>
        </label>
        <div className="row self-end">
          <Button type="submit">Применить</Button>
          <Link href={href("/market")}>Сбросить</Link>
        </div>
      </div>
      {invalid && (
        <p role="alert">Проверьте диапазон цен в рублях. Допустимо до двух знаков после запятой.</p>
      )}
    </form>
  );
}
