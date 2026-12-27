import { parseArgs } from "node:util";
import { join } from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { spawnSync } from "node:child_process";
import { mkdir, readFile, writeFile, rename } from "node:fs/promises";
import { brokerAccess } from "@tradeflow/platform";
import {
  bootstrapTopics,
  bootstrapData,
  capture,
  eventsStatus,
  redrive,
  verifyEvents,
  verifyAnalytics,
  verifySearch,
  waitForFence,
} from "@tradeflow/platform/cli";

const name = /^[a-z0-9-]{1,48}$/;

function replacement(action?: string, id?: string, hash?: string) {
  if (!action && hash === undefined) return;
  if (!id || (action !== "preview" && action !== "apply" && action !== "abandon"))
    throw Error("INVALID_REPLACEMENT");

  return { action, id, hash } as const;
}

export async function runEvents(command: string, args: string[]) {
  if (command === "events:bootstrap" && !args.length)
    return bootstrapTopics(brokerAccess("ddl"), Number(process.env.TF_RF ?? "1"));

  const url = process.env.OPERATOR_DATABASE_URL;
  if (!url) throw Error("OPERATOR_REQUIRED");

  if (command === "events:check-search") {
    const {
      values: { generation, activate, operation, from, live, replace, plan, withdraw },
    } = parseArgs({
      args,
      options: {
        generation: { type: "string" },
        activate: { type: "boolean" },
        operation: { type: "string" },
        from: { type: "string" },
        live: { type: "boolean" },
        replace: { type: "string" },
        plan: { type: "string" },
        withdraw: { type: "boolean" },
      },
    });
    if (!generation || !/^g\d{4,6}$/.test(generation) || !process.env.SEARCH_PASSWORD)
      throw Error("INVALID_CONFIGURATION");
    if (
      (operation !== undefined || from !== undefined) &&
      (!activate ||
        !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(operation ?? "") ||
        !/^(none|g\d{4,6})$/.test(from ?? ""))
    )
      throw Error("INVALID_SWITCH");
    if (withdraw && (!operation || !activate || replace || plan)) throw Error("INVALID_SWITCH");

    // Передаём только разрешённые поисковые документы. У дочернего процесса
    // нет параметров подключения к основной БД, Kafka и исходному архиву.
    function search(
      action: "verify" | "verify-live" | "compare" | "switch" | "alias",
      previous?: string | null,
      documents?: unknown[],
    ) {
      const result = spawnSync(
        process.execPath,
        ["apps/search/dist/cli.js", action, previous ?? "none"],
        {
          encoding: "utf8",
          timeout: 300000,
          input: documents ? JSON.stringify(documents) : "",
          env: {
            SEARCH_GENERATION: generation,
            SEARCH_NODE: process.env.SEARCH_NODE,
            SEARCH_CA: process.env.SEARCH_CA,
            SEARCH_USER: "tf_provision",
            SEARCH_PASSWORD: process.env.SEARCH_PASSWORD,
          },
        },
      );

      if (result.status !== 0) {
        const message = result.stderr?.trim() ?? "";
        throw Error(/^[A-Z_0-9]{1,60}$/.test(message) ? message : "SEARCH_MISMATCH");
      }

      return JSON.parse(result.stdout);
    }

    return verifySearch(
      url,
      brokerAccess("search"),
      generation,
      async (events) => search(live ? "verify-live" : "verify", null, events),
      activate
        ? {
            id: operation,
            withdraw,
            from: from === "none" ? null : from,
            read: async () => search("alias"),
            move: async (previous) => {
              search("switch", previous);
            },
          }
        : undefined,
      live ? async (pairs) => search("compare", null, pairs) : undefined,
      replacement(replace, operation, plan),
    );
  }

  if (command === "events:check-analytics") {
    const { values } = parseArgs({
      args,
      options: {
        generation: { type: "string" },
        activate: { type: "boolean" },
        live: { type: "boolean" },
        operation: { type: "string" },
        replace: { type: "string" },
        plan: { type: "string" },
      },
    });
    const g = values.generation;
    if (!g || !process.env.CH_PASSWORD) throw Error("INVALID_CONFIGURATION");
    if (values.operation && !values.replace) throw Error("INVALID_REPLACEMENT");

    return verifyAnalytics(
      url,
      brokerAccess("analytics"),
      g,
      async (expected) => {
        const r = spawnSync("/usr/local/bin/control", ["reconcile"], {
          input: JSON.stringify(expected),
          encoding: "utf8",
          maxBuffer: 32 << 20,
          timeout: 300000,
          env: {
            CH_GENERATION: g,
            CH_USER: "reader",
            CH_PASSWORD: process.env.CH_PASSWORD,
            CH_ADDR: "clickhouse:9000",
          },
        });

        if (r.error || r.status !== 0) {
          const msg = r.stderr?.trim() ?? "";
          if (
            /^control: MISMATCH conflicts=\d+ gaps=\d+(?: (?:bid|lot|deal|report):[0-9a-f-]{36}(?:,(?:bid|lot|deal|report):[0-9a-f-]{36}){0,7})?$/.test(
              msg,
            )
          )
            console.error(msg);
          throw Error("ANALYTICS_MISMATCH");
        }

        return JSON.parse(r.stdout);
      },
      values.activate,
      values.live,
      replacement(values.replace, values.operation, values.plan),
    );
  }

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
    command === "events:fence" &&
    v.archive &&
    v.hash &&
    /^[a-f0-9]{64}$/.test(v.hash) &&
    v.generation &&
    name.test(v.generation)
  ) {
    const target = await waitForFence(
      url,
      auth,
      consumer,
      `tf.local.${consumer}.${v.generation}`,
      dir,
      v.hash,
    );

    return { generation: v.generation, partitions: target.length, status: "caught_up" };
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

  let parts = 0;
  let digest = "";
  const checksums: string[] = [];
  const group = await bootstrapData(
    url,
    auth,
    consumer,
    v.generation,
    dir,
    v.hash,
    async (part) => {
      if (!parts) await mkdir(temp, { mode: 0o700, recursive: true });

      const events = part.events.filter(
        (e) => (e.eventType === "AuctionSearchDocumentChanged") === (consumer === "search"),
      );
      const bytes =
        consumer === "analytics"
          ? JSON.stringify({ events, baseline: part.baseline }) + "\n"
          : events.map((e) => JSON.stringify(e) + "\n").join("");

      checksums.push(createHash("sha256").update(bytes).digest("hex"));
      await writeFile(join(temp, `${parts++}.ndjson`), bytes, { mode: 0o600, flag: "wx" });
    },
    async (group, previous) => {
      if (previous) {
        const bytes = await readFile(join(target, "manifest.json"));

        digest = createHash("sha256").update(bytes).digest("hex");
        if (digest !== previous) throw Error("STAGED_MISMATCH");

        const report = JSON.parse(bytes.toString());
        if (report.archive !== archive || report.group !== group || report.hash !== v.hash)
          throw Error("ARCHIVE_MISMATCH");
        parts = report.parts;

        return digest;
      }

      if (!parts) await mkdir(temp, { mode: 0o700, recursive: true });

      const report = { consumer, group, parts, archive, hash: v.hash, status: "staged" };
      const manifest = JSON.stringify({ ...report, checksums });

      await writeFile(join(temp, "manifest.json"), manifest, { mode: 0o600, flag: "wx" });
      await rename(temp, target);
      digest = createHash("sha256").update(manifest).digest("hex");

      return digest;
    },
  );

  return { consumer, group, parts, archive, hash: v.hash, status: "staged", digest };
}
