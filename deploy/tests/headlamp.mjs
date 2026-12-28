import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { basename, join } from "node:path";
import { chromium } from "playwright-core";
import { open } from "../scripts/cluster.mjs";
import { evict } from "../scripts/evict.mjs";
import { control } from "../scripts/headlamp-auto.mjs";
import { withHeadlamp } from "../scripts/headlamp-session.mjs";
import { run } from "../scripts/local.mjs";
import { base, revision, up } from "../scripts/release.mjs";
import { isolated, running, until } from "./support.mjs";
import { freePort, occupiedPort, tunnel } from "./ssh-loopback.mjs";

async function servesLogin(c) {
  const response = await fetch(base(c) + "/login", {
    signal: AbortSignal.timeout(2000),
    redirect: "manual",
  }).catch(() => null);

  await response?.body?.cancel();

  return response?.status === 200;
}

async function exercise(c, { url, tokenFile, operator }) {
  const namespace = c.s.namespace;
  const cluster = `/clusters/${namespace}`;
  const ns = `/api/v1/namespaces/${namespace}`;
  const web = running(c, "web")[0].metadata.name;
  const browser = await chromium.launch({
    executablePath:
      process.env.CHROMIUM_PATH || execFileSync("which", ["chromium"], { encoding: "utf8" }).trim(),
  });

  try {
    const context = await browser.newContext({
      baseURL: url,
      locale: "en-US",
      serviceWorkers: "block",
    });

    // Вход и действия оператора должны работать без внешних сайтов.
    await context.route("**/*", (route) => route.abort("blockedbyclient"));
    await context.route(`${url}/**`, (route) => route.continue());
    const { request } = context;
    const get = (path) => request.get(cluster + path, { maxRedirects: 0 });
    const page = await context.newPage();

    assert.equal((await page.goto("/", { waitUntil: "commit" })).status(), 200);
    assert([401, 403].includes((await get(ns + "/pods")).status()), "Анонимное чтение Pod");
    assert.equal(statSync(tokenFile).mode & 0o777, 0o600);
    const input = page.locator("input[type=password]");

    await input.waitFor();
    assert.equal(new URL(page.url()).origin, url);
    // Протокол ошибки fill может содержать введённое значение.
    await input.fill(readFileSync(tokenFile, "utf8").trim()).catch(() => {
      throw Error("Не удалось заполнить форму входа Headlamp");
    });
    const [login] = await Promise.all([
      page.waitForResponse(
        (r) => r.url() === url + cluster + "/set-token" && r.request().method() === "POST",
      ),
      page.getByRole("button", { name: "Authenticate", exact: true }).click(),
    ]);

    assert(login.ok(), `Headlamp: вход ${login.status()}`);
    const response = await get(ns + "/pods");

    assert.equal(response.status(), 200);
    assert((await response.json()).items.some((p) => p.metadata.name === web));
    await page.evaluate((name) => {
      localStorage.setItem(
        `cluster_settings.${name}`,
        JSON.stringify({ allowedNamespaces: [name] }),
      );
    }, namespace);
    await page.goto(`/c/${namespace}/pods?namespace=${namespace}`, { waitUntil: "commit" });
    await page.addLocatorHandler(page.getByText("Welcome to Headlamp", { exact: true }), () =>
      page.keyboard.press("Escape"),
    );
    await page.getByText(web, { exact: true }).first().click({ timeout: 15000 });
    for (const name of ["Show Logs", "Delete"])
      await page.getByRole("button", { name, exact: true }).click({ trial: true, timeout: 10000 });

    for (const path of [
      `${ns}/events`,
      `/apis/apps/v1/namespaces/${namespace}/deployments`,
      `${ns}/pods/${web}/log?tailLines=1`,
    ])
      assert.equal((await get(path)).status(), 200, path);

    const metrics = `/apis/metrics.k8s.io/v1beta1/namespaces/${namespace}/pods`;

    await until("метрики web в Headlamp", async () => {
      const res = await get(metrics);

      return (
        res.ok() &&
        (await res.json()).items.some(
          (p) => p.metadata.name === web && p.containers.some((x) => x.usage.cpu && x.usage.memory),
        )
      );
    });

    async function forbidden(verb, resource, name, subresource, group = "", scope = namespace) {
      const res = await request.post(
        cluster + "/apis/authorization.k8s.io/v1/selfsubjectaccessreviews",
        {
          data: {
            apiVersion: "authorization.k8s.io/v1",
            kind: "SelfSubjectAccessReview",
            spec: {
              resourceAttributes: { namespace: scope, verb, group, resource, subresource, name },
            },
          },
        },
      );

      assert(res.ok(), `Проверка полномочий ${res.status()}`);
      assert.equal(
        (await res.json()).status.allowed,
        false,
        `${verb} ${resource}/${subresource ?? ""}`,
      );
    }

    for (const path of [
      `${ns}/secrets`,
      "/api/v1/namespaces/kube-system/pods",
      `${ns}/pods/postgres-0/log`,
    ])
      assert.equal((await get(path)).status(), 403, path);
    await forbidden("create", "pods", web, "exec");
    await forbidden("get", "pods", "schema-migrate", "log");
    await forbidden("delete", "pods", "postgres-0");
    await forbidden("delete", "pods", web, undefined, "", "kube-system");
    await forbidden("patch", "deployments", "web", undefined, "apps");
    await forbidden("create", "rolebindings", operator, undefined, "rbac.authorization.k8s.io");

    if (c.s.mode === "gitops") return;
    assert(c.s.disposable && c.s.mode === "helm" && c.s.profile === "core");
    assert.equal(running(c, "web").length, 1);
    assert(await servesLogin(c));
    const deleted = await request.delete(cluster + ns + "/pods/" + web);

    assert(deleted.ok(), `Удаление Pod web: ${deleted.status()}`);
    await until(
      "перерыв при замене единственного Pod web",
      async () => !(await servesLogin(c)),
      20,
      100,
    );
    const next = await until("замена web", () =>
      running(c, "web").find((p) => p.metadata.name !== web),
    );

    await until("доступность формы входа", () => servesLogin(c));
    await forbidden("delete", "pods", next.metadata.name);
    await forbidden("get", "pods", next.metadata.name, "log");
  } finally {
    await browser.close();
  }
}

async function headlampSession(c, stale) {
  assert(c.s.disposable && c.s.mode === "helm" && c.s.profile === "core");
  const before = revision(c);
  let session;

  await withHeadlamp(
    c,
    c.s.headlampPort,
    async (details) => {
      session = details;
      assert.notEqual(stale.operator, details.operator);
      assert(!existsSync(stale.file) && !existsSync(stale.receipt));
      await exercise(c, details);
    },
    tunnel,
  );
  assert.equal(revision(c), before);
  assert(!existsSync(session.tokenFile));
  await assert.rejects(fetch(session.url, { signal: AbortSignal.timeout(2000) }), /fetch failed/);
  await until("отзыв полномочий", () =>
    ["serviceaccounts", "roles", "rolebindings"].every(
      (kind) => !c.get(kind).items.some((x) => x.metadata.name === session.operator),
    ),
  );
  assert.equal(c.get("jobs", "-l", "app=headlamp").items.length, 0);
  console.log(
    "KUBE-11: SSH через loopback, Chromium, отзыв, перерыв и восстановление web проверены",
  );
  console.log("TF-CHECK deploy/tests/headlamp.mjs#headlampSession");
}

export async function argoHeadlamp(c) {
  c.guard();
  assert(c.s.disposable && c.s.mode === "gitops");
  const accepted = c.s.release.revision;
  let operator;

  await withHeadlamp(c, await freePort(), async (details) => {
    operator = details.operator;
    await exercise(c, details);
  });
  assert.equal(c.s.release.revision, accepted);
  await until(
    "отзыв доступа на стенде Argo CD",
    () => !c.get("rolebindings").items.some((x) => x.metadata.name === operator),
  );
  console.log("TF-CHECK deploy/tests/headlamp.mjs#argoHeadlamp");
}

function authenticated(c, file, operator) {
  c.guard();
  const input = JSON.stringify({
    apiVersion: "authentication.k8s.io/v1",
    kind: "TokenReview",
    spec: { token: readFileSync(file, "utf8") },
  });
  const raw = c.kube(["create", "-f", "-", "-o", "json"], { input, quiet: true });
  let status;

  try {
    ({ status } = JSON.parse(raw));
  } catch {
    throw Error("Не удалось разобрать ответ TokenReview");
  }

  assert(status && typeof status === "object");
  if (status.authenticated)
    assert.equal(status.user.username, `system:serviceaccount:${c.s.namespace}:${operator}`);

  return status.authenticated === true;
}

async function crash(c) {
  c.guard();
  assert(c.s.disposable && c.s.mode === "helm");
  assert(!readdirSync(c.dir).some((entry) => entry.endsWith(".session")));
  const port = c.s.headlampPort;
  const child = spawn(
    process.execPath,
    ["deploy/scripts/manage.mjs", "headlamp", "--port", String(port)],
    {
      env: {
        TF_KIND: basename(c.dir).slice(".env.tf-kind-".length),
        HOME: process.env.HOME,
        PATH: process.env.PATH,
        KUBECONFIG: "/dev/null",
      },
      stdio: "ignore",
    },
  );
  const exit = once(child, "exit");

  try {
    const entry = await until(
      "выдача временного токена",
      () => {
        assert(
          child.exitCode === null && child.signalCode === null,
          "Оператор завершился до входа",
        );

        return readdirSync(c.dir).find((name) => /^tf-headlamp-[a-f0-9]{12}\.session$/.test(name));
      },
      120,
    );
    const receipt = join(c.dir, entry);
    const { name, operator, expires, uid } = JSON.parse(readFileSync(receipt, "utf8"));
    const file = join(c.dir, name + ".token");
    const ttl = expires - Date.now();

    assert.equal(uid, c.s.uid);
    assert(ttl > 0 && ttl <= 1800000);
    assert.equal(statSync(file).mode & 0o777, 0o600);
    assert(authenticated(c, file, operator));
    child.kill("SIGKILL");
    assert.deepEqual(await exit, [null, "SIGKILL"]);
    assert(existsSync(file));
    console.log("KUBE-11: авария оператора, осталось секунд до отзыва:", Math.ceil(ttl / 1000));
    await until(
      "истечение токена и завершение Job",
      () =>
        Date.now() >= expires &&
        !c.get("jobs", "-l", "app=headlamp").items.length &&
        !c.get("serviceaccounts").items.some((x) => x.metadata.name === operator),
      1920,
      5000,
    );
    assert.equal(authenticated(c, file, operator), false);
    await assert.rejects(
      fetch(`http://127.0.0.1:${port}`, { signal: AbortSignal.timeout(2000) }),
      /fetch failed/,
    );
    assert(existsSync(file));
    console.log("KUBE-11: срок истёк, TokenReview отклонил прежний токен, порт закрыт");
    console.log("TF-CHECK deploy/tests/headlamp.mjs#crash");

    return { operator, file, receipt };
  } finally {
    if (child.exitCode === null && child.signalCode === null) child.kill();
    await exit;
  }
}

// Все переходы проходят через отдельный процесс CLI. Панель должна пережить его выход.
async function automaticSession(c) {
  c.guard();
  assert(c.s.disposable && c.s.mode === "helm" && c.s.profile === "core");
  const key = basename(c.dir).slice(".env.tf-kind-".length);
  const url = `http://127.0.0.1:${c.s.headlampPort}`;
  const command = (...args) =>
    run(process.execPath, ["deploy/scripts/manage.mjs", ...args], {
      env: { TF_KIND: key },
      quiet: true,
      timeout: 900000,
    });
  const status = () => JSON.parse(command("status"));

  async function ready() {
    const current = status();

    assert.equal(current.headlamp.state, "ready");
    assert.equal(current.headlamp.url, url);
    assert.equal(current.devtools, true);
    assert.equal(current.helm.revision, current.accepted.revision);
    const jobs = c.get("jobs", "-l", "app=headlamp").items;

    assert.equal(jobs.length, 1);
    const name = jobs[0].metadata.name;

    assert.equal(await control(c, "status"), name);
    const receipt = join(c.dir, name + ".session");
    const file = join(c.dir, name + ".token");
    const { operator, expires } = JSON.parse(readFileSync(receipt, "utf8"));

    assert.equal(new Date(expires).toISOString(), current.headlamp.expires);
    assert.equal(statSync(file).mode & 0o777, 0o600);
    assert(authenticated(c, file, operator));
    const response = await fetch(url, { redirect: "error", signal: AbortSignal.timeout(5000) });

    await response.body?.cancel();
    assert(response.ok);

    return { name, receipt, file, operator };
  }

  async function closed(session, state) {
    assert.equal(status().headlamp.state, state);
    assert.equal(await control(c, "status"), null);
    assert(!existsSync(session.file) && !existsSync(session.receipt));
    assert.equal(c.get("jobs", "-l", "app=headlamp").items.length, 0);
    await until(
      "удаление привязки автоматического сеанса",
      () => !c.get("rolebindings").items.some((r) => r.metadata.name === session.operator),
    );
    await assert.rejects(fetch(url, { signal: AbortSignal.timeout(2000) }), /fetch failed/);
  }

  try {
    assert.equal(status().headlamp.state, "off");
    command("deploy", "--devtools");
    const first = await ready();
    const revisionBefore = revision(c);

    assert(command("headlamp").includes(first.file));
    assert.deepEqual(await ready(), first);
    const [pod] = c.get("pods", "-l", `tradeflow.local/session=${first.name}`).items;

    assert.equal(pod.metadata.name + "-operator", first.operator);
    assert.equal(pod.spec.serviceAccountName, first.name);
    c.guard();
    evict(c, pod);
    await until(
      "замена утраченного Pod Headlamp",
      () => {
        // При пересоздании Job контроллер занят синхронными проверками стенда.
        // Ждём готовности нового Pod и HTTP через тот же статус, что видит оператор.
        const current = status();

        assert.equal(current.helm.revision, revisionBefore);

        return current.headlamp.state === "ready" && !existsSync(first.receipt);
      },
      120,
    );
    const replacement = await ready();

    assert.notEqual(replacement.operator, first.operator);
    assert(!existsSync(first.file) && !existsSync(first.receipt));
    await until(
      "отзыв роли утраченного Pod",
      () => !c.get("rolebindings").items.some((r) => r.metadata.name === first.operator),
    );
    console.log("KUBE-11: после потери Pod выдан новый сеанс, прежняя роль удалена");
    command("headlamp", "--stop");
    await closed(replacement, "stopped");
    command("headlamp");
    const next = await ready();

    assert.notEqual(next.operator, first.operator);
    assert.equal(revision(c), revisionBefore);
    command("down");
    await closed(next, "off");
    command("up", "--devtools", "--headlamp-port", String(c.s.headlampPort));
    const resumed = await ready();

    assert.notEqual(resumed.operator, next.operator);
    command("rollback");
    await closed(resumed, "off");
    assert.equal(status().devtools, false);
    command("rollback");
    const restored = await ready();

    assert.notEqual(restored.operator, resumed.operator);
    command("up");
    await closed(restored, "off");
    assert.equal(status().devtools, false);
    console.log("KUBE-11: автозапуск, повтор, остановка, пауза, возврат и обычный режим проверены");
    console.log("TF-CHECK deploy/tests/headlamp.mjs#automaticSession");
  } finally {
    command("headlamp", "--stop");
  }

  return open(key);
}

if (import.meta.main)
  await isolated("core", { headlampPort: await freePort() }, async (initial) => {
    await up(initial);
    const c = await automaticSession(initial);

    await occupiedPort(c);
    const stale = await crash(c);

    await headlampSession(c, stale);
  });
