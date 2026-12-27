import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import { checkedAsset, lock, text } from "./local.mjs";
import { load, pinned } from "./addons.mjs";
import { documents, render } from "./render.mjs";

// Контроллер не получает ClusterRoleBinding из общего манифеста Argo CD.
export function argoResources(manifest, namespace) {
  const resources = documents(manifest).filter(
    (r) =>
      !r.kind.startsWith("ClusterRole") && !r.metadata.name.includes("applicationset-controller"),
  );
  const known = [lock.images.argo, lock.images.argoRedis].map((r) => r.split("@")[0]);

  for (const r of resources) {
    if (r.kind === "ConfigMap" && r.metadata.name === "argocd-cm") {
      r.data = {
        ...r.data,
        "application.resourceTrackingMethod": "annotation",
        "resource.inclusions": JSON.stringify([
          { apiGroups: [""], kinds: ["Service", "Pod"] },
          { apiGroups: ["apps"], kinds: ["Deployment", "ReplicaSet"] },
          { apiGroups: ["autoscaling"], kinds: ["HorizontalPodAutoscaler"] },
          { apiGroups: ["batch"], kinds: ["Job"] },
        ]),
        "timeout.reconciliation": "30s",
        "timeout.reconciliation.jitter": "0s",
      };
    }

    const pod = r.spec?.template?.spec;
    if (!pod) continue;

    for (const ctr of [...(pod.initContainers ?? []), ...pod.containers]) {
      assert(known.includes(ctr.image), "Незакреплённый образ Argo CD");
      ctr.imagePullPolicy = "Never";
      ctr.resources = {
        requests: { cpu: "150m", memory: "256Mi" },
        limits: { cpu: "1000m", memory: "1024Mi" },
      };
    }
  }

  resources.push({
    apiVersion: "v1",
    kind: "Secret",
    metadata: { name: "local-target", labels: { "argocd.argoproj.io/secret-type": "cluster" } },
    type: "Opaque",
    data: Object.fromEntries(
      Object.entries({
        name: "local-target",
        server: "https://kubernetes.default.svc",
        namespaces: namespace,
        clusterResources: "false",
        config: "{}",
      }).map(([k, v]) => [k, Buffer.from(v).toString("base64")]),
    ),
  });

  return resources;
}

const list = (items) => JSON.stringify({ apiVersion: "v1", kind: "List", items });

export function applyTo(target, resources) {
  if (resources.length)
    target(["apply", "--server-side", "--field-manager=tradeflow-bootstrap", "-f", "-"], {
      input: list(resources),
      quiet: true,
    });
}

export function edge(c, release, paused = false) {
  const resources = documents(
    render("tradeflow", { ...c.s, mode: "helm", tag: release.tag, paused }, [
      "--show-only",
      "templates/edge/traefik.yaml",
      "--show-only",
      "templates/policies/network.yaml",
    ]),
  );
  for (const r of resources)
    assert(!r.metadata.namespace || r.metadata.namespace === c.s.namespace + "-edge");
  applyTo(
    c.kube,
    resources.filter((r) => !r.metadata.namespace),
  );
  applyTo(
    c.edge,
    resources.filter((r) => r.metadata.namespace),
  );
}

async function established(c) {
  const deadline = performance.now() + 45000;

  // Между созданием CRD и первой записью контроллера поле conditions равно null.
  do {
    const { items } = JSON.parse(
      c.argo(["get", "crd", "applications.argoproj.io", "appprojects.argoproj.io", "-o", "json"]),
    );
    if (
      items.length === 2 &&
      items.every((r) =>
        r.status?.conditions?.some((x) => x.type === "Established" && x.status === "True"),
      )
    )
      return;
    await delay(500);
  } while (performance.now() < deadline);

  throw Error("Не зарегистрированы типы ресурсов Argo CD");
}

export async function bootstrap(c, release) {
  assert.equal(c.s.mode, "gitops");
  c.argoNamespace();
  edge(c, release);
  const file = checkedAsset("argo", lock.argo);
  const image = pinned(lock.images.argo);

  load(c, [image, pinned(lock.images.argoRedis)]);
  const resources = argoResources(text(file), c.s.namespace);
  const isCrd = (r) => r.kind === "CustomResourceDefinition";

  applyTo(c.argo, resources.filter(isCrd));
  await established(c);
  applyTo(
    c.kube,
    documents(
      text("deploy/argocd/bootstrap-local/target.yaml").replace(
        "CONTROLLER_NAMESPACE",
        c.s.namespace + "-gitops",
      ),
    ),
  );
  applyTo(
    c.argo,
    resources.filter((r) => !isCrd(r)),
  );
  applyTo(
    c.argo,
    documents(text("deploy/argocd/bootstrap-local/git.yaml").replace("ARGO_IMAGE", image)),
  );
  for (const controller of [
    "deploy/deploy-git",
    "deploy/argocd-redis",
    "deploy/argocd-repo-server",
    "statefulset/argocd-application-controller",
  ])
    c.argo(["rollout", "status", controller, "--timeout=150s"]);
  applyTo(
    c.argo,
    documents(text("deploy/argocd/project.yaml").replace("TARGET_NAMESPACE", c.s.namespace)),
  );
}
