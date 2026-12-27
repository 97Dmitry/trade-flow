import { stack } from "./lib/stack.mjs";

export function events(s, command, args) {
  let service;
  const extra = [];
  if (command === "bootstrap") service = "topics";
  else if (command === "status" || command === "verify") {
    service = "events-status";

    if (command === "status") {
      const output = s.compose(
        ["exec", "-T", "postgres", "df", "-Pk", "/var/lib/postgresql"],
        true,
      );
      const available = output.split("\n").at(-1).trim().split(/\s+/)[3];
      if (/^\d+$/.test(available))
        extra.push("-e", "TF_DISK_AVAILABLE_BYTES=" + String(BigInt(available) * 1024n));
    }
  } else if (command === "redrive") service = "events-redrive";
  else if (["export", "bootstrap-data"].includes(command)) {
    const i = args.indexOf("--consumer");
    if (i < 0 || !["analytics", "search"].includes(args[i + 1]))
      throw Error("Нужен --consumer analytics или --consumer search");
    service = "events-" + args[i + 1];
  } else throw Error("Unknown command");

  return s.compose([
    "run",
    "-T",
    "--rm",
    "--no-deps",
    ...extra,
    service,
    "events:" + command,
    ...args,
  ]);
}

if (import.meta.main) events(stack(), process.argv[2], process.argv.slice(3));
