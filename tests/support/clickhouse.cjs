const { randomBytes } = require("node:crypto");
const { execFileSync, spawn } = require("node:child_process");
const { once } = require("node:events");
const { resolve } = require("node:path");
const { until } = require("./platform-round.cjs");

const image =
  "clickhouse/clickhouse-server:26.8-alpine@sha256:19c4a766c2e309ef15cae17883e4525bf63f2e682c313610b0bbd193bfad25f9";
const random = () => randomBytes(24).toString("hex");
const binary = (name) => resolve("dist/analytics", name);

async function clickhouse(run) {
  if (!/^[a-f0-9]{16}$/.test(run) || run !== process.env.TF_RUN)
    throw Error("Unisolated ClickHouse");

  const passwords = { ddl: random(), reader: random(), writer: random() };
  const env = {
    PATH: process.env.PATH,
    HOME: process.env.HOME,
    CLICKHOUSE_USER: "ddl",
    CLICKHOUSE_PASSWORD: passwords.ddl,
    CLICKHOUSE_DEFAULT_ACCESS_MANAGEMENT: "1",
  };
  const docker = (...args) =>
    execFileSync("docker", args, { env, encoding: "utf8", timeout: 60000, stdio: "pipe" }).trim();
  const id = docker(
    "run",
    "--detach",
    "--pull=never",
    "--label",
    `tradeflow.test=${run}`,
    "--publish",
    "127.0.0.1::9000",
    "--cpus",
    "3",
    "--memory",
    "3g",
    "--env",
    "CLICKHOUSE_USER",
    "--env",
    "CLICKHOUSE_PASSWORD",
    "--env",
    "CLICKHOUSE_DEFAULT_ACCESS_MANAGEMENT",
    "--health-cmd",
    "wget -q -O - http://127.0.0.1:8123/ping | grep Ok",
    "--health-interval",
    "1s",
    "--health-retries",
    "60",
    image,
  );
  let stopped = false;

  function manage(action) {
    if (
      !["pause", "unpause", "rm"].includes(action) ||
      docker("inspect", "-f", '{{index .Config.Labels "tradeflow.test"}}', id) !== run
    )
      throw Error("foreign container");
    docker(action, ...(action === "rm" ? ["-f", "-v"] : []), id);
  }

  function close() {
    if (!stopped) {
      manage("rm");
      stopped = true;
    }
  }

  process.once("exit", close);

  try {
    await until(
      () => docker("inspect", "-f", "{{.State.Health.Status}}", id) === "healthy",
      "ClickHouse",
      60000,
    );
    const addr = docker("port", id, "9000/tcp");

    function credentials(generation, role) {
      return {
        CH_ADDR: addr,
        CH_GENERATION: generation,
        CH_USER: role,
        CH_PASSWORD: passwords[role],
        ...(role === "ddl"
          ? { CH_READER_PASSWORD: passwords.reader, CH_WRITER_PASSWORD: passwords.writer }
          : {}),
      };
    }

    function control(
      generation,
      cmd,
      args = [],
      data,
      role = cmd === "migrate" ? "ddl" : cmd === "import" ? "writer" : "reader",
    ) {
      const out = execFileSync(binary("control"), [cmd, ...args], {
        env: credentials(generation, role),
        maxBuffer: 32 << 20,
        encoding: "utf8",
        stdio: "pipe",
        input: data === undefined ? "" : JSON.stringify(data) + "\n",
        timeout: 35000,
      });

      return JSON.parse(out);
    }

    function consumer(b, generation, crash = false, control = {}) {
      const creds = b.auth("analytics");
      const child = spawn(
        binary(crash ? "consumer-test" : "consumer"),
        crash ? ["-test.run=^TestInterrupt$"] : [],
        {
          env: {
            ...credentials(generation, "writer"),
            KAFKA_BROKERS: creds.bootstrapBrokers.join(","),
            KAFKA_PASSWORD: creds.password,
            METRICS_ADDR: "127.0.0.1:0",
            ...control,
            ...(crash ? { TF_INTERRUPT: "1" } : {}),
          },
          stdio: ["ignore", "pipe", "inherit"],
        },
      );
      const end = once(child, "exit");
      const inserted = crash
        ? Promise.race([
            once(child.stdout, "data", { signal: AbortSignal.timeout(45000) }).then(([data]) =>
              data.toString(),
            ),
            end.then(([code]) => {
              throw Error("consumer exited before insert: " + code);
            }),
          ])
        : undefined;

      return {
        end,
        child,
        inserted,
        async stop() {
          if (child.exitCode === null && child.signalCode === null) child.kill("SIGTERM");

          const guard = setTimeout(() => child.kill("SIGKILL"), 12000);

          try {
            const [code, signal] = await end;
            if (code !== 0) throw Error("consumer exited " + (signal ?? code));
          } finally {
            clearTimeout(guard);
          }
        },
      };
    }

    async function serve(generation, secret, extra = {}) {
      const child = spawn(binary("api"), [], {
        env: {
          ...credentials(generation, "reader"),
          ANALYTICS_KEY: secret,
          HTTP_ADDR: "127.0.0.1:0",
          ...extra,
        },
        stdio: ["ignore", "pipe", "inherit"],
      });
      const end = once(child, "exit");

      try {
        const line = await Promise.race([
          once(child.stdout, "data", { signal: AbortSignal.timeout(12000) }).then(([msg]) =>
            msg.toString().trim(),
          ),
          end.then(() => {
            throw Error("analytics API failed to start");
          }),
        ]);
        if (!/^127\.0\.0\.1:\d+$/.test(line)) throw Error("Unexpected analytics address");

        return {
          address: `http://${line}`,
          async close() {
            child.kill("SIGTERM");
            await end;
          },
        };
      } catch (err) {
        child.kill("SIGKILL");
        throw err;
      }
    }

    return { control, consumer, serve, credentials, manage, close };
  } catch (e) {
    close();
    throw e;
  }
}

module.exports = { clickhouse, binary };
