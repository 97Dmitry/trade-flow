export function generation(id) {
  if (typeof id !== "string" || !/^g[0-9]{1,16}$/.test(id))
    throw Error("Поколение должно иметь вид g0001");

  return id;
}

// The generated overlay contains references, never the values of secrets.
export function analyticsServices({ known, active }) {
  if (new Set(known).size !== known.length || (active !== null && !known.includes(active)))
    throw Error("Некорректная конфигурация поколений");

  const services = {};

  for (const id of known) {
    const runtime = {
      image: "${COMPOSE_PROJECT_NAME}-analytics:latest",
      pull_policy: "never",
      init: true,
      restart: "on-failure:3",
      stop_grace_period: "25s",
      depends_on: {
        clickhouse: { condition: "service_healthy" },
        relay: { condition: "service_started" },
      },
    };
    const env = {
      CH_GENERATION: generation(id),
      CH_ADDR: "clickhouse:9000",
      PROJECTION_KEY: "${ANALYTICS_CONTROL_KEY:?}",
      PROJECTION_URL: "http://relay:9310",
    };

    services["analytics-consumer-" + id] = {
      ...runtime,
      command: ["consumer"],
      environment: {
        ...env,
        CH_USER: "writer",
        CH_PASSWORD: "${CH_WRITER_PASSWORD:?}",
        KAFKA_BROKERS: "kafka:9092",
        KAFKA_PASSWORD: "${TF_ANALYTICS_PASSWORD:?}",
        METRICS_ADDR: ":9320",
      },
    };
    services["analytics-api-" + id] = {
      ...runtime,
      command: ["api"],
      environment: {
        ...env,
        CH_USER: "reader",
        CH_PASSWORD: "${CH_READER_PASSWORD:?}",
        ANALYTICS_KEY: "${ANALYTICS_KEY:?}",
      },
      healthcheck: {
        test: ["CMD", "wget", "-qO-", "http://127.0.0.1:8090/health/ready"],
        interval: "2s",
        timeout: "3s",
        retries: 30,
      },
    };
  }

  services.api = {
    environment: active
      ? {
          ANALYTICS_ENABLED: "true",
          ANALYTICS_URL: `http://analytics-api-${active}:8090`,
          ANALYTICS_GENERATION: active,
          ANALYTICS_KEY: "${ANALYTICS_KEY:?}",
        }
      : { ANALYTICS_ENABLED: "false" },
  };
  services.web = { environment: { ANALYTICS_ENABLED: String(Boolean(active)) } };

  return services;
}
