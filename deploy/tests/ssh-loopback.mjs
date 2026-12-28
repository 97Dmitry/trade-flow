import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createConnection, createServer } from "node:net";
import { userInfo } from "node:os";
import { join, resolve } from "node:path";
import { until } from "./support.mjs";

const host = "127.0.0.1";

export async function freePort() {
  const server = createServer().listen(0, host);

  await once(server, "listening");
  const { port } = server.address();

  await new Promise((resolve) => server.close(resolve));

  return port;
}

function listening(child, port) {
  assert(child.exitCode === null && child.signalCode === null, "Процесс SSH завершился");

  return new Promise((resolve) => {
    const connection = createConnection({ host, port });

    connection.on("error", () => resolve(false));
    connection.on("connect", () => {
      connection.destroy();
      resolve(true);
    });
  });
}

async function stop(child) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;

  const ended = once(child, "exit");

  child.kill();
  await ended;
}

// Только тестовая пара ключей и один loopback-порт kubectl. Shell, SFTP и другие
// перенаправления не разрешаются. Конфигурация SSH пользователя не участвует.
export async function tunnel(c, local, target, use) {
  c.guard();
  assert(c.s.disposable);
  assert.equal(local, c.s.headlampPort);
  assert(Number.isInteger(target) && target >= 1024 && target <= 65535 && target !== local);
  const { username, uid } = userInfo();

  assert(uid !== 0 && /^[a-z_][a-z0-9_-]*$/i.test(username));
  const sshd = execFileSync("which", ["sshd"], { encoding: "utf8" }).trim();
  const dir = mkdtempSync(resolve(c.dir, "tf-ssh-"));
  const file = (name) => join(dir, name);
  let server, client;

  try {
    const port = await freePort();
    const destination = `${username}@${host}`;

    assert(port !== local && port !== target);
    for (const name of ["host", "client"])
      execFileSync("ssh-keygen", ["-q", "-t", "ed25519", "-N", "", "-f", file(name)]);
    writeFileSync(file("known"), `[${host}]:${port} ${readFileSync(file("host.pub"), "utf8")}`);
    writeFileSync(
      file("sshd_config"),
      [
        `ListenAddress ${host}`,
        `Port ${port}`,
        `HostKey "${file("host")}"`,
        `PidFile "${file("pid")}"`,
        `AuthorizedKeysFile "${file("client.pub")}"`,
        `AllowUsers ${username}@${host}`,
        "AuthenticationMethods publickey",
        "PasswordAuthentication no",
        "KbdInteractiveAuthentication no",
        "MaxSessions 0",
        "AllowAgentForwarding no",
        "AllowStreamLocalForwarding no",
        "AllowTcpForwarding local",
        `PermitOpen ${host}:${target}`,
        "",
      ].join("\n"),
    );
    server = spawn(sshd, ["-D", "-e", "-f", file("sshd_config")], { stdio: "ignore" });
    await until("локальный sshd", () => listening(server, port), 10, 100);
    client = spawn(
      "ssh",
      [
        "-N",
        "-M",
        "-S",
        "control",
        "-F",
        "/dev/null",
        "-p",
        String(port),
        "-i",
        file("client"),
        "-o",
        "IdentitiesOnly=yes",
        "-o",
        "IdentityAgent=none",
        "-o",
        "StrictHostKeyChecking=yes",
        "-o",
        "UserKnownHostsFile=" + file("known"),
        "-o",
        "BatchMode=yes",
        "-o",
        "ExitOnForwardFailure=yes",
        destination,
      ],
      { cwd: dir, stdio: "ignore" },
    );
    await until("локальный SSH-клиент", () => existsSync(file("control")), 10, 100);
    // Подтверждение от собственного клиента обязательно: занятый порт
    // другого процесса тоже мог бы отвечать на проверку доступности.
    execFileSync(
      "ssh",
      [
        "-F",
        "/dev/null",
        "-S",
        "control",
        "-O",
        "forward",
        "-L",
        `${host}:${local}:${host}:${target}`,
        destination,
      ],
      { cwd: dir, stdio: "ignore", timeout: 5000 },
    );
    assert(await listening(client, local));

    return await use();
  } finally {
    await stop(client);
    await stop(server);
    rmSync(dir, { recursive: true, force: true });
  }
}

// Доступность чужого обработчика на порту Headlamp не подтверждает создание туннеля.
export async function occupiedPort(c) {
  c.guard();
  assert(c.s.disposable);
  const local = c.s.headlampPort;
  const busy = createServer((socket) => socket.destroy()).listen(local, host);

  await once(busy, "listening");

  try {
    const target = await freePort();
    let connected = false;

    await assert.rejects(
      tunnel(c, local, target, () => {
        connected = true;
      }),
      (error) =>
        error.status === 255 &&
        error.message.startsWith("Command failed: ssh -F /dev/null -S control -O forward "),
    );
    assert.equal(connected, false);
    assert(busy.listening);
  } finally {
    await new Promise((resolve) => busy.close(resolve));
  }
}
