import { useState } from "react";
import { decimal } from "@/shared/lib";
import {
  Button,
  Field,
  FieldGroup,
  FieldLabel,
  FieldLegend,
  FieldSet,
  Input,
  useAction,
} from "@/shared/ui";
import { readSettings, type Presets, type Settings } from "../model/simulation";

type Props = {
  presets: Presets;
  previous?: Settings;
  start: (settings: Settings) => Promise<void>;
};

function RangeField({
  name,
  label,
  value,
  min,
  max,
}: {
  name: keyof Settings;
  label: string;
  value: string | number;
  min?: number;
  max?: number;
}) {
  const rubles = typeof value === "string";

  return (
    <Field className="gap-1.5">
      <FieldLabel htmlFor={name}>{label}</FieldLabel>
      <Input
        id={name}
        name={name}
        required
        type={rubles ? "text" : "number"}
        inputMode={rubles ? "decimal" : "numeric"}
        min={min}
        max={max}
        defaultValue={rubles ? decimal(value) : value}
      />
    </Field>
  );
}

function Options({ values }: { values: Settings }) {
  const [bidding, setBidding] = useState(values.bidding);
  const [publishing, setPublishing] = useState(values.publishing);
  const [solo, setSolo] = useState(values.count === 1);

  return (
    <FieldGroup className="gap-4">
      <div className="grid grid-cols-2 gap-3">
        <Field className="gap-1.5">
          <FieldLabel htmlFor="count">Ботов</FieldLabel>
          <Input
            id="count"
            name="count"
            required
            type="number"
            min={1}
            max={100}
            defaultValue={values.count}
            onChange={(e) => setSolo(e.target.value === "1")}
          />
        </Field>
        <RangeField name="minutes" label="Сеанс, мин" min={1} max={30} value={values.minutes} />
      </div>
      {solo && (
        <small>
          Один бот может покупать ваши лоты. Для встречных ставок на лотах самих ботов нужны хотя бы
          три участника.
        </small>
      )}
      <div className="row">
        <FieldLabel>
          <input
            type="checkbox"
            name="bidding"
            checked={bidding}
            onChange={(e) => setBidding(e.target.checked)}
          />
          Делать ставки
        </FieldLabel>
        <FieldLabel>
          <input
            type="checkbox"
            name="publishing"
            checked={publishing}
            onChange={(e) => setPublishing(e.target.checked)}
          />
          Создавать лоты
        </FieldLabel>
      </div>
      <small>
        Интервалы действуют на всю группу. Боты выбирают случайную паузу в заданных пределах.
      </small>
      <FieldSet disabled={!bidding} hidden={!bidding} className="gap-3 disabled:hidden">
        <FieldLegend>Ставки</FieldLegend>
        <div className="grid grid-cols-2 gap-3">
          <RangeField
            name="bidMinSeconds"
            label="Пауза от, с"
            min={1}
            max={300}
            value={values.bidMinSeconds}
          />
          <RangeField
            name="bidMaxSeconds"
            label="Пауза до, с"
            min={1}
            max={300}
            value={values.bidMaxSeconds}
          />
        </div>
        <RangeField
          name="ownerShare"
          label="Приоритет ваших лотов, %"
          min={0}
          max={100}
          value={values.ownerShare}
        />
        <small>
          0 % — только лоты ботов, 100 % — только ваши. При промежуточных значениях боты
          переключатся на другую группу, если нет подходящих лотов.
        </small>
        <details>
          <summary className="cursor-pointer">Лимиты и шаг ставки</summary>
          <div className="grid-fields mt-3">
            <RangeField
              name="bidsPerLot"
              label="Ставок на лот за сеанс"
              min={1}
              max={30}
              value={values.bidsPerLot}
            />
            <RangeField
              name="maxSteps"
              label="Шагов за ставку, до"
              min={1}
              max={5}
              value={values.maxSteps}
            />
            <RangeField name="maxBidMinor" label="Предел ставки, ₽" value={values.maxBidMinor} />
          </div>
        </details>
      </FieldSet>
      <FieldSet disabled={!publishing} hidden={!publishing} className="gap-3 disabled:hidden">
        <FieldLegend>Публикации</FieldLegend>
        <div className="grid grid-cols-2 gap-3">
          <RangeField
            name="lotMinSeconds"
            label="Пауза от, с"
            min={5}
            max={900}
            value={values.lotMinSeconds}
          />
          <RangeField
            name="lotMaxSeconds"
            label="Пауза до, с"
            min={5}
            max={900}
            value={values.lotMaxSeconds}
          />
        </div>
        <details>
          <summary className="cursor-pointer">Цены и длительность торгов</summary>
          <div className="mt-3 grid grid-cols-2 gap-3">
            <RangeField name="minStartMinor" label="Цена от, ₽" value={values.minStartMinor} />
            <RangeField name="maxStartMinor" label="Цена до, ₽" value={values.maxStartMinor} />
            <RangeField
              name="minDurationMinutes"
              label="Время от, мин"
              min={2}
              max={120}
              value={values.minDurationMinutes}
            />
            <RangeField
              name="maxDurationMinutes"
              label="Время до, мин"
              min={2}
              max={120}
              value={values.maxDurationMinutes}
            />
          </div>
        </details>
      </FieldSet>
    </FieldGroup>
  );
}

export function BotSettings({ presets, previous, start }: Props) {
  const [profile, setProfile] = useState<keyof Presets | "previous">(
    previous ? "previous" : "active",
  );
  const values = profile === "previous" ? (previous ?? presets.active) : presets[profile];
  const action = useAction();

  return (
    <form
      className="stack"
      onSubmit={(event) => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);

        void action.run(async () => start(readSettings(data, values)));
      }}
    >
      <Field>
        <FieldLabel htmlFor="bot-profile">Профиль торгов</FieldLabel>
        <select
          id="bot-profile"
          value={profile}
          onChange={(e) => setProfile(e.target.value as typeof profile)}
        >
          {previous && <option value="previous">Последний запуск</option>}
          <option value="calm">Спокойный</option>
          <option value="active">Активный</option>
          <option value="rush">Ажиотаж</option>
        </select>
      </Field>
      <Options key={profile} values={values} />
      {action.feedback}
      <Button type="submit" disabled={action.busy}>
        {action.busy ? "Запускаем…" : "Запустить ботов"}
      </Button>
    </form>
  );
}
