"use client";

import { useEffect, useState } from "react";
import { useSession } from "@/entities/session";
import { useWallet } from "@/entities/wallet";
import type { Schema } from "@/shared/api";
import { commandIntent, money } from "@/shared/lib";
import { useDateFormatter } from "@/shared/lib/client";
import { Badge, Button, Link, Loading, LoadingRows, useAction } from "@/shared/ui";
import { useDevTools } from "../model/use-devtools";
import { BotActivity } from "./bot-activity";
import { BotSettings } from "./bot-settings";

function intent(userId: string, organizationId: string) {
  return commandIntent(
    sessionStorage,
    { userId, organizationId, operation: "DEVTOOLS_CREDIT", resourceId: "wallet" },
    () => ({}),
    null,
  );
}

function Credit({
  initial,
  connected,
  credit,
}: {
  initial: Schema["Wallet"];
  connected: boolean;
  credit: ReturnType<typeof useDevTools>["credit"];
}) {
  const session = useSession();
  const { org, user, href } = session;
  const wallet = useWallet(session, initial);
  const action = useAction();
  const [step, setStep] = useState<"ready" | "confirm" | { key: string } | "paid" | "blocked">();

  useEffect(() => {
    try {
      const saved = intent(user.id, org.id).inspect(Date.now());

      setStep(saved ? { key: saved.key } : "ready");
    } catch {
      setStep("blocked");
    }
  }, [org.id, user.id]);

  async function confirm() {
    if (step !== "confirm" && typeof step !== "object") return;

    let store: ReturnType<typeof intent>;
    let key: string;

    try {
      store = intent(user.id, org.id);
      const pending =
        step === "confirm"
          ? store.confirm({}, Date.now(), () => crypto.randomUUID())
          : store.retry(step.key, Date.now());

      if (!pending) return setStep("blocked");
      key = pending.key;
    } catch {
      return setStep("blocked");
    }

    setStep({ key });
    await credit(key);
    store.finish(key);
    setStep("paid");
    await wallet.refetch();
  }

  return (
    <section id="wallet" className="panel stack">
      <div className="split">
        <h2 className="mb-0">Учебный кошелёк</h2>
        <Link href={href("/wallet")}>Выписка →</Link>
      </div>
      <div>
        <small>Доступно для ставок · {org.name}</small>
        {wallet.error || !wallet.data ? (
          <Loading error={wallet.error} />
        ) : (
          <p className="amount text-2xl font-bold">{money(wallet.data.availableMinor)}</p>
        )}
      </div>
      {step === "blocked" ? (
        <p role="alert">
          Не удалось проверить предыдущую операцию. Проверьте выписку перед новым пополнением.
        </p>
      ) : step === "confirm" || typeof step === "object" ? (
        <>
          <p>
            {step === "confirm"
              ? `Зачислить 150 000 ₽ на кошелёк компании «${org.name}»?`
              : "Проверяемая операция: 150 000 ₽. Повтор не создаст вторую проводку."}
          </p>
          <div className="row">
            <Button disabled={!connected || action.busy} onClick={() => action.run(confirm)}>
              {action.busy
                ? "Ожидаем квитанцию…"
                : typeof step === "object"
                  ? "Повторить пополнение"
                  : "Подтвердить пополнение"}
            </Button>
            {step === "confirm" && (
              <Button variant="outline" onClick={() => setStep("ready")}>
                Отмена
              </Button>
            )}
          </div>
        </>
      ) : (
        <>
          <p>За каждое подтверждённое пополнение компания получает 150 000 ₽ учебных средств.</p>
          <div>
            <Button
              variant="outline"
              disabled={!connected || !step || action.busy}
              onClick={() => setStep("confirm")}
            >
              Пополнить кошелёк
            </Button>
          </div>
          {step === "paid" && <p role="status">Зачислено 150 000 ₽</p>}
        </>
      )}
      {action.feedback}
    </section>
  );
}

export function DevToolsView({ initial }: { initial: Schema["Wallet"] }) {
  const { org, href } = useSession();
  const { state, toggle, credit } = useDevTools();
  const action = useAction();
  const date = useDateFormatter();
  const status = state === "offline" ? undefined : state;
  const run = status && "owned" in status && status.owned ? status : undefined;
  const busy = status?.running && !run;

  return (
    <div className="stack">
      <div className="split">
        <h1 className="mb-0">DevTools</h1>
        <Badge variant="secondary">Локальный стенд</Badge>
      </div>
      {state === "offline" && (
        <p role="alert">Нет связи с DevTools. Проверьте доступ и обновите страницу.</p>
      )}
      <div className="grid items-start gap-5 lg:grid-cols-2">
        <section className="panel stack min-w-0">
          <div className="split">
            <h2 className="mb-0">Торговые боты</h2>
            {status && (
              <Badge variant={status.running ? "default" : "outline"}>
                {busy ? "Стенд занят" : status.running ? "Работают" : "Выключены"}
              </Badge>
            )}
          </div>
          {!state && <LoadingRows label="Проверяем состояние ботов…" />}
          {busy && <p>Другой владелец уже запустил ботов. Дождитесь завершения торговой сессии.</p>}
          {run?.running && (
            <>
              <strong>До {date(new Date(run.until).toISOString())}</strong>
              {run.ready < run.settings.count && <p role="status">Готовим участников…</p>}
              {run.settings.bidding && (
                <p>
                  Ставки каждые {run.settings.bidMinSeconds}–{run.settings.bidMaxSeconds} с.
                  Приоритет лотов «{org.name}» — {run.settings.ownerShare} %. Предел —{" "}
                  {money(run.settings.maxBidMinor)}.
                </p>
              )}
              {run.settings.publishing && (
                <p>
                  Новый лот каждые {run.settings.lotMinSeconds}–{run.settings.lotMaxSeconds} с.
                  Стартовые цены от {money(run.settings.minStartMinor)} до{" "}
                  {money(run.settings.maxStartMinor)}.
                </p>
              )}
              <Button disabled={action.busy} onClick={() => action.run(() => toggle())}>
                {action.busy ? "Останавливаем…" : "Остановить ботов"}
              </Button>
              <small>
                После остановки можно изменить настройки. Принятые ставки и открытые торги
                сохранятся.
              </small>
            </>
          )}
          {status && !status.running && (
            <>
              <p>
                Боты торгуются за лоты компании «{org.name}» и друг друга. У каждого свой бюджет.
              </p>
              <BotSettings presets={status.presets} previous={run?.settings} start={toggle} />
            </>
          )}
          <Link href={href("/market?sort=newest")}>Новые лоты на торгах →</Link>
          {action.feedback}
        </section>
        <div className="stack min-w-0">
          <Credit initial={initial} connected={!!status} credit={credit} />
          {run && <BotActivity run={run} />}
        </div>
      </div>
    </div>
  );
}
