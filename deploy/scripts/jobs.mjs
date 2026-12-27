import assert from "node:assert/strict";
import { setTimeout as wait } from "node:timers/promises";
import { random } from "./local.mjs";
import { keys, secret, dbUrl } from "./secrets.mjs";

export const security = {
  allowPrivilegeEscalation: false,
  readOnlyRootFilesystem: true,
  capabilities: { drop: ["ALL"] },
};
export const podSecurity = {
  runAsNonRoot: true,
  runAsUser: 1000,
  runAsGroup: 1000,
  fsGroup: 1000,
  seccompProfile: { type: "RuntimeDefault" },
};

export function task(
  c,
  role,
  {
    image = "cli",
    tag = c.s.release?.tag,
    command,
    args,
    credentials = role,
    volumes = [],
    mounts = [],
    timeout = 150,
    env = [],
  } = {},
) {
  assert(/^[a-z][a-z0-9-]+$/.test(role));
  const name = `tf-${role}-${random(5)}`;
  const job = {
    apiVersion: "batch/v1",
    kind: "Job",
    metadata: { name, labels: { "tradeflow.local/id": c.s.id } },
    spec: {
      backoffLimit: 0,
      activeDeadlineSeconds: timeout,
      ttlSecondsAfterFinished: 1800,
      template: {
        metadata: { labels: { app: role } },
        spec: {
          restartPolicy: "Never",
          enableServiceLinks: false,
          automountServiceAccountToken: false,
          securityContext: podSecurity,
          volumes: [{ name: "tmp", emptyDir: { sizeLimit: "96Mi" } }, ...volumes],
          containers: [
            {
              name: "task",
              image: image.includes(":") ? image : `tradeflow-${image}:${tag}`,
              imagePullPolicy: "Never",
              command,
              args,
              env,
              ...(credentials ? { envFrom: [{ secretRef: { name: "tf-" + credentials } }] } : {}),
              securityContext: security,
              resources: {
                requests: { cpu: "100m", memory: "192Mi" },
                limits: { cpu: "1", memory: "768Mi" },
              },
              volumeMounts: [{ name: "tmp", mountPath: "/tmp" }, ...mounts],
            },
          ],
        },
      },
    },
  };

  c.kube(["create", "-f", "-"], { input: JSON.stringify(job), quiet: true });

  return name;
}

export async function result(c, name, timeout = 180) {
  const deadline = performance.now() + timeout * 1000;

  while (performance.now() < deadline) {
    const { status } = c.get("job", name);
    if (status.succeeded === 1)
      return c.kube(["logs", "job/" + name, "--tail=-1"], { quiet: true });
    if (
      status.failed ||
      status.conditions?.some((cond) => cond.type === "FailureTarget" && cond.status === "True")
    )
      throw Error(`Job ${name} завершилась с ошибкой`);
    await wait(800);
  }

  throw Error("Время Job истекло: " + name);
}

export async function job(c, role, options = {}) {
  const output = await result(c, task(c, role, options), (options.timeout ?? 150) + 20);

  try {
    return JSON.parse(output);
  } catch {
    throw Error(`Некорректный результат Job ${role}`);
  }
}

// Единственный контейнер с правом записи в том статики. Образ тот же,
// который затем запустит web, секреты приложения ему не нужны.
export async function publishAssets(c, { tag }) {
  const { count } = await job(c, "web-assets", {
    image: "web",
    tag,
    credentials: null,
    command: ["node", "/app/web-assets.mjs"],
    volumes: [{ name: "web-assets", persistentVolumeClaim: { claimName: "web-assets" } }],
    mounts: [{ name: "web-assets", mountPath: "/assets" }],
  });

  assert(Number.isSafeInteger(count) && count > 0, "Не подтверждена публикация статики");
}

export async function demo(c) {
  const password = random(),
    id = "demo-" + random(5);

  secret(c, id, {
    DATABASE_URL: dbUrl("tradeflow_app", keys(c).app),
    NODE_ENV: "development",
    TRADEFLOW_MODE: "demo",
    DEMO_ROUND_PASSWORD: password,
  });

  try {
    const data = await job(c, "demo", { credentials: id, args: ["demo:round"] });

    assert(
      data.accounts?.length === 3 && data.auctionId && !data.password,
      "Нарушен протокол demo:round",
    );

    return { ...data, password };
  } finally {
    c.kube(["delete", "secret", "tf-" + id, "--wait=true"], { quiet: true });
  }
}

export async function ledger(c, credentials = "ledger", tag = c.s.release?.tag) {
  const check = await job(c, "ledger", { credentials, tag, args: ["ledger:check"] });

  assert(check.ok === true, "Сверка не прошла");

  return check;
}
