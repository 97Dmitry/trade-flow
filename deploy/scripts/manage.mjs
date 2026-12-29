import { openSync, closeSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { create, open, panelPort, parseArgs } from "./cluster.mjs";
import { candidate, deploy, down, estimate, rollback, smoke, status, up } from "./release.mjs";
import {
  application,
  gitops,
  pauseGit,
  recoverGit,
  recoveryStatus,
  revertGit,
  stateOf,
  updateGit,
} from "./gitops.mjs";
import { verifiedBackup } from "./backup.mjs";
import { retireImages } from "./images.mjs";
import { lastPanelEviction, report } from "./report.mjs";
import { withHeadlamp } from "./headlamp-session.mjs";
import { automatic, checkPort, control, ensurePanel, panelStatus } from "./headlamp-auto.mjs";

const opts = parseArgs(process.argv.slice(2));
if (opts.command === "destroy" && !process.env.TF_KIND)
  throw Error("Для удаления явно укажите TF_KIND");

async function headlamp(c) {
  if (opts.stop) {
    const result = await control(c, "stop");

    console.log(result ? "Headlamp остановлен" : "Фоновый процесс Headlamp не запущен");
  } else if (automatic(c.s)) {
    if (opts.explicitPort && opts.port !== panelPort(c.s))
      throw Error("Используйте порт Headlamp, выбранный при создании стенда");
    await ensurePanel(c);
  } else await withHeadlamp(c, opts.port);
}

async function helmChange(c, apply) {
  const stopped = await control(c, "stop");

  try {
    const target = c.s.transition?.target ?? c.s.previous;
    if (opts.devtools || (opts.command === "rollback" && target?.devtools))
      await checkPort(panelPort(c.s));
    await apply();
  } catch (error) {
    // При неудаче deploy может уже восстановить прежний принятый выпуск.
    if (stopped && automatic(c.s))
      await ensurePanel(c).catch(() => console.error("Для возврата панели: pnpm k8s:headlamp"));
    throw error;
  }

  // Панель не участвует в Helm-транзакции и не может откатить успешный выпуск.
  if (opts.command !== "down" && automatic(c.s)) {
    try {
      await ensurePanel(c);
    } catch (cause) {
      throw Error("Выпуск принят. Headlamp не запущен; повторите pnpm k8s:headlamp", { cause });
    }
  }
}

if (opts.command === "budget") console.log(JSON.stringify(estimate(opts), null, 2));
else {
  let c = ["up", "gitops"].includes(opts.command)
    ? create({ ...opts, mode: opts.command === "up" ? "helm" : "gitops" })
    : open();
  const viaGit = c.s.mode === "gitops";
  if (opts.devtools && (viaGit || c.s.staging)) throw Error("DevTools: только локальный Helm");

  let fd;

  if (opts.command !== "status") {
    // Блокируем каталог, поскольку state.json сохраняется через rename.
    fd = openSync(c.dir, "r");
    const lock = spawnSync("flock", ["-n", "3"], { stdio: ["ignore", "ignore", "ignore", fd] });
    if (lock.status !== 0) throw Error("Не получена блокировка стенда (flock)");

    const current = open();
    if (current.s.id !== c.s.id || current.s.mode !== c.s.mode)
      throw Error("Сменился владелец стенда");
    c = current;
  }

  try {
    switch (opts.command) {
      case "headlamp":
        await headlamp(c);
        break;
      case "gitops":
        await gitops(c);
        report(c, "startup");
        break;
      case "up":
        await helmChange(c, () => up(c, !!opts.devtools));
        report(c, "startup");
        break;
      case "deploy":
        if (viaGit)
          await updateGit(c, c.s.pendingGit?.target ?? { ...candidate(c), rollout: "release" });
        else await helmChange(c, () => deploy(c, !!opts.devtools));
        report(c, "upgrade");
        break;
      case "rollback":
        if (viaGit) await revertGit(c);
        else await helmChange(c, () => rollback(c));
        break;
      case "recover-git":
        await recoverGit(c);
        break;
      case "backup":
        await verifiedBackup(c);
        break;
      case "down":
        if (viaGit && !opts.disposable) await pauseGit(c);
        else if (viaGit) down(c, opts.disposable);
        else await helmChange(c, () => down(c, opts.disposable));
        break;
      case "destroy":
        if (await control(c, "status")) throw Error("Headlamp ещё активен");
        c.retire(opts.confirm);
        console.log(`Стенд ${c.s.name} и его тома удалены`);

        try {
          const { removed, retained, failed } = retireImages(c.s);

          console.log(
            `Образы ${c.s.namespace}: удалено ${removed}, сохранено ${retained}, ошибок ${failed}`,
          );
          if (failed) process.exitCode = 1;
        } catch {
          console.error(`Не удалось проверить список образов ${c.s.namespace} в Docker`);
          process.exitCode = 1;
        }

        break;

      case "status": {
        const current = status(c);

        current.headlamp = await panelStatus(c, current.pods);

        if (automatic(c.s) && current.headlamp.state !== "ready") {
          try {
            current.headlamp.lastEviction = lastPanelEviction(c);
          } catch {
            /* Отсутствие истории событий не должно скрывать состояние выпуска. */
          }
        }

        if (viaGit && c.s.pendingGit)
          current.pendingGit = {
            action: c.s.pendingGit.action,
            phase: c.s.pendingGit.phase,
            revision: c.s.pendingGit.revision,
            syncId: c.s.pendingGit.syncId,
            preceding: c.s.pendingGit.preceding,
          };

        if (viaGit) {
          current.recovery = recoveryStatus(c);

          if (c.s.release) {
            try {
              current.argo = stateOf(application(c));
            } catch {
              current.argo = { phase: "Unknown" };
            }
          }
        }

        console.log(JSON.stringify(current, null, 2));
        break;
      }

      case "smoke":
        await smoke(c);
        break;
      default:
        throw Error("Неизвестная операция");
    }
  } catch (error) {
    try {
      console.error(JSON.stringify(status(c)));
      report(c, "failure");
    } catch {
      /* Отказ чтения стенда сохраняет исходную причину. */
    }

    throw error;
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}
