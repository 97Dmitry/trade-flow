import type { Schema } from "@/shared/api";
import { money } from "@/shared/lib";
import { Button, Field, FieldGroup, FieldLabel, Input, Link } from "@/shared/ui";
import { useDraftForm } from "../model/use-draft-form";
import { LotPreview } from "./lot-preview";

export function LotEditor({
  initial,
  categories,
}: {
  initial?: Schema["Card"];
  categories: Schema["Category"][];
}) {
  const form = useDraftForm(initial);
  const { register, action, latest, pending, review, href } = form;

  return (
    <form className="trade" onSubmit={form.submit}>
      <fieldset className="panel stack" disabled={action.busy || !!pending}>
        <h2>Партия</h2>
        <FieldGroup>
          <Field>
            <FieldLabel htmlFor="title">Название *</FieldLabel>
            <Input id="title" {...register("title")} required minLength={5} maxLength={140} />
          </Field>
          <Field>
            <FieldLabel htmlFor="description">Описание</FieldLabel>
            <textarea
              id="description"
              rows={4}
              minLength={20}
              maxLength={5000}
              {...register("description")}
            />
          </Field>
          <div className="grid-fields">
            <label>
              Категория
              <select {...register("categoryId")}>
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
              <Input {...register("city")} minLength={2} maxLength={80} />
            </label>
            <label>
              Количество
              <Input type="number" min={1} max={1000000} {...register("quantity")} />
            </label>
            <label>
              Единица измерения
              <Input placeholder="шт." {...register("unit")} maxLength={20} />
            </label>
          </div>
        </FieldGroup>
        <h2 className="mt-4">Условия торгов</h2>
        <div className="grid-fields">
          <label>
            Цена всей партии, ₽<Input inputMode="decimal" {...register("start")} />
          </label>
          <label>
            Минимальный шаг, ₽<Input inputMode="decimal" {...register("step")} />
          </label>
          <label>
            Продолжительность, с
            <Input
              type="number"
              min={120}
              max={604800}
              placeholder="От 120 до 604800"
              {...register("duration")}
            />
          </label>
          <label>
            Начало по местному времени
            <Input type="datetime-local" {...register("startsAt")} />
          </label>
        </div>
        <small>
          Часовой пояс: {form.timeZone}. Без даты торги начнутся сразу после публикации.
        </small>
      </fieldset>
      <aside className="panel stack">
        <LotPreview fields={form.fields} />
        {form.conflict && (
          <div className="warning stack" role="alert">
            Лот изменился. Ваш ввод сохранён.
            <Button type="button" variant="outline" onClick={form.reread} disabled={action.busy}>
              Перечитать данные
            </Button>
            {latest && (
              <>
                <p>
                  Версия {latest.version}: {latest.title}, {money(latest.startMinor)}.{" "}
                  <a href={href("/auctions/" + latest.id)} target="_blank" rel="noreferrer">
                    Сравнить
                  </a>
                </p>
                {latest.canEdit && (
                  <Button type="button" onClick={form.acceptVersion} disabled={action.busy}>
                    Использовать мой ввод
                  </Button>
                )}
              </>
            )}
          </div>
        )}
        {form.storageError && (
          <p role="alert">Не удалось проверить запись о создании лота в этой вкладке.</p>
        )}
        {pending?.status === "pending" && (
          <div className="warning stack" role="alert">
            Результат создания лота неизвестен. Повторим исходный запрос с тем же ключом.
            {form.loginRequired && (
              <Link href={`/login?next=${encodeURIComponent(href("/auctions/new"))}`}>
                Войти снова и вернуться к проверке
              </Link>
            )}
            <Button type="button" disabled={action.busy} onClick={() => form.retry(pending.key)}>
              Проверить результат
            </Button>
          </div>
        )}
        {pending?.status === "expired" && (
          <div className="warning stack" role="alert">
            Срок защиты от повторного создания истёк. Проверьте, появился ли лот.
            <Button type="button" disabled={action.busy} onClick={() => form.check(pending.key)}>
              Перечитать мои лоты
            </Button>
            {review && (
              <>
                {review.items.map((lot) => (
                  <Link key={lot.id} href={href("/auctions/" + lot.id)}>
                    {lot.title}
                  </Link>
                ))}
                <a href={href("/workspace")} target="_blank" rel="noreferrer">
                  Все мои лоты
                </a>
                <Button type="button" disabled={action.busy} onClick={form.acknowledge}>
                  Список проверен, начать новый черновик
                </Button>
              </>
            )}
          </div>
        )}
        {action.feedback}
        <Button disabled={form.blocked}>Сохранить черновик</Button>
      </aside>
    </form>
  );
}
