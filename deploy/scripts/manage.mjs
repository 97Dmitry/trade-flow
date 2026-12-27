import { create, open, parseArgs } from "./cluster.mjs";
import { deploy, down, estimate, rollback, smoke, status, up } from "./release.mjs";
import { verifiedBackup } from "./backup.mjs";
import { report } from "./report.mjs";

const opts = parseArgs(process.argv.slice(2));

if (opts.command === "budget") console.log(JSON.stringify(estimate(opts), null, 2));
else {
  const c = opts.command === "up" ? create({ ...opts, mode: "helm" }) : open();

  try {
    switch (opts.command) {
      case "up":
        await up(c);
        report(c, "startup");
        break;
      case "deploy":
        await deploy(c);
        report(c, "upgrade");
        break;
      case "rollback":
        await rollback(c);
        break;
      case "backup":
        await verifiedBackup(c);
        break;
      case "down":
        down(c, opts.disposable);
        break;
      case "status":
        console.log(JSON.stringify(status(c), null, 2));
        break;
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
