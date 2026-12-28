import assert from "node:assert/strict";
import { version } from "../../scripts/lib/docs-version.mjs";
import { load } from "./addons.mjs";
import { docker, random, run } from "./local.mjs";

export function applicationImages(profile, devtools = false) {
  const images = { api: "api", web: "web", worker: "worker" };
  if (devtools) images.devtools = "cli";
  if (profile !== "core")
    Object.assign(images, { relay: "worker", "notifications-delivery": "notifications-delivery" });
  if (["analytics", "full"].includes(profile))
    Object.assign(images, { "analytics-api": "analytics", "analytics-consumer": "analytics" });
  if (["search", "full"].includes(profile))
    Object.assign(images, { search: "search-reader", "search-indexer": "search-indexer" });

  return images;
}

export function targets(profile) {
  const services = ["api", "worker", "cli", "web"];
  if (profile !== "core") services.push("notifications-delivery");
  if (["analytics", "full"].includes(profile)) services.push("analytics", "analytics-verify");
  if (["search", "full"].includes(profile))
    services.push("search-reader", "search-indexer", "search-tools", "search-verify");

  return services;
}

export function build(c, webBuild) {
  c.guard();
  const release = {
    tag: "tf-" + c.s.id + "-" + random(6),
    images: {},
    configs: {},
    source: version(),
  };
  const tags = new Map();

  for (const name of targets(c.s.profile)) {
    const tag = "tradeflow-" + name + ":" + release.tag;
    const go = name === "analytics";
    const verifier = name === "analytics-verify";
    const dockerfile = verifier ? "verifier" : go ? "analytics" : name === "web" ? "web" : "api";
    const target = verifier
      ? [
          "--build-context",
          "tfcli=docker-image://tradeflow-cli:" + release.tag,
          "--build-context",
          "tfanalytics=docker-image://tradeflow-analytics:" + release.tag,
        ]
      : go
        ? []
        : ["--target", name === "web" ? "run" : name];

    console.log("Сборка", tag);
    run(
      "docker",
      [
        "build",
        "-f",
        "infra/" + dockerfile + ".Dockerfile",
        "--progress=quiet",
        "--platform",
        "linux/amd64",
        ...(name === "web" && webBuild ? ["--build-arg", `WEB_BUILD=${webBuild}`] : []),
        ...target,
        "-t",
        tag,
        go ? "apps/analytics" : ".",
      ],
      { timeout: 600000 },
    );
    const [digest, arch] = docker(
      "image",
      "inspect",
      "--format",
      "{{.Id}} {{.Os}}/{{.Architecture}}",
      tag,
    ).split(" ");

    assert.equal(arch, "linux/amd64");
    release.images[name] = digest;
    tags.set(tag, name);
  }

  assert.equal(version(), release.source, "Изменились исходники во время сборки");
  load(c, [...tags.keys()], (tag, tar) => {
    const manifest = JSON.parse(run("tar", ["-xOf", tar, "manifest.json"]));

    release.configs[tags.get(tag)] = archiveConfig(tag, manifest);
  });
  verifyLocalImages(c, release);

  return release;
}

// Docker может вернуть ID индекса. CRI сравниваем с конфигурацией конкретной
// платформы из того же архива, который передаём kind.
export function archiveConfig(tag, manifest) {
  assert.equal(manifest.length, 1, "Нужен образ одной платформы");
  const [{ RepoTags, Config }] = manifest;

  assert(RepoTags.includes(tag), "В архиве отсутствует тег выпуска");
  assert.match(Config, /^blobs\/sha256\/[a-f0-9]{64}$/);

  return "sha256:" + Config.slice("blobs/sha256/".length);
}

export function verifyLocalImages(c, release) {
  c.guard();
  const { images } = JSON.parse(docker("exec", c.s.nodeId, "crictl", "images", "--output", "json"));

  checkNodeImages(c.s.profile, release, images);
}

export function checkNodeImages(profile, release, images) {
  for (const role of targets(profile)) {
    const name = `docker.io/library/tradeflow-${role}:${release.tag}`;
    const matches = images.filter((i) => i.repoTags?.includes(name));
    const expected = release.configs?.[role];

    assert.match(
      expected ?? "",
      /^sha256:[0-9a-f]{64}$/,
      `Нет конфигурации образа ${role} в выпуске`,
    );
    assert(
      matches.length === 1 && matches[0].id === expected,
      `Нет подтверждённого образа ${role} на узле`,
    );
  }
}
