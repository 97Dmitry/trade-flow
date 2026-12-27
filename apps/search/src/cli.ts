import { bootstrap, switchAlias, currentAlias } from "./infrastructure/opensearch/aliases";
import { reconcile } from "./infrastructure/opensearch/reconcile";
import { SearchNode } from "./infrastructure/opensearch/client";
import { BulkWriter } from "./infrastructure/opensearch/bulk-writer";
import { documentOf } from "./application/index-documents";
import { physical } from "./domain/generation";

async function input(): Promise<unknown[]> {
  let data = "";
  for await (const block of process.stdin.setEncoding("utf8")) data += block;
  const values = JSON.parse(data);
  if (!Array.isArray(values)) throw Error("INVALID_IMPORT");

  return values;
}

async function run() {
  const [, , operation, previous] = process.argv;
  const generation = process.env.SEARCH_GENERATION!;

  physical(generation);
  if (
    process.env.DATABASE_URL ||
    process.env.SEARCH_USER !==
      (operation === "import" ? `tf_writer_${generation}` : "tf_provision")
  )
    throw Error("INVALID_OPERATOR");

  const node = new SearchNode();

  try {
    switch (operation) {
      case "bootstrap":
        return await bootstrap(node, process.env);

      case "import": {
        const docs = (await input()).map(documentOf);
        const writer = new BulkWriter(node, generation);
        for (let i = 0; i < docs.length; i += 100) await writer.write(docs.slice(i, i + 100));

        return { documents: docs.length };
      }

      case "verify":
        return await reconcile(node, generation, await input());
      case "alias":
        return await currentAlias(node);
      case "switch":
        await switchAlias(node, generation, previous === "none" ? null : physical(previous));

        return { generation };
      case "undo":
        await switchAlias(node, previous === "none" ? null : previous, physical(generation));

        return { restored: true };
      default:
        throw Error("INVALID_OPERATION");
    }
  } finally {
    await node.close();
  }
}

void run()
  .then((v) => console.log(JSON.stringify(v)))
  .catch((e) => {
    console.error(/^[A-Z_0-9]+$/.test(e.message) ? e.message : "SEARCH_OPERATION_FAILED");
    process.exitCode = 1;
  });
