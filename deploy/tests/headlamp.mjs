import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import { chromium } from "playwright-core";
import { withHeadlamp } from "../scripts/headlamp-session.mjs";
import { revision, up } from "../scripts/release.mjs";
import { isolated, running, until } from "./support.mjs";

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

    assert(c.s.disposable && c.s.mode === "helm" && c.s.profile === "core");
    const deleted = await request.delete(cluster + ns + "/pods/" + web);

    assert(deleted.ok(), `Удаление Pod web: ${deleted.status()}`);
    const next = await until("замена web", () =>
      running(c, "web").find((p) => p.metadata.name !== web),
    );

    await forbidden("delete", "pods", next.metadata.name);
    await forbidden("get", "pods", next.metadata.name, "log");
  } finally {
    await browser.close();
  }
}

async function headlampSession(c) {
  assert(c.s.disposable && c.s.mode === "helm" && c.s.profile === "core");
  const before = revision(c);
  let session;

  await withHeadlamp(c, 4466, async (details) => {
    session = details;
    await exercise(c, details);
  });
  assert.equal(revision(c), before);
  assert(!existsSync(session.tokenFile));
  await assert.rejects(fetch(session.url, { signal: AbortSignal.timeout(2000) }), /fetch failed/);
  await until("отзыв полномочий", () =>
    ["serviceaccounts", "roles", "rolebindings"].every(
      (kind) => !c.get(kind).items.some((x) => x.metadata.name === session.operator),
    ),
  );
  assert.equal(c.get("jobs", "-l", "app=headlamp").items.length, 0);
  console.log("KUBE-11: вход, Pod, события, метрики, логи и замена web; запреты и отзыв проверены");
  console.log("TF-CHECK deploy/tests/headlamp.mjs#headlampSession");
}

await isolated("core", {}, async (c) => {
  await up(c);
  await headlampSession(c);
});
