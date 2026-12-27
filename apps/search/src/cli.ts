import { bootstrap, switchAlias, currentAlias } from "./infrastructure/opensearch/aliases";
import { reconcile } from "./infrastructure/opensearch/reconcile";
import { SearchNode } from "./infrastructure/opensearch/client";
import { BulkWriter } from "./infrastructure/opensearch/bulk-writer";
import { documentOf } from "./application/index-documents";
import { physical } from "./domain/generation";
import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";

async function staged(node: SearchNode, generation: string, digest: string) {
  const base = `/incoming/${generation}/`;

  const checked = async (name: string, expected: string) => {
    const raw = await readFile(base + name);
    if (createHash("sha256").update(raw).digest("hex") !== expected) throw Error("INVALID_DIGEST");

    return raw.toString("utf8");
  };

  const manifest = JSON.parse(await checked("manifest.json", digest));
  if (
    manifest.consumer !== "search" ||
    manifest.group !== `tf.local.search.${generation}` ||
    manifest.status !== "staged" ||
    !Array.isArray(manifest.checksums) ||
    manifest.parts !== manifest.checksums.length
  )
    throw Error("INVALID_MANIFEST");

  const writer = new BulkWriter(node, generation);
  let documents = 0;

  for (const [i, sum] of manifest.checksums.entries()) {
    const text = await checked(`${i}.ndjson`, sum);
    const docs = text
      .split("\n")
      .filter(Boolean)
      .map((line) => documentOf(JSON.parse(line)));
    for (let j = 0; j < docs.length; j += 100) await writer.write(docs.slice(j, j + 100));
    documents += docs.length;
  }

  return { generation, documents };
}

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
    process.env.OPERATOR_DATABASE_URL ||
    process.env.SEARCH_USER !==
      (operation === "import" || operation === "staged"
        ? `tf_writer_${generation}`
        : "tf_provision")
  )
    throw Error("INVALID_OPERATOR");

  const node = new SearchNode();

  try {
    switch (operation) {
      case "bootstrap":
        return await bootstrap(node, process.env);
      case "staged":
        return await staged(node, generation, previous);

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
