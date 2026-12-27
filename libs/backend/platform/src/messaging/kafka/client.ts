import { Admin, Consumer, Producer } from "@platformatic/kafka";

export interface BrokerAccess {
  bootstrapBrokers: string[];
  username: string;
  password: string;
}

export function brokerAccess(role: string): BrokerAccess {
  const brokers = process.env.KAFKA_BROKERS;
  const password = process.env.KAFKA_PASSWORD;
  if (!brokers || !password || process.env.KAFKA_USERNAME !== role)
    throw Error("Missing Kafka credentials for " + role);

  return { bootstrapBrokers: brokers.split(","), username: role, password };
}

function options({ bootstrapBrokers, username, password }: BrokerAccess) {
  return {
    clientId: `tradeflow-${username}`,
    bootstrapBrokers,
    sasl: { mechanism: "PLAIN" as const, username, password },
    retries: 3,
    retryDelay: 150,
    autocreateTopics: false,
    requestTimeout: 3000,
    connectTimeout: 1800,
    maxInflights: 1,
  };
}

export function kafkaAdmin(auth: BrokerAccess) {
  return new Admin(options(auth));
}

export function kafkaProducer(auth: BrokerAccess) {
  return new Producer({
    ...options(auth),
    acks: -1,
    idempotent: true,
    orderedSends: true,
    sendTimeout: 3000,
  });
}

export function kafkaConsumer(auth: BrokerAccess, groupId: string) {
  if (!groupId.startsWith(`tf.local.${auth.username}.`)) throw Error("Invalid Kafka group");

  return new Consumer({
    ...options(auth),
    groupId,
    autocommit: false,
    keepPositionsOnRebalance: false,
    sessionTimeout: 10000,
    heartbeatInterval: 2400,
    requestTimeout: 15000,
  });
}

export const consumers = {
  auctions: "analytics",
  settlements: "analytics",
  "search-documents": "search",
  notifications: "notifications",
} as const;

export function channels(stream: keyof typeof consumers) {
  const topic = `tradeflow.${stream}.v1`;
  const owner = consumers[stream];

  return { topic, owner, dlq: `${topic}.dlq.${owner}`, recovery: `${topic}.recovery.${owner}` };
}
