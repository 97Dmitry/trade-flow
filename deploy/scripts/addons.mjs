import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import { resolve } from "node:path";
import { checkedAsset, lock, docker, run, text, random } from "./local.mjs";

function platform(tag) {
  const data = JSON.parse(
    docker(
      "image",
      "inspect",
      "--format",
      '{"id":"{{.Id}}","arch":"{{.Os}}/{{.Architecture}}","refs":{{json .RepoDigests}}}',
      tag,
    ),
  );

  assert.equal(data.arch, lock.platform);

  return data;
}

export function pinned(ref) {
  const [tag, digest] = ref.split("@");

  assert(/^sha256:[a-f0-9]{64}$/.test(digest));
  const found = run("docker", ["image", "inspect", "--format", "{{.Id}}", tag], {
    allowFailure: true,
  });

  if (!found) {
    docker("pull", "--platform", lock.platform, ref);
    docker("tag", ref, tag);
  }

  const { refs } = platform(tag);

  assert(
    refs.some((r) => r.endsWith("@" + digest)),
    `Не совпадает digest ${tag}`,
  );

  return tag;
}

const normalize = (tag) =>
  !tag.includes("/")
    ? "docker.io/library/" + tag
    : tag.split("/")[0].includes(".")
      ? tag
      : "docker.io/" + tag;

function present(c) {
  const nodes = c.kind(["get", "nodes"]).split("\n");

  assert.deepEqual(nodes, [c.s.name + "-control-plane"]);

  return nodes.map(
    (node) =>
      new Set(
        JSON.parse(docker("exec", node, "crictl", "images", "--output", "json")).images.flatMap(
          (i) => i.repoTags,
        ),
      ),
  );
}

export function load(c, tags, inspectArchive) {
  c.guard();
  const nodes = present(c);
  const missing = [...new Set(tags)].filter(
    (tag) => !nodes.every((list) => list.has(normalize(tag))),
  );

  for (const tag of missing) {
    platform(tag);
    console.log("Загрузка в kind:", tag);
    // У Docker с containerd не обязательно есть слои всех архитектур из индекса.
    const tar = resolve(c.dir, random(8) + ".tar");

    try {
      docker("image", "save", "--platform", lock.platform, "--output", tar, tag);
      inspectArchive?.(tag, tar);
      c.kind(["load", "image-archive", tar], { timeout: 360000 });
    } finally {
      rmSync(tar, { force: true });
    }
  }

  for (const list of present(c))
    for (const tag of tags) assert(list.has(normalize(tag)), `Нет образа ${tag} на узле`);
}

export function prepare(c) {
  const tags = ["calico", "cni", "calicoNode", "metrics", "edge", "postgres", "redis"];
  if (c.s.profile !== "core") tags.push("kafka");
  if (["analytics", "full"].includes(c.s.profile)) tags.push("clickhouse");

  if (["search", "full"].includes(c.s.profile)) {
    assert(
      Number(docker("exec", c.s.nodeId, "cat", "/proc/sys/vm/max_map_count")) >= 262144,
      "OpenSearch: vm.max_map_count < 262144",
    );
    tags.push("opensearch");
  }

  if (c.s.observability) tags.push("prometheus", "grafana", "jaeger");

  const storage = c.get("storageclass", "standard");

  assert.equal(storage.provisioner, "rancher.io/local-path");
  const files = Object.entries(lock.manifests).map(([key, entry]) => [
    key,
    text(checkedAsset(key, entry)),
  ]);

  load(
    c,
    tags.map((k) => pinned(lock.images[k])),
  );

  for (const [key, raw] of files) {
    const source =
      key === "metrics"
        ? raw.replace(
            "        - --kubelet-use-node-status-port",
            "        - --kubelet-insecure-tls\n        - --kubelet-use-node-status-port",
          )
        : raw;
    const images = [...source.matchAll(/^\s+image: (\S+)/gm)].map((m) => m[1]);

    assert(
      images.length > 0 &&
        images.every((tag) => tags.some((k) => lock.images[k].startsWith(tag + "@"))),
      "Неизвестный образ дополнения",
    );
    c.system(["apply", "--server-side", "--field-manager=tradeflow-kind", "-f", "-"], {
      input: source.replaceAll("imagePullPolicy: IfNotPresent", "imagePullPolicy: Never"),
    });
  }

  for (const role of [
    "daemonset/calico-node",
    "deployment/calico-kube-controllers",
    "deployment/coredns",
    "deployment/metrics-server",
  ]) {
    c.system(["rollout", "status", role, "--timeout=180s"]);
    console.log("Готов:", role);
  }

  c.system([
    "wait",
    "--for=condition=Available",
    "apiservice/v1beta1.metrics.k8s.io",
    "--timeout=120s",
  ]);
  c.s.ready = true;
  c.persist();
}
