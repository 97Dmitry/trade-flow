import { parseArgs } from "node:util";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { mkdir, writeFile, rename } from "node:fs/promises";
import { brokerAccess } from "@tradeflow/platform";
import {
  bootstrapTopics,
  bootstrapData,
  capture,
  eventsStatus,
  redrive,
  verifyEvents,
} from "@tradeflow/platform/cli";

const name = /^[a-z0-9-]{1,48}$/;

export async function runEvents(command: string, args: string[]) {
  if (command === "events:bootstrap" && !args.length)
    return bootstrapTopics(brokerAccess("ddl"), Number(process.env.TF_RF ?? "1"));

  const url = process.env.OPERATOR_DATABASE_URL;
  if (!url) throw Error("OPERATOR_REQUIRED");
  if (command === "events:verify" && !args.length) return verifyEvents(url);

  if (command === "events:status" && !args.length) {
    const available = process.env.TF_DISK_AVAILABLE_BYTES;

    return eventsStatus(url, brokerAccess("inspector"), available ? BigInt(available) : undefined);
  }

  if (command === "events:redrive") {
    const { values: v } = parseArgs({
      args,
      options: {
        case: { type: "string" },
        "dry-run": { type: "boolean" },
        apply: { type: "boolean" },
        reconcile: { type: "boolean" },
      },
    });
    if (!v.case || [v["dry-run"], v.apply, v.reconcile].filter(Boolean).length !== 1)
      throw Error("INVALID_REDRIVE");

    return redrive(
      url,
      brokerAccess("operator"),
      v.case,
      v.apply ? "apply" : v.reconcile ? "reconcile" : "dry-run",
    );
  }

  const { values: v } = parseArgs({
    args,
    options: {
      consumer: { type: "string" },
      archive: { type: "string" },
      generation: { type: "string" },
      hash: { type: "string" },
    },
  });
  const consumer = v.consumer;
  if (consumer !== "analytics" && consumer !== "search") throw Error("UNKNOWN_PROJECTION");

  const archive = v.archive ?? randomUUID();
  if (!name.test(archive)) throw Error("INVALID_ARCHIVE");

  const dir = join("/archives", archive);
  const auth = brokerAccess(consumer);

  if (command === "events:export") {
    const { hash, manifest } = await capture(url, auth, consumer, dir);
    const { schema, asOf, lots, facts, incomplete } = manifest;

    return { archive, hash, schema, asOf, lots, facts, incomplete };
  }

  if (
    command !== "events:bootstrap-data" ||
    !v.archive ||
    !v.hash ||
    !/^[a-f0-9]{64}$/.test(v.hash) ||
    !v.generation ||
    !name.test(v.generation)
  )
    throw Error("INVALID_IMPORT");

  // Каждый получатель видит только свой поток. Каталог без готового манифеста
  // не читается. Исходный архив никогда не монтируется в приложение.
  const target = join("/outgoing", consumer, v.generation);
  const temp = target + "." + randomUUID();

  await mkdir(temp, { mode: 0o700, recursive: true });
  let parts = 0;
  const group = await bootstrapData(
    url,
    auth,
    consumer,
    v.generation,
    dir,
    v.hash,
    async (part) => {
      const events = part.events.filter(
        (e) => (e.eventType === "AuctionSearchDocumentChanged") === (consumer === "search"),
      );
      const bytes = events.map((e) => JSON.stringify(e) + "\n").join("");

      await writeFile(join(temp, `${parts++}.ndjson`), bytes, { mode: 0o600, flag: "wx" });
    },
  );
  const report = { consumer, group, parts, archive, hash: v.hash, status: "staged" };

  await writeFile(join(temp, "manifest.json"), JSON.stringify(report), { mode: 0o600, flag: "wx" });
  await rename(temp, target);

  return report;
}
