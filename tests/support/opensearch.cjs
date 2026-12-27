const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const { randomBytes } = require("node:crypto");
const { resolve } = require("node:path");
const { rmSync, mkdtempSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { until } = require("./platform-round.cjs");

function privateConfig(docker, id) {
  const mounts = JSON.parse(docker("inspect", "-f", "{{json .Mounts}}", id));
  const config = mounts.find((m) => m.Destination === "/usr/share/opensearch/config");

  assert.equal(config?.Type, "volume");
  assert.equal(config.RW, false);
  assert(!mounts.some((m) => m.Type === "bind"));

  docker(
    "exec",
    id,
    "bash",
    "-ec",
    `
    test "$(id -u)" != 0
    for file in config/{ca,node,node-key}.pem config/opensearch-security/internal_users.yml; do
      test -r "$file" && test "$(stat -c '%u:%a' "$file")" = "$(id -u):600" || exit 1
    done
    test ! -e config/ca.key
    test ! -e config/node.csr
  `,
  );
  console.log("TF-CHECK tests/support/opensearch.cjs#privateConfig");
}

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
  let volume;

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

    if (volume) {
      const owner = docker("volume", "inspect", "-f", '{{index .Labels "tradeflow.test"}}', volume);

      assert.equal(owner, run, "Foreign volume");
      docker("volume", "rm", volume);
      volume = null;
    }

    rmSync(dir, { recursive: true, force: true });
  }

  process.once("exit", close);

  try {
    node.initialize(tls, admin);
    volume = docker("volume", "create", "--label", `tradeflow.test=${run}`);
    const mount = `${volume}:/usr/share/opensearch/config`;

    node.prepareConfig(tls, [
      "run",
      "--rm",
      "-i",
      "--network",
      "none",
      "--cap-drop=ALL",
      "-v",
      mount,
      "--entrypoint",
      "bash",
      node.image,
      "-ec",
    ]);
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
      "-v",
      `${mount}:ro`,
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
    privateConfig(docker, id);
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
