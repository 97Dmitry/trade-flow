import { randomBytes } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync, lstatSync, readFileSync, writeFileSync, renameSync } from "node:fs";
import { brokerSecrets } from "./stack-config.mjs";
import { analyticsServices } from "./analytics-services.mjs";
import { searchServices, searchGeneration } from "./search-services.mjs";
import { image, initialize, prepareConfig } from "./search-node.mjs";
import { resolve } from "node:path";

const profiles = {
  events: { memory: 4, disk: 8, files: [] },
  analytics: { memory: 8, disk: 16, files: ["analytics"] },
  search: { memory: 8, disk: 16, files: ["search"] },
  full: { memory: 12, disk: 24, files: ["analytics", "search"] },
};
const additional = {
  search: [
    "SEARCH_ADMIN_PASSWORD",
    "SEARCH_READER_PASSWORD",
    "SEARCH_API_KEY",
    "SEARCH_STATUS_KEY",
    "SEARCH_CONTROL_KEY",
    "SEARCH_CURSOR_KEY",
  ],
  analytics: [
    "CH_DDL_PASSWORD",
    "CH_READER_PASSWORD",
    "CH_WRITER_PASSWORD",
    "ANALYTICS_KEY",
    "ANALYTICS_CONTROL_KEY",
  ],
};

function secrets(profile) {
  return [...secretNames, ...profiles[profile].files.flatMap((key) => additional[key] ?? [])];
}

const random = () => randomBytes(24).toString("hex");

export function definition(profile, observe = false, devtools = false) {
  if (!Object.hasOwn(profiles, profile)) throw Error("Неизвестный профиль стенда");

  const { memory, disk, files } = profiles[profile];

  return {
    memory: memory + (observe ? 3 : 0),
    disk: disk + (observe ? 4 : 0),
    files: [
      "docker-compose",
      "kafka/cluster",
      "events",
      ...files,
      ...(devtools ? ["devtools"] : []),
    ].map((f) => "infra/" + f + ".yml"),
    profiles: observe ? ["observability"] : [],
  };
}

const docker = (...args) =>
  execFileSync("docker", args, { encoding: "utf8", timeout: 15000 }).trim();

function local() {
  const endpoint = docker("context", "inspect", "--format", "{{.Endpoints.docker.Host}}");
  if (
    !endpoint.startsWith("unix://") ||
    (process.env.DOCKER_HOST && process.env.DOCKER_HOST !== endpoint)
  )
    throw Error("Требуется локальный Docker");
}

function preflight(profile, observe) {
  const expected = definition(profile, observe);
  const [os, bytes, cpus] = docker("info", "--format", "{{.OSType}} {{.MemTotal}} {{.NCPU}}").split(
    " ",
  );
  if (os !== "linux" || Number(bytes) < expected.memory * 2 ** 30 || Number(cpus) < 2)
    throw Error(`Нужен Docker Linux, минимум 2 CPU и ${expected.memory} ГиБ`);

  const result = docker(
    "run",
    "--rm",
    "--network",
    "none",
    "--cap-drop=ALL",
    "--read-only",
    "--entrypoint",
    "sh",
    "postgres:18",
    "-ec",
    "df -Pk / | tail -1; cat /proc/sys/vm/max_map_count",
  );
  const [fs, maps] = result.split("\n");
  const free = Number(fs.trim().split(/\s+/)[3]);
  if (!Number.isSafeInteger(free) || free < expected.disk * 2 ** 20)
    throw Error(`Нужно ${expected.disk} ГиБ свободного места в Docker`);
  if (["full", "search"].includes(profile) && !(Number(maps) >= 262144))
    throw Error("vm.max_map_count ниже 262144");
  console.log(
    `Docker Linux: ${cpus} CPU, ${(Number(bytes) / 2 ** 30).toFixed(1)} ГиБ, свободно ${Math.floor(free / 2 ** 20)} ГиБ`,
  );
}

const secretNames = [
  "RELAY_DB_PASSWORD",
  "ANALYTICS_DB_PASSWORD",
  "SEARCH_DB_PASSWORD",
  "OPERATOR_DB_PASSWORD",
  "NOTIFICATIONS_DB_PASSWORD",
  "POSTGRES_PASSWORD",
  "APP_DB_PASSWORD",
  "METRICS_TOKEN",
  "GRAFANA_PASSWORD",
];

export function stack(profile, observe = false, devtools = false) {
  local();
  const label = process.env.TF_STACK ?? "local";
  if (!/^[a-z0-9]{1,24}$/.test(label)) throw Error("Недопустимое имя TF_STACK");

  const file = ".env.tf-stack-" + label;
  if (profile) preflight(profile, observe);

  if (!existsSync(file)) {
    if (!profile) throw Error("Стенд не создан: pnpm stack:up events");

    const port = Number(process.env.PROXY_PORT ?? 8080);
    if (!Number.isInteger(port) || port < 1024 || port > 65535) throw Error("Неверный PROXY_PORT");

    const config = {
      profile,
      observe,
      devtools,
      project: "tf_" + label + "_" + randomBytes(8).toString("hex"),
      env: {
        ...brokerSecrets(),
        ...Object.fromEntries(secrets(profile).map((key) => [key, random()])),
        PROXY_PORT: String(port),
      },
    };

    writeFileSync(file, JSON.stringify(config), { flag: "wx", mode: 0o600 });
  }

  const stat = lstatSync(file);
  if (!stat.isFile() || stat.mode & 0o077 || stat.uid !== process.getuid())
    throw Error("Файл стенда должен принадлежать пользователю и иметь режим 0600");

  const cfg = JSON.parse(readFileSync(file, "utf8"));
  let original = JSON.stringify(cfg);
  const projections = (cfg.projections ??= {});

  function save() {
    if (readFileSync(file, "utf8") !== original) throw Error("Конфигурация уже изменилась");

    const temp = file + "." + random();
    const next = JSON.stringify(cfg);

    writeFileSync(temp, next, { flag: "wx", mode: 0o600 });
    renameSync(temp, file);
    original = next;
  }

  if (!new RegExp(`^tf_${label}_[a-f0-9]{16}$`).test(cfg.project))
    throw Error("Отказ: чужой Compose-проект");
  if (profile && (profile !== cfg.profile || observe !== cfg.observe))
    throw Error("Используйте отдельное имя TF_STACK для другого профиля");

  const enabled = profile ? devtools : cfg.devtools === true;
  const d = definition(cfg.profile, cfg.observe, enabled);
  const args = [
    "compose",
    "--env-file",
    "/dev/null",
    "-p",
    cfg.project,
    ...d.files.flatMap((f) => ["-f", f]),
    ...d.profiles.flatMap((p) => ["--profile", p]),
  ];
  const env = Object.fromEntries(
    ["HOME", "PATH", "DOCKER_CONFIG", "DOCKER_CONTEXT", "XDG_RUNTIME_DIR", "TERM", "TMPDIR"]
      .filter((k) => process.env[k])
      .map((k) => [k, process.env[k]]),
  );
  // Никакие переменные программы и адреса БД из внешней сессии в Compose не наследуются.
  const allowed = [...secrets(cfg.profile), ...Object.keys(brokerSecrets()), "PROXY_PORT"];

  for (const name of allowed) {
    if (!/^[a-zA-Z0-9_-]{4,128}$/.test(cfg.env[name] ?? ""))
      throw Error("Некорректная конфигурация: " + name);
    env[name] = cfg.env[name];
  }

  if (cfg.observe) env.OTEL_EXPORTER_OTLP_TRACES_ENDPOINT = "http://jaeger:4318/v1/traces";

  const transport = process.env.NOTIFICATION_TRANSPORT ?? "kafka";
  if (!["redis", "kafka"].includes(transport)) throw Error("Неизвестный NOTIFICATION_TRANSPORT");
  env.NOTIFICATION_TRANSPORT = transport;
  const includes = (key) => profiles[cfg.profile].files.includes(key);
  const analytics = includes("analytics")
    ? (projections.analytics ??= { known: [], active: null })
    : null;
  const search = includes("search")
    ? (projections.search ??= {
        known: [],
        active: null,
        previous: null,
        sources: {},
        engine: "postgres",
      })
    : null;
  const pki = resolve(file + ".pki");

  if (search) {
    if (profile && !existsSync(pki) && !search.known.length)
      initialize(pki, env.SEARCH_ADMIN_PASSWORD + "!Aa7");

    const stat = lstatSync(pki);
    if (!stat.isDirectory() || stat.mode & 0o077 || stat.uid !== process.getuid())
      throw Error("Небезопасный каталог сертификатов");
    env.TF_SEARCH_IMAGE = image;
    if (profile)
      prepareConfig(pki, [...args, "run", "--rm", "--no-deps", "-T", "search-config"], env);
  }

  function writer(id) {
    if (!search) throw Error("Требуется профиль search или full");

    const key = "TF_WRITER_" + searchGeneration(id);

    if (!cfg.env[key]) {
      cfg.env[key] = random();
      save();
    }

    env.TF_TARGET_PASSWORD = cfg.env[key];
  }

  function compose(argv, read = false) {
    const services = {
      ...(analytics ? analyticsServices(analytics) : {}),
      ...(search ? searchServices(search) : {}),
    };

    if (search) {
      env.CATALOG_ENGINE = search.engine;

      for (const id of search.known) {
        const key = "TF_WRITER_" + id;
        if (!/^[a-f0-9]{48}$/.test(cfg.env[key] ?? "")) throw Error("Нет пароля поколения");
        env[key] = cfg.env[key];
      }
    }

    const extra = Object.keys(services).length ? ["-f", "-"] : [];
    const output = execFileSync("docker", [...args, ...extra, ...argv], {
      env,
      encoding: "utf8",
      input: extra.length ? JSON.stringify({ services }) : undefined,
      stdio: ["pipe", read ? "pipe" : "inherit", "inherit"],
    });

    return output?.trim();
  }

  if (profile && enabled !== (cfg.devtools === true)) {
    // Без дополнительного файла Compose оставил бы работающий процесс от прошлого запуска.
    if (!enabled) compose(["-f", "infra/devtools.yml", "rm", "--stop", "--force", "devtools"]);
    cfg.devtools = enabled;
    save();
  }

  return {
    compose,
    devtools: enabled,
    project: cfg.project,
    profile: cfg.profile,
    port: env.PROXY_PORT,
    analytics,
    search,
    writer,
    save,
    includes,
  };
}
