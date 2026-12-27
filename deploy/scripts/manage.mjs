import { create, open, parseArgs } from "./cluster.mjs";
import { candidate, deploy, down, estimate, rollback, smoke, status, up } from "./release.mjs";
import { application, gitops, pauseGit, revertGit, stateOf, updateGit } from "./gitops.mjs";
import { verifiedBackup } from "./backup.mjs";
import { report } from "./report.mjs";
import { withHeadlamp } from "./headlamp-session.mjs";

const opts = parseArgs(process.argv.slice(2));

if (opts.command === "budget") console.log(JSON.stringify(estimate(opts), null, 2));
else {
  const c = ["up", "gitops"].includes(opts.command)
    ? create({ ...opts, mode: opts.command === "up" ? "helm" : "gitops" })
    : open();
  const viaGit = c.s.mode === "gitops";

  try {
    switch (opts.command) {
      case "headlamp":
        await withHeadlamp(c, opts.port);
        break;
      case "gitops":
        await gitops(c);
        report(c, "startup");
        break;
      case "up":
        await up(c);
        report(c, "startup");
        break;
      case "deploy":
        if (viaGit)
          await updateGit(c, c.s.pendingGit?.target ?? { ...candidate(c), rollout: "release" });
        else await deploy(c);
        report(c, "upgrade");
        break;
      case "rollback":
        if (viaGit) await revertGit(c);
        else await rollback(c);
        break;
      case "backup":
        await verifiedBackup(c);
        break;
      case "down":
        if (viaGit && !opts.disposable) await pauseGit(c);
        else down(c, opts.disposable);
        break;

      case "status": {
        const current = status(c);
        if (viaGit && c.s.pendingGit)
          current.pendingGit = {
            action: c.s.pendingGit.action,
            phase: c.s.pendingGit.phase,
            revision: c.s.pendingGit.revision,
          };
        if (viaGit && c.s.release) current.argo = stateOf(application(c));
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
  }
}
