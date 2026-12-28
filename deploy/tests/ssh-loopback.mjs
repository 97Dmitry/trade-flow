import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createConnection, createServer } from "node:net";
import { userInfo } from "node:os";
import { join, resolve } from "node:path";
import { until } from "./support.mjs";

const host = "127.0.0.1";

async function freePort() {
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

// Только тестовая пара ключей и один localhost:4466. Shell, SFTP и другие
// перенаправления не разрешаются. Конфигурация SSH пользователя не участвует.
export async function tunnel(c, use) {
  c.guard();
  assert(c.s.disposable);
  const { username, uid } = userInfo();

  assert(uid !== 0 && /^[a-z_][a-z0-9_-]*$/i.test(username));
  const sshd = execFileSync("which", ["sshd"], { encoding: "utf8" }).trim();
  const dir = mkdtempSync(resolve(c.dir, "tf-ssh-"));
  const file = (name) => join(dir, name);
  let server, client;

  try {
    const port = await freePort();
    const local = await freePort();

    assert(port !== local && port !== 4466 && local !== 4466);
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
        `PermitOpen ${host}:4466`,
        "",
      ].join("\n"),
    );
    server = spawn(sshd, ["-D", "-e", "-f", file("sshd_config")], { stdio: "ignore" });
    await until("локальный sshd", () => listening(server, port), 10, 100);
    client = spawn(
      "ssh",
      [
        "-N",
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
        "-L",
        `${host}:${local}:${host}:4466`,
        `${username}@${host}`,
      ],
      { stdio: "ignore" },
    );
    await until("локальный SSH-туннель", () => listening(client, local), 10, 100);

    return await use(`http://${host}:${local}`);
  } finally {
    await stop(client);
    await stop(server);
    rmSync(dir, { recursive: true, force: true });
  }
}
