const { randomBytes } = require("node:crypto");
const { execFileSync } = require("node:child_process");
const { createServer } = require("node:net");
const { once } = require("node:events");
const { resolve } = require("node:path");

async function port() {
  const listener = createServer().listen(0, "127.0.0.1");

  await once(listener, "listening");
  const number = listener.address().port;

  await new Promise((done) => listener.close(done));

  return String(number);
}

async function broker(run, replicas = 1) {
  if (!/^[a-f0-9]{16}$/.test(run) || ![1, 3].includes(replicas))
    throw Error("Invalid isolated broker");

  const root = resolve(__dirname, "../..");
  const { brokerSecrets } = await import("../../scripts/lib/stack-config.mjs");
  const env = {
    PATH: process.env.PATH,
    HOME: process.env.HOME,
    ...brokerSecrets(),
    TF_KAFKA_PORT: await port(),
  };
  const args = ["compose", "-p", `tf_broker_${run}`, "-f", "infra/kafka/cluster.yml"];

  if (replicas === 3) {
    args.push("-f", "infra/kafka/three.yml");
    env.TF_RF = "3";
    env.TF_ISR = "2";
    env.TF_KAFKA_PORT_2 = await port();
    env.TF_KAFKA_PORT_3 = await port();
  }

  args.push("-f", "infra/kafka/test.yml");
  if (replicas === 3) args.push("-f", "infra/kafka/test-three.yml");

  const manage = (...command) =>
    execFileSync("docker", [...args, ...command], {
      env,
      cwd: root,
      stdio: "pipe",
      timeout: 150000,
    });
  let done = false;

  function close() {
    if (!done) {
      manage("down", "-v", "--remove-orphans");
      done = true;
    }
  }

  process.on("exit", close);

  try {
    manage("up", "--wait", "-d", "--wait-timeout", "115");
    const auth = (role) => ({
      bootstrapBrokers: [`127.0.0.1:${env.TF_KAFKA_PORT}`],
      username: role,
      password: env[`TF_${role.toUpperCase()}_PASSWORD`],
    });

    return { auth, manage, close, replicas };
  } catch (error) {
    console.error(error.stderr?.toString().slice(-450));
    console.error(
      manage("logs", "--tail", "40")
        .toString()
        .split("\n")
        .filter((l) => /ERROR|Exception/.test(l) && !/password|jaas/i.test(l))
        .slice(-6)
        .join("\n"),
    );
    close();
    throw Error("Kafka did not start");
  }
}

exports.broker = broker;
if (require.main === module)
  broker(randomBytes(8).toString("hex"), Number(process.argv[2] || 1)).then(async (b) => {
    try {
      const { bootstrapTopics } = require("./apps.cjs").cli("@tradeflow/platform/cli");
      await bootstrapTopics(b.auth("ddl"), b.replicas);
      console.log("Broker bootstrap:", await bootstrapTopics(b.auth("ddl"), b.replicas));
    } finally {
      b.close();
    }
  });
