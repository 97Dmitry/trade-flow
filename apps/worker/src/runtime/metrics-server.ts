import { createServer } from "node:http";
import { once } from "node:events";
import { metrics } from "@tradeflow/platform";

export async function workerMetrics() {
  const token = process.env.METRICS_TOKEN;
  if (!token) return async () => {};

  const server = createServer((req, res) => {
    if (
      req.url !== "/metrics" ||
      req.method !== "GET" ||
      req.headers.authorization !== `Bearer ${token}`
    ) {
      res.writeHead(404).end();

      return;
    }

    void metrics.registry
      .metrics()
      .then((text) => {
        res.writeHead(200, { "content-type": metrics.registry.contentType }).end(text);
      })
      .catch(() => res.writeHead(503).end());
  });

  server.listen(9091, "0.0.0.0");
  await once(server, "listening");

  return async () => {
    const closed = once(server, "close");

    server.close();
    await closed;
  };
}
