import { minor, money } from "@/shared/lib/money";
import type { Fields } from "../model/draft-fields";

export function LotPreview({ fields }: { fields: Fields }) {
  return (
    <>
      <p className="kicker">Предпросмотр</p>
      <h2>{fields.title || "Новый лот"}</h2>
      <p>
        {fields.city} · {fields.quantity} {fields.unit}
      </p>
      <div className="trade-head">
        <small>Стартовая цена</small>
        <p className="price">{money(minor(fields.start ?? ""))}</p>
        <small>Шаг {money(minor(fields.step ?? ""))}</small>
      </div>
      <p>Для черновика достаточно названия. Перед публикацией заполните все условия.</p>
    </>
  );
}
