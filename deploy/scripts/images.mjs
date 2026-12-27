import assert from "node:assert/strict";
import { load } from "./addons.mjs";
import { docker, random, run } from "./local.mjs";

export function targets(profile) {
  const services = ["api", "worker", "cli", "web"];
  if (profile !== "core") services.push("notifications-delivery");
  if (["analytics", "full"].includes(profile)) services.push("analytics");
  if (["search", "full"].includes(profile))
    services.push("search-reader", "search-indexer", "search-tools", "search-verify");

  return services;
}

export function build(c) {
  c.guard();
  const release = { tag: "tf-" + c.s.id + "-" + random(6), images: {} };
  const tags = [];

  for (const name of targets(c.s.profile)) {
    const tag = "tradeflow-" + name + ":" + release.tag;
    const go = name === "analytics";
    const dockerfile = go ? "analytics" : name === "web" ? "web" : "api";
    const target = go ? [] : ["--target", name === "web" ? "run" : name];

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
    tags.push(tag);
  }

  load(c, tags);

  return release;
}
