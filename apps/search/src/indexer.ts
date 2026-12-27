import {
  brokerAccess,
  log,
  ProjectionClient,
  ProjectionReader,
  workerMetrics,
} from "@tradeflow/platform";
import { documentOf } from "./application/index-documents";
import { SearchNode } from "./infrastructure/opensearch/client";
import { BulkWriter } from "./infrastructure/opensearch/bulk-writer";

async function run() {
  const {
    SEARCH_GENERATION: gen,
    PROJECTION_URL,
    PROJECTION_KEY,
    SEARCH_USER,
    SEARCH_API_KEY,
    DATABASE_URL,
  } = process.env;
  if (
    !gen ||
    SEARCH_USER !== `tf_writer_${gen}` ||
    DATABASE_URL ||
    !PROJECTION_KEY ||
    !PROJECTION_URL ||
    SEARCH_API_KEY
  )
    throw Error("INVALID_INDEXER_CONFIG");

  const group = `tf.local.search.${gen}`;
  const control = new ProjectionClient(PROJECTION_URL, PROJECTION_KEY, "search", group);
  const consumer = new ProjectionReader(control, brokerAccess("search"), group, [
    "search-documents",
  ]);
  const node = new SearchNode();
  const writer = new BulkWriter(node, gen);
  const shutdown = new AbortController();
  for (const signal of ["SIGINT", "SIGTERM"]) process.once(signal, () => shutdown.abort());
  const stop = await workerMetrics();

  try {
    log.info({ code: "INDEXER_STARTED" });
    await consumer.run(async (event) => writer.write([documentOf(event)]), shutdown.signal);
  } finally {
    await Promise.all([stop(), node.close()]);
  }
}

void run().catch(() => {
  log.error({ code: "INDEXER_FAILED" });
  process.exit(1);
});
