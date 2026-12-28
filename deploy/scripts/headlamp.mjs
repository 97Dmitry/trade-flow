import assert from "node:assert/strict";
import { applicationImages } from "./images.mjs";
import { security, podSecurity } from "./jobs.mjs";
import { lock } from "./local.mjs";
import { headlampResources, profiles } from "./render.mjs";

export const lifetime = 1800;
const rbac = "rbac.authorization.k8s.io";
const tier = "tradeflow.local/tier";

export function validateSession(s, port) {
  assert(
    s.release && !s.paused && !s.transition && !s.pendingGit,
    "Нужен работающий стенд без незавершённого выпуска",
  );
  assert(["helm", "gitops"].includes(s.mode) && profiles.includes(s.profile));
  assert(
    s.namespace === `tf-${s.id}` && s.release.tag.startsWith(s.namespace + "-"),
    "Чужой выпуск",
  );
  assert(
    Number.isInteger(port) && port >= 1024 && port <= 65535 && port !== s.port,
    "Недопустимый порт Headlamp",
  );
}

export function controlledBy(child, owner) {
  return (
    owner &&
    child.metadata.namespace === owner.metadata.namespace &&
    child.metadata.ownerReferences?.some(
      (ref) =>
        ref.controller &&
        ref.kind === owner.kind &&
        ref.name === owner.metadata.name &&
        ref.uid === owner.metadata.uid,
    )
  );
}

// Имя Pod нельзя вывести из имени Deployment. В RBAC попадают только
// существующие реплики разрешённых ролей, с обоими подтверждёнными UID.
export function applicationPods(s, deployments, sets, pods) {
  const images = applicationImages(s.profile);
  const current = ({ metadata: m }) =>
    m.namespace === s.namespace && !m.deletionTimestamp && m.labels?.[tier] === "application";

  return pods
    .filter(current)
    .filter((pod) => {
      const role = pod.metadata.labels.app;
      if (!Object.hasOwn(images, role) || pod.spec.serviceAccountName !== "tf-application")
        return false;

      const [container, ...others] = pod.spec.containers;
      if (
        others.length ||
        container?.name !== role ||
        container.image !== `tradeflow-${images[role]}:${s.release.tag}`
      )
        return false;

      const deployment = deployments.find((d) => current(d) && d.metadata.name === role);

      return sets.some(
        (rs) => current(rs) && controlledBy(rs, deployment) && controlledBy(pod, rs),
      );
    })
    .map((pod) => pod.metadata.name)
    .sort();
}

export function headlampJob(s, name, port) {
  const labels = { app: "headlamp", "tradeflow.local/id": s.id, "tradeflow.local/session": name };

  return {
    apiVersion: "batch/v1",
    kind: "Job",
    metadata: { name, namespace: s.namespace, labels },
    spec: {
      activeDeadlineSeconds: lifetime,
      ttlSecondsAfterFinished: 0,
      backoffLimit: 0,
      template: {
        metadata: { labels },
        spec: {
          serviceAccountName: name,
          restartPolicy: "Never",
          enableServiceLinks: false,
          securityContext: podSecurity,
          terminationGracePeriodSeconds: 5,
          // Закреплённый Headlamp готовит файлы интерфейса в /tmp при запуске.
          volumes: [
            {
              name: "tmp",
              emptyDir: { sizeLimit: headlampResources.requests["ephemeral-storage"] },
            },
          ],
          containers: [
            {
              name: "headlamp",
              image: lock.images.headlamp.split("@")[0],
              imagePullPolicy: "Never",
              args: [
                "-in-cluster",
                `-in-cluster-context-name=${s.namespace}`,
                "-listen-addr=127.0.0.1",
                `-port=${port}`,
                `-session-ttl=${lifetime}`,
                "-enable-helm=false",
                "-enable-service-proxy=false",
              ],
              securityContext: security,
              resources: headlampResources,
              volumeMounts: [{ name: "tmp", mountPath: "/tmp" }],
            },
          ],
        },
      },
    },
  };
}

function owned(owner, name) {
  const { namespace, uid } = owner.metadata;

  assert(uid && namespace);

  return {
    name,
    namespace,
    ownerReferences: [
      { apiVersion: owner.apiVersion, kind: owner.kind, name: owner.metadata.name, uid },
    ],
  };
}

export function serverAccess(s, job) {
  const name = job.metadata.name;
  const metadata = owned(job, name);

  return [
    { apiVersion: "v1", kind: "ServiceAccount", metadata },
    {
      apiVersion: "networking.k8s.io/v1",
      kind: "NetworkPolicy",
      metadata,
      spec: {
        podSelector: { matchLabels: { "tradeflow.local/session": name } },
        policyTypes: ["Ingress", "Egress"],
        egress: [
          {
            to: [{ ipBlock: { cidr: s.nodeAddress + "/32" } }],
            ports: [{ protocol: "TCP", port: 6443 }],
          },
        ],
      },
    },
  ];
}

// У процесса панели нет привязки к роли. Удаление Pod убирает отдельную
// учётную запись пользователя и права даже при аварийной остановке клиента.
export function operatorAccess(pod, names) {
  assert(names.length > 0 && names.every(Boolean), "Нет подтверждённых Pod приложений");
  const name = pod.metadata.name + "-operator";
  const metadata = owned(pod, name);
  const read = (group, ...resources) => ({
    apiGroups: [group],
    resources,
    verbs: ["get", "list", "watch"],
  });

  return [
    { apiVersion: "v1", kind: "ServiceAccount", metadata, automountServiceAccountToken: false },
    {
      apiVersion: rbac + "/v1",
      kind: "Role",
      metadata,
      rules: [
        read("", "pods", "events", "services", "persistentvolumeclaims"),
        read("apps", "deployments", "replicasets", "statefulsets"),
        read("batch", "jobs"),
        read("autoscaling", "horizontalpodautoscalers"),
        read("metrics.k8s.io", "pods"),
        { apiGroups: [""], resources: ["pods/log"], verbs: ["get"], resourceNames: names },
        { apiGroups: [""], resources: ["pods"], verbs: ["delete"], resourceNames: names },
      ],
    },
    {
      apiVersion: rbac + "/v1",
      kind: "RoleBinding",
      metadata,
      subjects: [{ kind: "ServiceAccount", name, namespace: metadata.namespace }],
      roleRef: { apiGroup: rbac, kind: "Role", name },
    },
  ];
}
