import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { chmodSync, lstatSync, unlinkSync } from "node:fs";
import { createConnection, createServer } from "node:net";
import { basename, join, relative } from "node:path";
import { open, panelPort } from "./cluster.mjs";
import { currentToken, responds, withHeadlamp } from "./headlamp-session.mjs";
import { sha } from "./local.mjs";
import { verifyDevtools } from "./release.mjs";

export function automatic(s) {
  return (
    s.mode === "helm" &&
    !s.staging &&
    !s.paused &&
    !s.pendingGit &&
    !s.transition &&
    s.release?.devtools === true
  );
}

export async function checkPort(port) {
  const listener = createServer().listen(port, "127.0.0.1");

  try {
    await once(listener, "listening");
  } catch {
    throw Error(`Headlamp: не удалось занять порт 127.0.0.1:${port}`);
  } finally {
    if (listener.listening) await new Promise((done) => listener.close(done));
  }
}

// Канал принадлежит конкретному namespace в закрытом каталоге стенда.
// Для остановки не используем сохранённые PID: их мог занять другой процесс.
export function socketPath({ dir, s }) {
  const key = sha(JSON.stringify([s.id, s.uid, s.hash])).slice(0, 24);

  return join(relative(process.cwd(), dir), `headlamp-${key}.sock`);
}

function channel(path) {
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (!stat) return;
  assert(
    stat.isSocket() && stat.nlink === 1 && stat.uid === process.getuid() && !(stat.mode & 0o077),
    "Небезопасный канал Headlamp",
  );

  return stat;
}

export async function control(c, action) {
  assert(action === "status" || action === "stop");
  const path = socketPath(c);
  const before = channel(path);
  if (!before) return null;

  const socket = createConnection(path);

  socket.setTimeout(action === "stop" ? 180000 : 5000, () =>
    socket.destroy(Error("Нет ответа от Headlamp")),
  );

  try {
    await once(socket, "connect");
    socket.end(action);
    let reply = "";

    for await (const bytes of socket) {
      reply += bytes;
      assert(reply.length <= 64, "Некорректный ответ Headlamp");
    }

    assert(
      action === "stop" ? reply === "stopped" : /^(starting|tf-headlamp-[a-f0-9]{12})$/.test(reply),
      "Headlamp не подтвердил состояние",
    );

    return reply;
  } catch (error) {
    if (error.code === "ENOENT") return null;
    if (error.code !== "ECONNREFUSED") throw error;

    // Удаление только под блокировкой стенда; status никогда не меняет файлы.
    if (action === "stop") {
      const same = channel(path);
      if (same && same.dev === before.dev && same.ino === before.ino) unlinkSync(path);
    }

    return null;
  } finally {
    socket.destroy();
  }
}

const url = (c) => `http://127.0.0.1:${panelPort(c.s)}`;

// Обычное истечение полномочий не расходует попытки восстановления.
export function restartWindow() {
  const attempts = [];

  return (now) => {
    while (attempts.length && attempts[0] <= now - 300000) attempts.shift();
    if (attempts.length >= 2) return false;
    attempts.push(now);

    return true;
  };
}

export async function panelStatus(c, pods) {
  if (!automatic(c.s)) return { state: "off" };

  try {
    const name = await control(c, "status");
    if (!name) return { state: "stopped" };
    if (name === "starting") return { state: "starting" };

    const { expires, pod } = currentToken(c, name);
    const current = pods.find((item) => item.pod === pod);
    if (
      current?.phase !== "Running" ||
      !current.containers.length ||
      !current.containers.every((x) => x.ready) ||
      !(await responds(url(c)))
    )
      return { state: "unavailable" };

    return { state: "ready", url: url(c), expires: new Date(expires).toISOString() };
  } catch {
    return { state: "unavailable" };
  }
}

function launch(c) {
  const child = spawn(process.execPath, [import.meta.filename], {
    detached: true,
    stdio: ["ignore", "ignore", "ignore", "ipc"],
    env: {
      HOME: process.env.HOME,
      PATH: process.env.PATH,
      TF_KIND: basename(c.dir).slice(".env.tf-kind-".length),
      KUBECONFIG: "/dev/null",
    },
  });

  return new Promise((resolve, reject) => {
    child.once("error", reject);
    child.once("exit", () => reject(Error("Headlamp: запуск не подтверждён")));
    child.once("message", (name) => {
      try {
        currentToken(c, name);
        child.send("accepted");
        child.unref();
        resolve(name);
      } catch (error) {
        child.disconnect();
        reject(error);
      }
    });
  });
}

// Вызывается только из manage под flock. Повторное открытие возвращает тот же файл.
export async function ensurePanel(c) {
  assert(automatic(c.s), "Headlamp: DevTools не включены");
  verifyDevtools(c);
  let name = await control(c, "status");

  if (name === "starting") throw Error("Headlamp меняет сеанс, повторите k8s:headlamp");

  if (!name) {
    await checkPort(panelPort(c.s));
    await control(c, "stop");
    name = await launch(c);
  }

  const { file, expires, pod } = currentToken(c, name);
  const server = c.get("pod", pod);

  assert(
    !server.metadata.deletionTimestamp &&
      server.spec.serviceAccountName === name &&
      server.status.conditions?.some(
        (condition) => condition.type === "Ready" && condition.status === "True",
      ) &&
      (await responds(url(c))) &&
      (await control(c, "status")) === name,
    "Headlamp недоступен, проверьте k8s:status",
  );

  console.log(`Headlamp: ${url(c)} · namespace ${c.s.namespace}`);
  console.log(`Токен для входа: ${file} (0600, до ${new Date(expires).toISOString()}).`);
  console.log(
    "После смены сеанса: pnpm k8s:headlamp. Остановить панель: pnpm k8s:headlamp --stop.",
  );
}

async function supervise() {
  assert(process.send && process.connected, "Запустите pnpm k8s:headlamp");
  process.umask(0o077);
  const initial = open();
  const port = panelPort(initial.s);
  const path = socketPath(initial);
  const cancelled = new AbortController();
  const stop = () => cancelled.abort();
  const waiting = new Set();
  const retry = restartWindow();
  let name = "starting";
  let accepted = false;

  process.once("message", (message) => {
    accepted = message === "accepted";
    process.disconnect();
  });
  process.once("disconnect", () => {
    if (!accepted) stop();
  });
  process.on("SIGTERM", stop);
  process.on("SIGINT", stop);

  const server = createServer({ allowHalfOpen: true }, (socket) => {
    socket.on("error", () => socket.destroy());
    socket.setTimeout(5000, () => socket.destroy());
    let input = "";

    socket.on("data", (data) => {
      input += data;
      if (input.length > 6) socket.destroy();
    });
    socket.once("end", () => {
      if (input === "status") socket.end(name);
      else if (input === "stop") {
        socket.setTimeout(0);
        waiting.add(socket);
        stop();
      } else socket.destroy();
    });
  });

  assert(!channel(path), "Канал Headlamp уже занят");
  server.listen(path);
  await once(server, "listening");
  let cleaned = false;

  try {
    chmodSync(path, 0o600);

    while (!cancelled.signal.aborted) {
      const c = open();

      assert(automatic(c.s) && socketPath(c) === path && panelPort(c.s) === port);
      assert.equal(c.s.release.revision, initial.s.release.revision);
      assert.equal(c.s.release.tag, initial.s.release.tag);
      verifyDevtools(c);
      await withHeadlamp(c, port, async (session, closed) => {
        if (cancelled.signal.aborted) return;
        name = session.name;
        const { expires } = currentToken(c, name);
        const end = Promise.withResolvers();
        const timer = setTimeout(end.resolve, expires - Date.now());
        // port-forward может держать локальный порт после исчезновения Pod.
        // Два последовательных отказа отличают потерю связи от одного медленного ответа.
        let missed = false;
        const probe = setInterval(async () => {
          const alive = await responds(session.url);
          if (!alive && missed) end.resolve();
          missed = !alive;
        }, 10000);

        cancelled.signal.addEventListener("abort", end.resolve, { once: true });

        try {
          if (process.connected) process.send(name);
          await Promise.race([closed, end.promise]);
        } finally {
          name = "starting";
          clearInterval(probe);
          clearTimeout(timer);
          cancelled.signal.removeEventListener("abort", end.resolve);
        }

        // Job запускается немного раньше, чем выдан токен.
        if (!cancelled.signal.aborted && Date.now() < expires - 120000)
          assert(retry(performance.now()), "Повторные потери сеанса Headlamp");
      });
    }

    cleaned = true;
  } finally {
    server.close();
    for (const socket of waiting) socket.end(cleaned ? "stopped" : "failed");
    if (process.connected) process.disconnect();
  }
}

if (import.meta.main) await supervise();
