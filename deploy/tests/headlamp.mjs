import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { basename, join } from "node:path";
import { chromium } from "playwright-core";
import { withHeadlamp } from "../scripts/headlamp-session.mjs";
import { base, revision, up } from "../scripts/release.mjs";
import { isolated, running, until } from "./support.mjs";
import { occupiedPort, tunnel } from "./ssh-loopback.mjs";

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
    4466,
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

  await withHeadlamp(c, 4466, async (details) => {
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
  const child = spawn(process.execPath, ["deploy/scripts/manage.mjs", "headlamp"], {
    env: {
      TF_KIND: basename(c.dir).slice(".env.tf-kind-".length),
      HOME: process.env.HOME,
      PATH: process.env.PATH,
      KUBECONFIG: "/dev/null",
    },
    stdio: "ignore",
  });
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
      fetch("http://127.0.0.1:4466", { signal: AbortSignal.timeout(2000) }),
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

if (import.meta.main)
  await isolated("core", {}, async (c) => {
    await up(c);
    await occupiedPort(c);
    const stale = await crash(c);

    await headlampSession(c, stale);
  });
