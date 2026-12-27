const { execFileSync } = require("node:child_process");
const { randomBytes } = require("node:crypto");
const { resolve } = require("node:path");
const { rmSync, mkdtempSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { until } = require("./platform-round.cjs");

async function opensearch(run) {
  if (!/^[a-f0-9]{16}$/.test(run) || run !== process.env.TF_RUN)
    throw Error("Test runner required");

  const node = await import("../../scripts/lib/search-node.mjs");
  const dir = mkdtempSync(resolve(tmpdir(), "tf-search-"));
  const tls = resolve(dir, "pki");
  const password = () => randomBytes(24).toString("hex") + "!Aa7";
  const admin = password(),
    reader = password();
  const docker = (...args) =>
    execFileSync("docker", args, { encoding: "utf8", stdio: "pipe", timeout: 60000 }).trim();
  let id;

  function manage(action) {
    if (
      !["pause", "unpause", "rm"].includes(action) ||
      !id ||
      docker("inspect", "-f", '{{index .Config.Labels "tradeflow.test"}}', id) !== run
    )
      throw Error("Foreign container");
    docker(action, ...(action === "rm" ? ["-fv"] : []), id);
  }

  function close() {
    if (id) {
      manage("rm");
      id = null;
    }

    rmSync(dir, { recursive: true, force: true });
  }

  process.once("exit", close);

  try {
    node.initialize(tls, admin);
    id = docker(
      "run",
      "--detach",
      "--label",
      `tradeflow.test=${run}`,
      "--publish",
      "127.0.0.1::9200",
      "--memory",
      "2500m",
      "--cpus",
      "3",
      "--hostname",
      "opensearch",
      "-e",
      "DISABLE_INSTALL_DEMO_CONFIG=true",
      "-e",
      "OPENSEARCH_JAVA_OPTS=-Xms768m -Xmx768m",
      "--health-cmd",
      'test "$(curl -s --cacert config/ca.pem -o /dev/null -w "%{http_code}" https://localhost:9200/)" = 401',
      "--health-interval",
      "2s",
      "--health-retries",
      "60",
      ...node.mounts(tls).flatMap((m) => ["-v", m]),
      node.image,
    );
    await until(
      () => {
        const state = docker("inspect", "-f", "{{.State.Status}} {{.State.Health.Status}}", id);
        if (state.startsWith("exited")) throw Error("Search node stopped");

        return state.endsWith(" healthy");
      },
      "Search readiness",
      110000,
    );
    const base = {
      SEARCH_NODE: "https://" + docker("port", id, "9200/tcp"),
      SEARCH_CA: tls + "/ca.pem",
    };
    const writers = new Map();

    function env(role, generation = "g0001") {
      if (!writers.has(generation)) writers.set(generation, password());

      const credentials = {
        admin: ["tf_provision", admin],
        reader: ["tf_reader", reader],
        writer: ["tf_writer_" + generation, writers.get(generation)],
      };
      const [SEARCH_USER, SEARCH_PASSWORD] = credentials[role];

      return {
        ...base,
        SEARCH_USER,
        SEARCH_PASSWORD,
        SEARCH_GENERATION: generation,
        ...(role === "admin"
          ? { SEARCH_READER_PASSWORD: reader, SEARCH_WRITER_PASSWORD: writers.get(generation) }
          : {}),
      };
    }

    return { env, close, manage };
  } catch (error) {
    if (id)
      console.error(
        docker("logs", "--tail", "150", id)
          .split("\n")
          .filter((s) => /exception|error|failed/i.test(s))
          .slice(-8)
          .join("\n"),
      );
    close();
    throw error;
  }
}

module.exports = { opensearch };
