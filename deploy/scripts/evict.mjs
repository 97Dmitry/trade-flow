import assert from "node:assert/strict";

export function evict(c, pod) {
  const { name, namespace, uid } = pod.metadata;

  assert.equal(namespace, c.s.namespace);
  assert(/^[a-z0-9-]+$/.test(name) && uid);
  c.kube(["create", "--raw", `/api/v1/namespaces/${namespace}/pods/${name}/eviction`, "-f", "-"], {
    input: JSON.stringify({
      apiVersion: "policy/v1",
      kind: "Eviction",
      metadata: { name, namespace },
      deleteOptions: { preconditions: { uid } },
    }),
  });
}

// OrderedReady не заменяет аварийный Pod предыдущей ревизии сам.
// Восстановление допускается только для эфемерного Redis нашего релиза.
export function recoverRedis(c) {
  const sts = c.get("statefulset", "redis");

  assert.equal(sts.metadata.annotations["meta.helm.sh/release-name"], "local-data");
  const pod = c.get("pods", "-l", "app=redis").items.find((x) => x.metadata.name === "redis-0");
  if (
    !pod ||
    pod.metadata.deletionTimestamp ||
    !sts.status.updateRevision ||
    sts.status.updateRevision === pod.metadata.labels["controller-revision-hash"] ||
    pod.status.containerStatuses?.[0]?.state.waiting?.reason !== "CrashLoopBackOff"
  )
    return;
  assert(pod.metadata.ownerReferences.some((r) => r.controller && r.uid === sts.metadata.uid));
  assert(!pod.spec.volumes.some((v) => v.persistentVolumeClaim));
  evict(c, pod);
}
