import { spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { readFileSync, writeFileSync, existsSync, mkdirSync, renameSync } from "node:fs";
import { resolve } from "node:path";
import { parse } from "yaml";

export const text = (path) => readFileSync(path, "utf8");
export const lock = parse(text("deploy/kind/addons.lock.yaml"));
export const sha = (value) => createHash("sha256").update(value).digest("hex");
export const random = (bytes = 24) => randomBytes(bytes).toString("hex");

export function save(path, value) {
  const tmp = path + "." + random(5);

  writeFileSync(tmp, JSON.stringify(value, null, 2) + "\n", { flag: "wx", mode: 0o600 });
  renameSync(tmp, path);
}

// Ни stdin, ни произвольный stderr от kubectl/Helm с параметрами доступа не попадают в отчёт.
export function run(
  command,
  args,
  { input, env = {}, timeout = 240000, quiet = false, allowFailure = false } = {},
) {
  const result = spawnSync(command, args, {
    cwd: process.cwd(),
    input,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
    timeout,
    env: {
      PATH: process.env.PATH,
      HOME: process.env.HOME,
      LANG: "C.UTF-8",
      KUBECONFIG: "/dev/null",
      KIND_EXPERIMENTAL_PROVIDER: "docker",
      NO_PROXY: "127.0.0.1,localhost",
      ...env,
    },
  });

  if (result.status !== 0) {
    if (allowFailure && !result.error) return null;

    const reason = quiet
      ? ""
      : (result.stderr ?? "")
          .slice(-1150)
          .replace(/\S*:\/\/[^/\s]+@/g, "[redacted]@")
          .replace(/[0-9a-zA-Z+/=_-]{42,}/g, "[redacted]");
    throw Error(`${command}: ${result.error?.code ?? result.status ?? result.signal} ${reason}`);
  }

  return result.stdout.trim();
}

export const docker = (...args) => run("docker", args);

export function checkedAsset(key, entry) {
  const base = resolve(process.env.TF_ADDON_CACHE || "artifacts/kind-cache");
  const file = resolve(base, `${key}-${entry.sha256}`);

  if (!existsSync(file)) {
    mkdirSync(base, { recursive: true, mode: 0o700 });
    const temp = file + "." + random(6);

    run("curl", [
      "-fsSL",
      "--proto",
      "=https",
      "--proto-redir",
      "=https",
      "--max-time",
      "120",
      "-o",
      temp,
      entry.url,
    ]);
    if (sha(readFileSync(temp)) !== entry.sha256) throw Error(`Контрольная сумма ${key}`);
    renameSync(temp, file);
  }

  if (sha(readFileSync(file)) !== entry.sha256) throw Error(`Проверка файла ${key} не прошла`);

  return file;
}

export function checkDocker() {
  if (
    !docker("context", "inspect", "--format", "{{.Endpoints.docker.Host}}").startsWith("unix:///")
  )
    throw Error("Требуется локальный Docker через unix socket");

  const [cpu, mem, arch] = docker(
    "info",
    "--format",
    "{{.NCPU}} {{.MemTotal}} {{.Architecture}}",
  ).split(" ");
  if (!["x86_64", "amd64"].includes(arch) || process.platform !== "linux" || process.arch !== "x64")
    throw Error("Проверены только linux/amd64");

  return { cpu: Number(cpu), memoryMiB: Math.floor(Number(mem) / 1048576) };
}
