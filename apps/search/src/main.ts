import "reflect-metadata";
import { Module } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { FastifyAdapter, type NestFastifyApplication } from "@nestjs/platform-fastify";
import { log, metrics, ProjectionClient, workerMetrics } from "@tradeflow/platform";
import { validQuery } from "@tradeflow/contracts/search";
import { SearchController } from "./api/search.controller";
import { FindAuctions, Freshness } from "./application";
import { SearchNode, CatalogSnapshots } from "./infrastructure/opensearch";

export async function startSearch(host: string, port: number) {
  const {
    SEARCH_USER,
    SEARCH_STATUS_KEY,
    SEARCH_API_KEY,
    PROJECTION_URL,
    DATABASE_URL,
    KAFKA_PASSWORD,
    PROJECTION_KEY,
  } = process.env;
  if (
    SEARCH_USER !== "tf_reader" ||
    !PROJECTION_URL ||
    DATABASE_URL ||
    PROJECTION_KEY ||
    KAFKA_PASSWORD ||
    !SEARCH_STATUS_KEY ||
    !SEARCH_API_KEY ||
    SEARCH_API_KEY.length < 32 ||
    SEARCH_API_KEY === SEARCH_STATUS_KEY
  )
    throw Error("INVALID_READER_CONFIG");
  validQuery({});
  const control = new ProjectionClient(
    PROJECTION_URL,
    SEARCH_STATUS_KEY,
    "search",
    "tf.local.search.active",
  );
  const state = new Freshness(
    () => control.post("status", {}),
    Date.now,
    (age) => metrics.searchLag.set(age),
  );
  const node = new SearchNode();
  const snapshots = new CatalogSnapshots(node);
  const find = new FindAuctions(state, snapshots.lookup, () =>
    control.post("status", { gate: true }),
  );
  @Module({
    controllers: [SearchController],
    providers: [{ provide: FindAuctions, useValue: find }],
  })
  class SearchModule {}
  const app = await NestFactory.create<NestFastifyApplication>(
    SearchModule,
    new FastifyAdapter({ bodyLimit: 12288, logger: false, requestTimeout: 2500 }),
    { logger: false, abortOnError: false },
  );
  const stop = await workerMetrics();
  let closing: Promise<void> | undefined;

  await app.listen(port, host);

  return {
    address: await app.getUrl(),
    close() {
      return (closing ??= (async () => {
        await Promise.all([app.close(), snapshots.close()]);
        await Promise.all([node.close(), stop()]);
      })());
    },
  };
}

if (require.main === module) {
  void startSearch(process.env.SEARCH_HOST ?? "0.0.0.0", Number(process.env.SEARCH_PORT ?? 9320))
    .then((server) => {
      log.info({ code: "SEARCH_READY" });
      for (const signal of ["SIGINT", "SIGTERM"]) process.once(signal, () => void server.close());
    })
    .catch(() => {
      log.error({ code: "SEARCH_FAILED" });
      process.exit(1);
    });
}
