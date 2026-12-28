import assert from "node:assert/strict";

// Один узел kind содержит все namespace и тома. Перед удалением проверяем весь кластер.
export function inventory(get, helm) {
  const values = (chart) =>
    JSON.parse(helm(["get", "values", chart, "-o", "json"], { quiet: true }));
  const all = (resource) => get(resource, "--all-namespaces", "--request-timeout=15s").items;

  return {
    releases: JSON.parse(helm(["list", "--all", "-o", "json"], { quiet: true })),
    app: values("tradeflow"),
    data: values("local-data"),
    namespaces: get("namespaces").items,
    pods: all("pods"),
    workloads: all("deployments,statefulsets"),
    claims: all("pvc"),
    volumes: get("pv").items,
  };
}

function expectedClaims(profile) {
  const names = ["backups", "web-assets", "data-postgres-0"];
  if (profile !== "core") names.push("event-archives", "data-kafka-0");
  if (["analytics", "full"].includes(profile)) names.push("analytics-import", "data-clickhouse-0");
  if (["search", "full"].includes(profile)) names.push("search-import", "data-opensearch-0");

  return names.sort();
}

// При WaitForFirstConsumer запасная заявка может ни разу не получить том.
function unusedClaim(s, { name, labels, annotations = {} }, spec) {
  return (
    ((name === "backups" && !s.verifiedBackup) ||
      (name === "event-archives" && s.profile === "events")) &&
    spec.storageClassName === "standard" &&
    !spec.volumeName &&
    !spec.dataSource &&
    !spec.dataSourceRef &&
    labels?.["app.kubernetes.io/managed-by"] === "Helm" &&
    annotations["meta.helm.sh/release-name"] === "local-data" &&
    annotations["meta.helm.sh/release-namespace"] === s.namespace &&
    !("volume.kubernetes.io/selected-node" in annotations) &&
    !("pv.kubernetes.io/bind-completed" in annotations)
  );
}

export function assertRetired(s, confirm, observed) {
  const { namespace } = s;

  assert(confirm === namespace && namespace === `tf-${s.id}`, "Неверный ID экземпляра");
  assert(
    s.mode === "helm" &&
      s.disposable === false &&
      !s.staging &&
      s.provisioned &&
      s.edgeUid &&
      s.paused === true &&
      s.release &&
      !s.transition &&
      !s.pendingGit &&
      !s.candidate,
    "Нужен постоянный локальный стенд Helm после k8s:down без незавершённых операций",
  );
  const { releases, app, data, namespaces, workloads, pods, claims, volumes } = observed;

  assert.deepEqual(releases.map((r) => r.name).sort(), ["local-data", "tradeflow"]);
  assert(
    releases.every((r) => r.status === "deployed" && r.namespace === namespace) &&
      app.mode === "helm" &&
      app.tag === s.release.tag &&
      app.tag.startsWith(namespace + "-") &&
      !app.writerTag &&
      [app, data].every((v) => v.paused === true && v.profile === s.profile),
    "Helm не подтвердил паузу выпуска и хранилищ",
  );

  const system = ["kube-system", "local-path-storage"];
  const allowed = [
    ...system,
    "default",
    "kube-public",
    "kube-node-lease",
    namespace,
    namespace + "-edge",
  ];

  assert.deepEqual(
    namespaces.map((n) => n.metadata.name).sort(),
    allowed.sort(),
    "Чужой namespace",
  );
  assert(
    workloads.every((w) => system.includes(w.metadata.namespace) || w.spec.replicas === 0),
    "Остались рабочие реплики",
  );
  assert(
    pods.every(
      (p) =>
        system.includes(p.metadata.namespace) ||
        (p.metadata.namespace === namespace && ["Succeeded", "Failed"].includes(p.status.phase)),
    ),
    "Дождитесь завершения Pod приложения и хранилищ",
  );

  assert.deepEqual(
    claims.map((x) => x.metadata.name).sort(),
    expectedClaims(s.profile),
    "Другой набор PVC",
  );
  const byName = new Map(volumes.map((v) => [v.metadata.name, v.spec.claimRef]));

  assert.equal(byName.size, volumes.length, "Неоднозначные имена PV");

  for (const { metadata, spec, status } of claims) {
    assert(
      metadata.namespace === namespace && metadata.uid && !metadata.deletionTimestamp,
      "Не подтверждён владелец PVC",
    );
    if (status.phase === "Pending" && unusedClaim(s, metadata, spec)) continue;

    const owner = byName.get(spec.volumeName);

    assert(
      status.phase === "Bound" &&
        spec.volumeName &&
        owner?.namespace === namespace &&
        owner.name === metadata.name &&
        owner.uid === metadata.uid,
      "Не подтверждён владелец тома",
    );
    byName.delete(spec.volumeName);
  }

  assert.equal(byName.size, 0, "Обнаружен посторонний PV");
}
