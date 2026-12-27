import { mounts } from "./search-node.mjs";

export function searchGeneration(id) {
  if (typeof id !== "string" || !/^g(?:\d{4}|[1-9]\d{4,5})$/.test(id))
    throw Error("Укажите поколение g0001…g999999 без лишних нулей");

  return id;
}

export function searchServices({ known, active, engine }, dir) {
  if (
    new Set(known).size !== known.length ||
    (active !== null && !known.includes(active)) ||
    !["postgres", "shadow", "opensearch"].includes(engine) ||
    (engine !== "postgres" && !active)
  )
    throw Error("Некорректный режим каталога или поколение поиска");

  const services = { opensearch: { volumes: mounts(dir) } };

  for (const id of known) {
    searchGeneration(id);
    services["search-indexer-" + id] = {
      image: "${COMPOSE_PROJECT_NAME}-search-indexer-" + id + ":latest",
      pull_policy: "never",
      build: { context: "..", dockerfile: "infra/api.Dockerfile", target: "search-indexer" },
      init: true,
      restart: "on-failure:3",
      stop_grace_period: "30s",
      depends_on: {
        opensearch: { condition: "service_healthy" },
        relay: { condition: "service_started" },
      },
      volumes: ["${TF_SEARCH_PKI:?}/ca.pem:/tls/ca.pem:ro"],
      environment: {
        SEARCH_GENERATION: id,
        SEARCH_USER: "tf_writer_" + id,
        SEARCH_PASSWORD: "${TF_WRITER_" + id + ":?}!Aa7",
        SEARCH_NODE: "https://opensearch:9200",
        SEARCH_CA: "/tls/ca.pem",
        PROJECTION_KEY: "${SEARCH_CONTROL_KEY:?}",
        PROJECTION_URL: "http://relay:9310",
        KAFKA_USERNAME: "search",
        KAFKA_BROKERS: "kafka:9092",
        KAFKA_PASSWORD: "${TF_SEARCH_PASSWORD:?}",
        METRICS_TOKEN: "${METRICS_TOKEN:?}",
      },
    };
  }

  return services;
}
