import {
  AclOperations,
  AclPermissionTypes,
  ResourcePatternTypes,
  ResourceTypes,
  ConfigResourceTypes,
  type Acl,
} from "@platformatic/kafka";
import { type BrokerAccess, channels, consumers, kafkaAdmin } from "./client";
import { setTimeout as delay } from "node:timers/promises";

function permissions() {
  const grants: Acl[] = [];

  const allow = (
    role: string,
    resourceType: Acl["resourceType"],
    resourceName: string,
    operation: Acl["operation"],
    prefix = false,
  ) => {
    grants.push({
      principal: `User:${role}`,
      host: "*",
      resourceType,
      resourceName,
      resourcePatternType: prefix ? ResourcePatternTypes.PREFIXED : ResourcePatternTypes.LITERAL,
      operation,
      permissionType: AclPermissionTypes.ALLOW,
    });
  };

  const { TOPIC, GROUP, CLUSTER } = ResourceTypes;
  const { READ, WRITE, DESCRIBE, IDEMPOTENT_WRITE } = AclOperations;

  for (const stream of Object.keys(consumers) as (keyof typeof consumers)[]) {
    const { topic, owner, dlq, recovery } = channels(stream);

    allow("relay", TOPIC, topic, WRITE);
    allow(owner, TOPIC, topic, READ);
    allow(owner, TOPIC, dlq, WRITE);
    allow("operator", TOPIC, dlq, READ);
    allow("operator", TOPIC, recovery, WRITE);
    allow(owner, TOPIC, recovery, READ);
    for (const name of [topic, dlq, recovery]) allow("inspector", TOPIC, name, DESCRIBE);
  }

  for (const role of new Set([...Object.values(consumers), "operator", "relay"])) {
    allow(role, CLUSTER, "kafka-cluster", IDEMPOTENT_WRITE);
    if (role !== "relay") allow(role, GROUP, `tf.local.${role}.`, READ, true);
  }

  allow("inspector", GROUP, "tf.local.", DESCRIBE, true);

  return grants;
}

export async function bootstrapTopics(auth: BrokerAccess, replicas = 1) {
  if (auth.username !== "ddl" || ![1, 3].includes(replicas))
    throw Error("Invalid provisioning profile");

  const admin = kafkaAdmin(auth);

  try {
    const topics = new Map<string, { partitions: number; retention: number }>();

    for (const stream of Object.keys(consumers) as (keyof typeof consumers)[]) {
      const { topic, dlq, recovery } = channels(stream);
      const partitions = stream === "notifications" ? 3 : 6;
      for (const name of [topic, dlq, recovery])
        topics.set(name, { partitions, retention: (name === dlq ? 14 : 7) * 86400000 });
    }

    const current = new Set(await admin.listTopics());

    function config(name: string) {
      return {
        "cleanup.policy": "delete",
        "retention.ms": String(topics.get(name)!.retention),
        "min.insync.replicas": replicas === 3 ? "2" : "1",
      };
    }

    for (const [name, { partitions }] of topics) {
      if (!current.has(name))
        await admin.createTopics({
          topics: [name],
          partitions,
          replicas,
          configs: Object.entries(config(name)).map(([key, value]) => ({ name: key, value })),
        });
    }

    const names = [...topics.keys()];
    // После CreateTopics контроллер уже зафиксировал результат, но брокер может
    // ещё не видеть лидера последней партиции. Повторяем только чтение метаданных.
    const deadline = Date.now() + 20000;
    let meta: Awaited<ReturnType<typeof admin.metadata>>;

    for (;;) {
      try {
        meta = await admin.metadata({ topics: names, forceUpdate: true });
        if (
          names.every((name) =>
            meta.topics.get(name)?.partitions.every((p) => p.isr.length === replicas),
          )
        )
          break;
      } catch (error) {
        if (
          !["UNKNOWN_TOPIC_OR_PARTITION", "LEADER_NOT_AVAILABLE"].includes(
            (error as { cause?: { apiId: string } }).cause?.apiId ?? "",
          )
        )
          throw error;
      }

      if (Date.now() >= deadline) throw Error("Kafka replicas not ready");
      await delay(150);
    }

    const settings = await admin.describeConfigs({
      resources: names.map((resourceName) => ({
        resourceName,
        resourceType: ConfigResourceTypes.TOPIC,
      })),
    });

    for (const [name, expected] of topics) {
      const info = meta!.topics.get(name);
      const actual = settings.find((s) => s.resourceName === name);
      if (
        !info ||
        info.partitionsCount !== expected.partitions ||
        info.partitions.some((p) => p.replicas.length !== replicas) ||
        Object.entries(config(name)).some(
          ([k, v]) => actual?.configs.find((c) => c.name === k)?.value !== v,
        )
      )
        throw Error(`Unexpected partitioning or retention for ${name}`);
    }

    await admin.createAcls({ creations: permissions() });

    return { topics: names.length, replicas, minIsr: replicas === 3 ? 2 : 1 };
  } finally {
    await admin.close();
  }
}
