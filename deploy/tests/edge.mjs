import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chromium } from "playwright-core";
import { serverPages } from "../../tests/e2e/organization-context.mjs";
import { round } from "../../scripts/lib/round.mjs";
import { job, demo } from "../scripts/jobs.mjs";
import { base, ready } from "../scripts/release.mjs";
import { evict } from "../scripts/evict.mjs";
import { running, until } from "./support.mjs";

// В том же изолированном Pod доступен локальный приёмник. Поддельная сессия
// синтаксически корректна; ошибка должна возникнуть до первого запроса к нему.
async function badOriginProbe() {
  const { createServer } = require("node:http");
  const { spawn } = require("node:child_process");
  const { once } = require("node:events");
  const { setTimeout: delay } = require("node:timers/promises");
  let requests = 0;
  const spy = createServer((_req, res) => {
    requests++;
    res.writeHead(401).end();
  });

  spy.listen(3101, "127.0.0.1");
  await once(spy, "listening");
  const child = spawn(process.execPath, ["/app/apps/web/server.js"], {
    stdio: ["ignore", "pipe", "pipe"],
    env: {
      ...process.env,
      HOSTNAME: "127.0.0.1",
      PORT: "3100",
      TRADEFLOW_MODE: "demo",
      API_BASE_URL: "http://localhost:3101",
      NEXT_TELEMETRY_DISABLED: "1",
      NODE_OPTIONS: "--dns-result-order=ipv4first",
    },
  });
  let denied = false;
  for (const stream of [child.stdout, child.stderr])
    stream.on("data", (b) => {
      if (b.toString().includes("Invalid internal API origin")) denied = true;
    });
  let responded = false;

  try {
    for (let i = 0; i < 60; i++) {
      const r = await fetch(
        "http://127.0.0.1:3100/market?org=deadbeef-dead-4000-8000-111111111111",
        {
          headers: { cookie: "tf_demo_session=" + "a".repeat(64) },
          redirect: "manual",
          signal: AbortSignal.timeout(4000),
        },
      ).catch(() => null);

      if (r) {
        await r.text();
        responded = true;
        break;
      }

      await delay(150);
    }
  } finally {
    if (child.exitCode === null) {
      const done = once(child, "exit");

      child.kill();
      await done;
    }

    spy.close();
  }

  console.log(JSON.stringify({ responded, denied, requests }));
}

export async function originCheck(c) {
  const result = await job(c, "origin-check", {
    image: "web",
    credentials: null,
    timeout: 45,
    command: ["node", "-e", `(${badOriginProbe})()`],
  });

  assert.deepEqual(result, { responded: true, denied: true, requests: 0 });
  console.log("TF-CHECK deploy/tests/edge.mjs#originCheck");
}

function subscriptions(page, auctionId) {
  const streams = [];

  page.on("websocket", (socket) => {
    const url = new URL(socket.url());
    if (url.pathname !== "/socket.io/") return;

    const state = {
      ack: false,
      closed: false,
      transport: url.searchParams.get("transport"),
      bids: [],
    };

    streams.push(state);
    let expected;

    socket.on("framesent", ({ payload }) => {
      const match = /^42(\d+)\["auction\.subscribe",(.+)\]$/.exec(String(payload));
      if (match && match[2].includes(auctionId)) expected = `43${match[1]}[{"ok":true}]`;
    });
    socket.on("framereceived", ({ payload }) => {
      if (expected && payload === expected) state.ack = true;
      if (!String(payload).startsWith('42["auction.changed"')) return;

      const [, event] = JSON.parse(String(payload).slice(2));
      if (event.auctionId === auctionId && event.reason === "BID_ACCEPTED")
        state.bids.push(event.bidCount);
    });
    socket.on("close", () => {
      state.closed = true;
    });
  });

  return streams;
}

// KUBE-03: первый авторизованный HTML, изоляция, две реальные подписки и
// подтверждения через другой Pod. Никаких адресов внутренних Service у браузера.
export async function edgeRound(c) {
  const url = base(c);
  const service = c.get("service", "api");

  assert.equal(service.spec.type, "ClusterIP");
  assert(service.spec.ports.some((p) => p.port === 3001));
  const origin = c
    .get("deployment", "web")
    .spec.template.spec.containers[0].env.find((e) => e.name === "API_BASE_URL");

  assert.equal(origin?.value, "http://api:3001");
  const metrics = await fetch(url + "/api/v1/metrics", { redirect: "manual" });

  assert.equal(metrics.status, 404);
  assert(!(await metrics.text()).includes("tf_http_seconds"));
  const browser = await chromium.launch({
    executablePath:
      process.env.CHROMIUM_PATH || execFileSync("which", ["chromium"], { encoding: "utf8" }).trim(),
  });
  const watchers = [];
  let live;

  try {
    const data = await demo(c);
    const result = await round(url, data, {
      async beforeBids({ request, get, accounts, first, second, lot, auctionId }) {
        const [seller, a, b] = accounts;
        const guest = await browser.newContext({ baseURL: url });
        const buyers = [];

        for (const session of [first, second]) {
          const ctx = await browser.newContext({ baseURL: url, locale: "ru-RU" });

          ctx.setDefaultTimeout(12000);
          const [name, value] = session.Cookie.split("=");

          await ctx.addCookies([{ name, value, url, httpOnly: true }]);
          buyers.push(ctx);
        }

        const card = await get(lot);

        await serverPages({
          buyer: buyers[0],
          guest,
          org: a.orgId,
          foreign: seller.orgId,
          lot,
          title: card.title,
          user: await get("/me"),
        });
        const invitation = await (
          await request("/invitations", first, { email: b.email, role: "TRADER" }, 201)
        ).json();

        await (await request("/invitations/accept", second, { token: invitation.token })).json();
        const denied = await buyers[1].newPage();

        await denied.goto("/reports?org=" + a.orgId);
        await denied.getByRole("heading", { name: "Недостаточно прав" }).waitFor();
        await denied.getByRole("link", { name: "Перейти в каталог" }).click();
        await denied.getByRole("heading", { name: "Биржа лотов" }).waitFor();
        await denied.close();

        for (const [i, context] of buyers.entries()) {
          const page = await context.newPage();

          watchers.push(subscriptions(page, auctionId));
          await page.goto(`${lot}?org=${accounts[i + 1].orgId}`, { waitUntil: "domcontentloaded" });
        }

        await until(
          "подписка обоих покупателей",
          () => watchers.every((list) => list.at(-1)?.ack),
          20,
          200,
        );
        const old = running(c, "api");

        assert(old.length > 0);
        for (const pod of old) evict(c, pod);
        await until("новый Pod API", () =>
          running(c, "api").some((p) => old.every((x) => x.metadata.uid !== p.metadata.uid)),
        );
        await ready(c);
        await until(
          "повторная подписка",
          () => watchers.every((ws) => ws[0].closed && ws.at(-1)?.ack && !ws.at(-1)?.closed),
          35,
          300,
        );
        for (const list of watchers)
          assert(list.length >= 2 && list.every((ws) => ws.transport === "websocket"));
        live = { session: first, foreign: seller.orgId, endsAt: Date.parse(card.endsAt) };
      },
      async afterBids({ get, second }) {
        await until(
          "события новой ставки в обоих контекстах",
          () => watchers.every((list) => list.at(-1).bids.includes(2)),
          18,
          100,
        );
        assert.equal((await get("/auctions/" + data.auctionId, second)).amountMinor, "10500000");
      },
    });

    console.log(
      JSON.stringify({
        ...result,
        subscriptions: watchers.map((x) => x.filter((s) => s.ack).length),
      }),
    );
    console.log("TF-CHECK deploy/tests/edge.mjs#edgeRound");

    return { ...live, ...result };
  } finally {
    await browser.close();
  }
}
